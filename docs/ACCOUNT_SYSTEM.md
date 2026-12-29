# Account System

## Implemented

- Registration requires a unique email, unique lowercase username, password,
  matching password confirmation, and explicit terms acceptance.
- Passwords use bcrypt with 12 rounds and are never returned by APIs.
- Each account has a server-generated UUID for internal identity and a
  permanent `LUZ-000001`-style public display ID. Public IDs are not
  credentials.
- Login uses a 32-byte random HttpOnly cookie. Only its SHA-256 hash is stored.
- Sessions expire after seven days. Users can list active sessions and revoke
  any session belonging to their own account.
- Accounts can inspect recent successful sign-ins and failed sign-ins for a
  known account.
- Email verification and password reset use expiring, one-time tokens; only
  SHA-256 token hashes are stored. Password reset revokes all sessions.
- Verification and reset delivery use a configurable bearer-authenticated HTTP
  email gateway. A real provider is not configured by default; the public
  account URL is required to use HTTPS in production.
- Registration stores the account, profile, and initial session in one SQLite
  transaction before attempting email delivery. Provider requests have a
  five-second maximum timeout. A delivery failure does not undo the account or
  return an error implying account creation failed: the API returns `201` with
  `emailVerification: "failed"` and an explicit message. Without provider
  settings it returns `emailVerification: "not_configured"` and creates no
  verification token. Structured stage logs include a random request ID and
  elapsed times, never passwords, tokens, or email addresses.
- Unique email and username constraints prevent duplicate accounts. If a
  client loses the response after the transaction commits, the UI advises
  attempting login before resubmitting registration.
- Users can update display name, language, theme, and notification preferences;
  change their password (revoking other sessions); and delete their account
  after password and exact public-ID confirmation.
- Database migrations preserve existing users and active sessions.
- New accounts start as `USER` / `FREE`, active, with initial quota values.
  The local file-storage API enforces the storage quota; device quotas are
  stored but not enforced until device provisioning exists. There is no
  self-service role or plan update endpoint.
- Administrators can update account plans and quotas through the separate
  role-gated Admin Center. Only super administrators can change roles; bootstrap
  requires a trusted out-of-band database operation. See
  [`ADMIN_CENTER.md`](ADMIN_CENTER.md).

## API

Registration body:

```json
{
  "email": "name@example.com",
  "username": "luz_user",
  "password": "a-long-password",
  "passwordConfirmation": "a-long-password",
  "termsAccepted": true
}
```

Endpoints: `POST /api/auth/register`, `POST /api/auth/login`,
`GET /api/auth/me`, `GET /api/auth/sessions`,
`DELETE /api/auth/sessions/:id`, `GET /api/auth/login-history`,
`POST /api/auth/logout`, `POST /api/auth/verify-email`,
`POST /api/auth/verify-email/resend`, `POST /api/auth/forgot-password`,
`POST /api/auth/reset-password`, authenticated `GET /api/account`,
`PATCH /api/account/profile`, `POST /api/account/password`, and
`DELETE /api/account`. Admin routes and in-app notifications are documented in
[`ADMIN_CENTER.md`](ADMIN_CENTER.md).

## Not implemented

Profile-picture uploads and production email-provider configuration are not
implemented. Device quota enforcement requires the unavailable device service.
An account is verified only after a valid one-time token is consumed.
