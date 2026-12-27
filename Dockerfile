FROM mcr.microsoft.com/playwright:v1.65.1-jammy

WORKDIR /app

COPY package.json .
COPY yarn.lock .

RUN yarn install --frozen-lockfile

COPY . .

WORKDIR /app/mod
