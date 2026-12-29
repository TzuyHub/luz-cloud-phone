# LUZ CLOUD PHONE Security Audit

## Automated and focused review status

A focused read-only security review was performed across authentication,
sessions, admin authorization, storage, copy, pagination, previews, and the
reviewed API boundaries. No exploitable vulnerabilities were found in that
scope.

This is not a production security certification.

## Positive controls observed

| Control | Status |
| --- | --- |
| Password hashing | PASS; bcrypt 12 rounds |
| Session identifiers | PASS; 32 random bytes, SHA-256 hash at rest |
| Session cookie | PASS; HttpOnly and Strict by default, Secure in production |
| SQLite statements | PASS; prepared parameterized queries in reviewed code |
| Foreign keys | PASS; enabled at database setup |
| Additive migrations | PASS; version tracking and transactional migrations |
| Device/storage ownership | PASS; storage operations require `user_id` ownership |
| Path handling | PASS; UUID object keys and controlled storage root |
| Upload limit | PASS; 20 MiB for raw uploads |
| Preview limit | PASS; 2 MiB and allowlisted MIME types |
| Preview rendering | PASS; text rendered in `<pre>`, sandbox/CSP/`nosniff` |
| Role boundaries | PASS; registration cannot grant role/plan/quota |
| Privileged audit | PASS; account changes and self-deletion audited |
| Origin allowlist | PASS; rejects unlisted browser Origin values |
| Rate limits | PASS; auth/account/storage/admin/notification middleware |

## Findings

One Pages build configuration issue was identified in a follow-up review:
credential-bearing API URLs could have been serialized into public
`dist/config.js`. The build now rejects usernames, passwords, query strings,
and fragments. No remaining actionable exploitable vulnerability was identified
in the reviewed current source.

## Blocked security surfaces

The following surfaces cannot be certified because they do not exist yet:

- Runtime Host HTTPS credentials and revocation
- Host registration and heartbeat authentication
- WebSocket Origin validation and signaling authorization
- ADB isolation and command allowlisting
- Real Android streaming
- Live device ownership and lifecycle authorization
- Credentialed GitHub Pages/API cross-origin authentication
- CSRF protection for cross-site cookie authentication
- Real email provider SSRF, delivery, and abuse controls
- Production database backups, encryption, monitoring, and restore tests

## Recommended pre-production controls

1. Use HTTPS and a dedicated same-site or same-origin API architecture.
2. Add explicit CSRF state for any cross-origin cookie-authenticated API.
3. Keep Runtime Host credentials server-only and make them short-lived/revocable.
4. Use device and assignment checks for every device operation.
5. Add an allowlisted ADB command and file-transfer API.
6. Validate WebSocket Origin and bind signaling to an owned active device.
7. Add security headers and HSTS at the production reverse proxy.
8. Configure secret rotation and environment-secret scanning.
9. Test database backup/restore, migration rollback, and storage reconciliation.
