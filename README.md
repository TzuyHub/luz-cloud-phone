# LUZ CLOUD PHONE

Authentication foundation for the LUZ CLOUD PHONE web application.

## Run in GitHub Codespaces
Requires Node.js 20+.

```bash
npm install
cp .env.example .env
npm start
```

Open port 3000 from the Codespaces Ports tab.

## API
- `POST /api/auth/register` — JSON body: `{"email":"...","password":"..."}`
- `POST /api/auth/login` — verify credentials and issue a session cookie
- `GET /api/auth/me` — current account
- `POST /api/auth/logout` — revoke current session
- `GET /api/account` — example protected route
- `GET /api/health` — health check

## Credential and token handling
- Passwords are hashed with bcrypt (12 rounds); plaintext passwords are never stored.
- Passwords require at least 8 characters and are limited to 72 UTF-8 bytes.
- Session token is generated from 32 cryptographically random bytes. Only its SHA-256 hash is stored in SQLite.
- The raw token is placed in an HttpOnly, SameSite=Strict cookie; Secure is enabled in production.
- Sessions expire after seven days. Logout revokes the server-side session.
- Authentication endpoints are rate limited.

## Protecting cloud-phone operations
Add `auth.requireAuth` to every API that creates, starts, stops, views, or controls a device. Add device ownership checks before returning or controlling a device. Do not expose host-control or Android-container endpoints without authorization.

## Deployment
Use HTTPS and `NODE_ENV=production`. Keep SQLite on persistent storage and back up the database. Never commit `.env` or database files.

This commit adds authentication only. It does not yet provision or run an Android container.
