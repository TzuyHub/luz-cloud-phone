# LUZ CLOUD PHONE

**Your Android. Your Cloud. Your Control.**

This repository currently contains the account system, a local persistent file
storage service, and an initial dashboard for LUZ CLOUD PHONE. It is not yet a
cloud Android service: no Runtime Host, Android images, device lifecycle APIs,
WebRTC control, S3-compatible object storage, real email provider, or
production deployment is included. The app never simulates a device or reports
an unverified runtime as available.

## Requirements and local setup

Use Node.js 20 LTS. The native `better-sqlite3` dependency has not been
validated on Node.js 26.

```bash
npm install
cp .env.example .env
npm start
```

Open `http://localhost:3000`. To run the automated tests:

```bash
npm test
```

The Codespaces devcontainer installs dependencies and forwards port 3000; run
`npm run dev` after the container is ready.
GitHub Pages serves the root `index.html` from `main`/`/`; the source app
assets remain under `public/`. The static page reports its backend as
unconfigured until a separately hosted API URL is provided.

The SQLite database is created at `data/luz.db` by default. Set `DB_PATH` to a
persistent location in hosted environments. Database schema changes use
additive, versioned migrations; the existing users and sessions tables and
records are preserved.

## Implemented API

- `POST /api/auth/register` — requires `username`, `email`, `password`,
  `passwordConfirmation`, and `termsAccepted: true`.
- `POST /api/auth/login` — verifies credentials and issues a session cookie.
- `GET /api/auth/me` — returns the signed-in account with its public account ID.
- `POST /api/auth/verify-email` — consumes a one-time verification token.
- `POST /api/auth/verify-email/resend` — sends a new verification message.
- `POST /api/auth/forgot-password` — requests a one-time password reset link.
- `POST /api/auth/reset-password` — consumes a reset token and revokes all sessions.
- `GET /api/auth/sessions` — lists the current account's active sessions.
- `DELETE /api/auth/sessions/:id` — revokes one of the current account's sessions.
- `GET /api/auth/login-history` — returns recent successful/known-account
  failed login attempts.
- `POST /api/auth/logout` — revokes the current session.
- `GET /api/account` — returns the protected profile, identity, and quota summary.
- `GET /api/dashboard` — returns protected account and recent-login data plus
  explicit device and Runtime Host states; device metrics remain `null` until
  a verified service exists. Local storage usage is measured.
- `GET /api/storage?limit=50&offset=0` — lists owner-scoped files and folders
  with measured usage and page totals (limits are bounded to 100 items).
- `POST /api/storage/folders` — creates an owner-scoped folder.
- `POST /api/storage/files?name=...&parentId=...` — uploads a bounded raw
  `application/octet-stream` body.
- `GET /api/storage/items/:id/download` — downloads an owned file as an
  attachment.
- `GET /api/storage/items/:id/preview` — previews owner-scoped raster images,
  plain text, or JSON up to 2 MiB.
- `PATCH /api/storage/items/:id` — renames or moves an owned item.
- `POST /api/storage/items/:id/copy` — copies an owned file or folder tree
  (folder copies are limited to 1,000 items).
- `DELETE /api/storage/items/:id` — deletes an owned file or empty folder.
- `GET /api/notifications` — lists the signed-in user's in-app notifications.
- `PATCH /api/notifications/:id/read` and `POST /api/notifications/read-all`
  — mark owned notifications read.
- `GET /api/admin/users?search=...` — privileged account search.
- `PATCH /api/admin/users/:publicId` — privileged role/plan/status/quota
  updates with an audit event.
- `GET /api/admin/audit` — privileged audit-log listing.
- `PATCH /api/account/profile` — updates display name, language, theme, and
  notification preference.
- `POST /api/account/password` — changes password and revokes other sessions.
- `DELETE /api/account` — deletes the account only after password and public-ID
  confirmation.
- `GET /api/health` — process health endpoint; it does not imply Android host
  availability.

## Account and session guarantees

- Passwords are bcrypt-hashed (12 rounds); plaintext passwords are not stored.
- Email and username are unique. New accounts get a server-generated stable
  `LUZ-000001`-style public ID and an internal UUID. Public IDs are display
  values, not credentials.
- Existing account IDs and active session rows are preserved by migrations.
- Session tokens use 32 cryptographically random bytes; only SHA-256 token
  hashes are stored. The cookie is HttpOnly and SameSite=Strict; Secure is
  enabled in production.
- Sessions expire after seven days. Accounts can inspect and revoke their own
  sessions. Authentication endpoints are rate limited outside tests.
- Terms acceptance is required at registration and its version/time are stored.
- Verification and password recovery use hashed, expiring one-time tokens. Email
  delivery requires a configured HTTPS provider endpoint in production.

## Current delivery status

| Area | Status |
| --- | --- |
| Existing auth starter extracted to maintained source | PASS |
| Additive identity, profile, token, and login-history migrations | PASS |
| Account center profile/preferences/password/deletion APIs | PASS |
| Protected dashboard with real account/activity and capability status | PASS |
| Additive plan/runtime/device/application/activity/system schema | PASS |
| Truthful unavailable device and 501 lifecycle APIs | PASS |
| Root GitHub Pages entrypoint and unavailable backend status | PASS |
| GitHub Pages branch source (`main`, root) | CONFIGURED; latest deployment verified built |
| Owner-scoped local file manager, upload/download/delete, folders, search, safe previews, rename/copy, pagination, and quotas | PASS |
| Admin account/plan/quota APIs, role controls, and audit log | PASS |
| In-app login, account-update, and storage warning notifications | PASS |
| Registration, duplicate handling, email timeout/unconfigured provider tests | PASS |
| Login, logout, session revocation/expiry tests | PASS |
| Verification/reset flows and email gateway contract | PASS (tested against a local HTTP stub) |
| Delivery through a real email provider | BLOCKED: provider credentials are not configured |
| Codespaces Node.js 20 devcontainer and port forwarding | PASS (configuration validated) |
| Device counts and lifecycle | BLOCKED: no device service or verified Runtime Host is available |
| Move items through the API and to visible destinations in the file manager | PASS |
| Plan-tier quota catalog, device quota enforcement, and S3/R2 backends | NOT IMPLEMENTED |
| Runtime-host, device, remote-control, and APK features | NOT IMPLEMENTED |
| Email notifications beyond verification/recovery | NOT IMPLEMENTED |
| GitHub Pages deployment and production API | NOT CONFIGURED |
| Android 13/14 compatibility | NOT TESTED: no Runtime Host is available |

Do not use this starter to expose device/host operations. Any future privileged
API must require server-side authentication and ownership/role checks. See
[`docs/ACCOUNT_SYSTEM.md`](docs/ACCOUNT_SYSTEM.md),
[`docs/ADMIN_CENTER.md`](docs/ADMIN_CENTER.md), and
[`docs/SECURITY.md`](docs/SECURITY.md) for the current boundaries.

## Configuration and deployment

Copy `.env.example` to `.env` for local development. Never commit `.env`,
database files, session tokens, or runtime-agent credentials. Production
deployment requires HTTPS, persistent SQLite storage with backups, and an
explicitly configured API origin. `APP_ALLOWED_ORIGINS` is only an Origin
allowlist; cross-origin CORS/API hosting is not configured. GitHub Pages can host only a static frontend;
it cannot host this Node.js API, SQLite, Docker, or Android containers.
