# LUZ CLOUD PHONE Source Inventory

## Maintained source

| Path | Purpose |
| --- | --- |
| `server.js` | Express API, middleware, route surface, static frontend serving |
| `src/auth.js` | Registration, login, sessions, email tokens, password reset |
| `src/db.js` | SQLite setup and additive migrations 1-7 |
| `src/admin.js` | Role-gated account management and audit listing |
| `src/storage.js` | Owner-scoped local storage, copy/move/preview/quota logic |
| `src/notifications.js` | In-app notification storage and read operations |
| `src/email.js` | Configurable HTTPS email-provider and action-link contract |
| `public/index.html` | Static application shell and dashboard sections |
| `public/app.js` | Frontend API calls and UI state |
| `public/styles.css` | Dark/light responsive interface |
| `index.html` | GitHub Pages root entrypoint, uses the maintained public assets |
| `config.js` | Public API URL configuration; intentionally blank until configured |
| `src/plans.js` | Database-backed public plan catalog |
| `test/auth.test.js` | Integration/migration/security-oriented auth/storage/admin tests |
| `.devcontainer/devcontainer.json` | Node 20 Codespaces setup |
| `.env.example` | Local/deployment environment variables |
| `package.json` | Node 20 package manifest |
| `package-lock.json` | Reproducible dependency lock |
| `luz-cloud-phone-auth.zip` | Original preserved starter archive |

## Documentation

The current `docs/` directory contains account, admin, architecture,
deployment, Codespaces, GitHub Pages, runtime-host, security, and storage
documentation. The original README is maintained and explicitly marks Android
features as unavailable until a verified runtime exists.

## ZIP staging inventory

`/tmp/luz-cloud-phone-auth-audit/luz-cloud-phone-auth/` contains:

- `.env.example`
- `.gitignore`
- `README.md`
- `package.json`
- `public/index.html` redirects legacy `/public/` paths to the root entrypoint
- `server.js`
- `src/auth.js`

The staging directory is outside the repository and is not a maintained
source path. The original archive remains at `luz-cloud-phone-auth.zip`.

## Database inventory

The migration implementation owns these domains:

- `users`
- `sessions`
- `schema_migrations`
- `login_history`
- `email_action_tokens`
- `profiles`
- `storage_items`
- `audit_logs`
- `notifications`

Missing required domains for the master platform:

- `devices`
- `runtime_hosts`
- `device_assignments`
- `activity_logs` (login history and audit tables exist but are separate)
- `system_settings`
- application/package records
- streaming signaling records

## API inventory

Implemented protected or public routes include:

- Authentication and session routes
- Verification/reset routes
- Account profile/password/deletion routes
- Dashboard route
- Storage, notification, and admin routes
- Health route

No runtime-host registration or device lifecycle route is implemented.
