# Security

## Implemented controls

- bcrypt password hashing, input length checks, and duplicate email/username
  constraints.
- Cryptographically random session tokens; only token hashes are persisted.
- HttpOnly and SameSite=Strict session cookies; Secure cookies in production.
- Seven-day server-side expiry and per-session revocation.
- Protected account/session/history routes and ownership-scoped session
  revocation.
- Rejects requests with an untrusted `Origin`; production allowlist entries
  must be HTTPS.
- Express security headers, disabled `X-Powered-By`, bounded JSON body size,
  and authentication rate limiting.
- SQLite parameterized statements, foreign keys, and transactional additive
  migrations.
- The Pages build rejects API URL credentials, query strings, and fragments
  so public frontend configuration cannot expose provider or API secrets.
- Local storage uses opaque generated object keys, per-account ownership checks,
  private per-user directories, a 20 MiB upload cap, server-enforced byte
  quotas, attachment downloads with `nosniff`, and cleanup on account deletion.
  Previews are limited to small allowlisted image/text/JSON types; text is
  rendered as text, with `nosniff` and a sandbox policy on the preview response.
- Registration cannot set roles, plan, status, or quotas.
- Admin user/plan/quota APIs require an administrator role on the server.
  Only a super administrator can modify roles; self-role changes and self-
  suspension are rejected, and the last active super administrator cannot be
  suspended or self-delete.
- Privileged user updates and account self-deletion are recorded in a
  transactional audit log. In-app notification reads and updates are scoped
  to their owning account.
- Email action tokens are random, expiring, single-use, and stored only as
  SHA-256 hashes. Password reset invalidates every account session.
- Verification/reset links reject non-HTTPS `PUBLIC_APP_URL` values in
  production.
- Password changes revoke all other sessions; account deletion requires the
  current password and exact public-ID confirmation.

## Required before production

- Configure HTTPS, secure persistent database storage, backups, and secrets.
- Add CSRF tokens where needed and an explicit, tested cross-origin/CORS policy before
  hosting the frontend and API on different sites. Current same-origin
  `SameSite=Strict` cookies are not a finished GitHub Pages/API authentication
  design.
- Configure a real email provider and verify production HTTPS delivery,
  domain/origin configuration, and recovery handling.
- Add administrator authorization, privileged-operation audit events, and
  security monitoring before administrative features.
- Review dependency advisories and run repository security scanning before
  production release.
- Do not expose Runtime Host credentials, raw ADB, unrestricted filesystem
  operations, or unowned device resources.

## Review scope

The starter, local-storage changes, and current admin/notification changes
received independent reviews; no exploitable issues remain known. A production
`PUBLIC_APP_URL` HTTPS configuration gap identified during review was fixed
and tested. This is not a complete security certification of the growing
platform. Automated tests cover auth, tokens, additive migrations, storage
ownership/quota, admin boundaries, audit events, and notification isolation.
Real provider, runtime, WebSocket, and production deployment security remain
unimplemented or untested.
