---
name: pdx-mods-upload-check
description: "PDX Mods Stellaris uploader: run its Playwright upload test to publish a new test-mod version, and repair it when the live form drifts from its selectors (fails or hangs)."
---

# PDX Mods upload check

`pdx-mods-stellaris-uploader` drives the real Paradox Mods web form. PDX redesigns that form
without notice and there is no changelog or API for it, so the test goes stale in silence and
a **stale selector** surfaces as a hang rather than an error.

Selectors already lost to a redesign: a removed tab, a swapped file input, a deleted spinner
class, a renamed button, a changed post-publish redirect. Expect more than one to break at a
time — re-derive the whole path, not just the selector the log named.

## Daily loop

Run from the repo root in Bash. Test the **published uploader** that GitLab pulls. A checkout
mounted over `/app` replaces its code and Playwright dependencies with the host's, and a cached
login skips the part that GitLab runs from scratch.

**Step 0 — pull and authenticate.** Stop on failure, before changing the version. Run the
following setup in each new shell; pull and log in once per run.

```bash
export DOCKER_HOST="${DOCKER_HOST:-unix:///var/run/docker.sock}"
_rootless="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"
[ -S "$_rootless/docker.sock" ] && export DOCKER_HOST="unix://$_rootless/docker.sock"
IMAGE=ghcr.io/the24thds/pdx-mods-stellaris-uploader:latest
pdx() {
  docker run --rm -i -w /app -v "$PWD/.env:/app/.env:ro" \
    -v "$PWD/test-mod:/app/test-mod:ro" -v "$PWD/.auth:/app/.auth" "$IMAGE" "$@"
}
```

```bash
docker pull "$IMAGE" || exit 1
# Run the fresh auth project directly: yarn auth starts by deleting .auth, a mount point here.
pdx yarn playwright test auth.setup.ts --reporter=line || exit 1
```

Done when authentication prints `1 passed`. The auth project starts without storage state
and writes a new `.auth/user.json`. Mount `.env` so dotenv strips quotes; Docker's
`--env-file` passes them verbatim.

**Step 1 — bump the version.** PDX rejects a version number that already exists, so every run
needs a fresh one. Derive it rather than writing one down — a literal version makes the second
run of any loop fail on a duplicate. `bump-version.mjs` takes the higher of the published
version and the local descriptor, then bumps the patch, so it cannot hand back a number that is
already taken. The bump has to reach the archive too, or PDX reads a different version than the
form was told:

```bash
NEXT=$(pdx node .agents/skills/pdx-mods-upload-check/scripts/bump-version.mjs) || exit 1
sed -i -E "s/^version=\"[0-9.]+\"/version=\"$NEXT\"/" test-mod/descriptor.mod
(cd test-mod && zip -u mod.zip descriptor.mod >/dev/null && unzip -p mod.zip descriptor.mod)
```

Done when the echoed descriptor shows `$NEXT` — on both the file and the archive.

**Step 2 — upload.** Keep the test timeout at 150s to surface stale selectors quickly.

```bash
pdx env UPLOAD_TIMEOUT=120000 yarn start --reporter=line
```

Done when the log prints `Step 0..4`, then `Mod uploaded!` and `1 passed`.

**Step 3 — verify.** The mod page lags while a submission sits under review, so read the API:

```bash
pdx node -e '
const { request } = require("playwright");
(async () => {
  const c = await request.newContext({ storageState: ".auth/user.json" });
  const v = await (await c.get("https://api.paradox-interactive.com/mods/versions?modId=72663")).json();
  const last = v.modVersions.at(-1);
  console.log(v.modVersions.length, "versions | latest:", last.userVersion, last.created);
})();'
```

Done when the latest version is the one just bumped. `https://mods.paradoxplaza.com/uploaded`
lists what is still *Pending publication*; the mod page shows a `pending publication` banner
and `MOD VER.` while a submission is in review.

## When a step breaks

If authentication fails, report it separately from upload-form drift. A Cloudflare challenge
on the login domain can cause a timeout waiting for the cookie button. Check the HTTP status
and Playwright version (`pdx yarn playwright --version`) before editing selectors. Stop if
there is no authenticated session.

1. **Read the failing step's name and call log** — it names the stale selector outright
   (`Step 2. Fill version tab` means the tab it clicked is gone).
2. **Re-derive from the page.** Probe the live form and diff it against the table below:
   ```bash
   pdx node .agents/skills/pdx-mods-upload-check/scripts/probe-form.mjs
   ```
   Compare the tabs, panel controls, file inputs and preview buttons against the table.

   `bump-version.mjs` (step 1) and `probe-form.mjs` both read `.auth/user.json` and both take
   `MOD_ID`, `AUTH_FILE` and `MOD_FOLDER` from the environment, so they work against any mod.
3. **Test local edits** with `IMAGE=pdx-uploader:check && docker build -t "$IMAGE" .`.
   The `pdx` function now runs the rebuilt image. Repeat authentication for login changes,
   or resume at step 2 for upload changes. Report a local fix separately from a published pass.
4. **Choose the version number by how far the previous run got:**
   - failed before the publish click → nothing was submitted → **reuse the same number**
   - failed after publish, or a `pending publication` banner appeared → **bump before rerunning**
   - a submitted version later superseded by a newer submission silently vanishes from the
     list, leaving a gap in the numbering. That is normal.

Done when the probe agrees with the table and step 2 prints `1 passed`.

`probe-form.mjs` deliberately stops at the publish button and reports its label and disabled
state. Publishing there submits a real version and **burns** that number — probe everything
up to it, and click only when the intent is to actually upload.

## Current form structure

Verified 2026-10-12 against mod 72663. The form selectors still match the 2026-10-02 structure;
the live page also showed a OneTrust consent overlay that can intercept clicks. **This table is
the thing that goes stale** — when the probe disagrees with it, the probe is right.

| Thing | Selector | Notes |
| --- | --- | --- |
| Tabs | `name`, `metadata`, `images`, `files`, `preview` | Rendered uppercase by CSS; Playwright's accessible-name matching is case-insensitive. There is **no `version` tab** |
| Version fields | `input[name="userModVersion"]`, `input[name="version"]` | Both live in the **`files`** panel (heading "Mod Files"), not `metadata` |
| Changelog / release notes | `textarea[name="changelogEntry"]` | **Required** — publish stays disabled while it is empty |
| Zip dropzone | `input[type="file"][accept=".zip"]` | Hidden (`display:none`). Use `setInputFiles` |
| Publish | `button` named `/publish new version/i` | Was "publish mod". Disabled while the changelog is empty |
| After publish | redirects to `/mods/{id}/Any` | **Not** `/uploaded` — shows a "pending publication" banner |
| Cookie consent | Button named `Decline` (when present) | OneTrust can cover the tabs and intercept clicks; dismiss it before opening the form |
| Authentication | `link` "Edit / New version" on the mod page | Requires an authenticated session; wait for `[class*=editMod] [class*=__loader]` to stop being active |

### Upload completion has no DOM signal

The file preview and its spinner render the instant a file is selected, and the spinner is
**never cleared** — so "the preview is visible" proves nothing. The only ground truth is the
S3 `PUT` carrying the bytes:

```ts
const fileUpload = page.waitForResponse(
    (r) => r.request().method() === 'PUT' && /amazonaws\.com/.test(r.url()),
    { timeout: UPLOAD_TIMEOUT },
);
await page.locator('input[type="file"][accept=".zip"]').setInputFiles(MOD_ARCHIVE_PATH);
invariant((await fileUpload).ok(), 'upload failed');
```

Keep this shape. An earlier version waited on a CSS class the redesign deleted, and the
"fixed" version waited on the preview being visible — which would happily publish a 5GB mod
that is still uploading.

## Shipping a fix

The upload test is the only artifact that ships; a fix that restores it needs a release. See
[`RELEASING.md`](references/RELEASING.md) for the conventional-commit and
`commit-and-tag-version` procedure, including two flags that are easy to lose.
