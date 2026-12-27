import { test as setup, expect } from '@playwright/test';
import path from 'node:path';
import invariant from 'tiny-invariant';

const AUTH_FILE = path.join(__dirname, '.auth/user.json');

setup('authenticate', async ({ page }) => {
	invariant(process.env.USERNAME, 'You must provide a USERNAME');
	invariant(process.env.EMAIL, 'You must provide an EMAIL');
	invariant(process.env.PASSWORD, 'You must provide a PASSWORD');

	// A challenge page can look like a missing login button. Never log OAuth query strings.
	page.on('response', (response) => {
		if (!response.request().isNavigationRequest() || response.frame() !== page.mainFrame() || response.status() < 400) return;
		const { origin, pathname } = new URL(response.url());
		const challenge = response.headers()['cf-mitigated'] === 'challenge' ? ' (Cloudflare challenge)' : '';
		console.warn(`Login navigation: HTTP ${response.status()}${challenge} at ${origin}${pathname}`);
	});

	await page.goto('https://mods.paradoxplaza.com/');
	await page.getByRole('button', { name: 'Decline' }).click();
	await page.getByText('Log in').click();
	const loginModal = page.locator('[class*="SignInDialog-styles__root"]');
	await loginModal.getByRole('button', { name: 'Log in', exact: true }).click();
	await page.waitForURL(/.*login\.paradoxinteractive\.com.*/);
	await page.getByRole('button', { name: 'OK' }).click();
	await page.getByLabel('Email address').fill(process.env.EMAIL);
	await page.getByLabel('Password').fill(process.env.PASSWORD);
	await page.getByRole('checkbox', { name: 'Remember me' }).check();
	await page.getByRole('button', { name: 'LOGIN' }).click();
	await page.waitForURL(/.*mods\.paradoxplaza\.com.*/);
	// The OAuth callback can arrive before the app has stored its tokens. Wait for
	// the authenticated account indicator instead of capturing state after a delay.
	await expect(page.getByText(process.env.USERNAME, { exact: true })).toBeVisible({ timeout: 30_000 });

	await page.context().storageState({ path: AUTH_FILE });
});
