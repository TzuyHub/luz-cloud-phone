# LUZ CLOUD PHONE Installation

## Codespaces or local development

Requirements:

- Node.js 20
- A writable persistent SQLite location
- A private persistent storage directory
- Node package dependencies

```bash
npm install
cp .env.example .env
npm run dev
```

Open `http://localhost:3000`. The Codespaces devcontainer forwards port 3000.

## Environment

Set `DB_PATH`, `STORAGE_DIR`, `PUBLIC_APP_URL`, `APP_ALLOWED_ORIGINS`, and
email-provider variables as needed. Never commit `.env`.

In production:

- use HTTPS
- set `PUBLIC_APP_URL` to the exact HTTPS application URL
- set `COOKIE_SAME_SITE` carefully
- set a persistent database and storage directory
- configure a real email provider
- back up SQLite and storage together

## Static GitHub Pages build

```bash
npm run build:pages
```

The output is `dist/`. Set `PAGES_API_BASE_URL` to a separately hosted HTTPS
API if Pages and API are on different origins. For account cookies, a same-site
proxy or same-origin deployment is preferred.

## Android host

GitHub Codespaces and GitHub Pages are not Android virtualization hosts.
Android support requires a separate persistent Linux host with verified
capabilities and an independent Runtime Host Agent.
