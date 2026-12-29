# Deployment

## Current state

The repository currently contains a local Node.js/Express application and
SQLite metadata store. There is no production backend configuration, hosting
workflow, or production API URL. Do not treat the health endpoint as proof of
Runtime Host or Android availability.

## Local development

1. Install Node.js 20 LTS.
2. Run `npm install`.
3. Copy `.env.example` to `.env`.
4. Run `npm start` and open port 3000.
5. Run `npm test` to validate auth and additive migration behavior.

Set `DB_PATH` to a durable writable path outside a public web root in deployed
environments. Back up the database before upgrades. Migrations are additive;
never delete the database to resolve migration errors.

Set `STORAGE_DIR` to a durable private directory outside the public web root.
Back up the database and storage directory together; local file storage is not
replicated across application instances.

For verification and password-reset email, configure `EMAIL_PROVIDER_URL`,
`EMAIL_PROVIDER_TOKEN`, `EMAIL_FROM`, and `PUBLIC_APP_URL`. Both the provider
endpoint and public app URL must use HTTPS in production. The provider endpoint
accepts a bearer-authenticated JSON POST with `from`, `to`, `subject`, and
`text`. No real provider is configured in this repository.

`APP_ALLOWED_ORIGINS` is a comma-separated Origin allowlist for rejecting
untrusted browser origins. It does not enable CORS; the current frontend and
API are same-origin only.

## Production prerequisites

Production deployment requires a supported Node runtime, HTTPS termination,
persistent database storage and backups, secure environment configuration,
monitoring, an explicit frontend/API origin and CSRF design, and an email
provider for actual email delivery. No production deployment is included or
performed.
