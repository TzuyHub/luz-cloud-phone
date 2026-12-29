# Architecture

## Current implementation

The repository currently runs a single Node.js/Express process. `server.js`
serves the static account page and JSON API. `src/auth.js` handles account
registration, login, cookies, sessions, and account endpoints.
`src/db.js` opens SQLite and applies additive schema migrations. The frontend
uses same-origin requests and does not contain an API secret.

The protected `GET /api/dashboard` endpoint returns account quota and plan
data, recent login activity, measured local storage usage, and explicit
Runtime Host/device capability states. Device counts remain `null` until a
verified device service exists.

SQLite stores user/account metadata, hashed session tokens, login history, and
owner-scoped storage metadata. File bytes live in a private local storage
directory; Android images and runtime workloads are not stored or hosted here.

## Current database

- `users` retains the starter's integer primary key and email/password fields.
  The integer is internal-only. `internal_uuid` is a server-generated internal
  identifier; `public_id` is the immutable `LUZ-000001` display identifier.
- `sessions` stores only the SHA-256 hash of a random bearer cookie.
- `schema_migrations` records additive schema versions.
- `login_history` records successful sign-ins and failed sign-ins for known
  accounts.
- `email_action_tokens` stores hashed, expiring verification/reset tokens.
- `profiles` stores display name and UI preferences; it does not store image
  files.
- `storage_items` stores owner-scoped file and folder metadata, never file
  bytes.
- `audit_logs` preserves administrator actions with public actor/target IDs.
- `notifications` stores user-owned in-app notices with read timestamps.

Migration 1 adds account identity, status, plan, and initial quota fields.
Migration 2 adds login history, migration 3 adds email action tokens, and
migration 4 adds profiles. Migrations are transactional and do not reset
existing users or sessions. Migration 5 adds storage metadata, migration 6
adds audit logs, migration 7 adds in-app notifications, and migration 8 adds
account plans plus additive runtime-host, device, assignment, application,
activity-log, and system-setting schema. Migration 8 does not provision any
fake runtime or device.

## Target deployment boundary

The future system needs separate components for:

1. Static frontend (potentially GitHub Pages).
2. HTTPS account/API service and persistent metadata database.
3. Isolated object storage for user files.
4. Runtime Host Agent on verified Android-capable infrastructure.

GitHub Pages is static hosting only. Codespaces is a development environment,
not an assumed KVM/Binderfs/Android virtualization host. These components are
not configured in the current repository; no device or host is simulated.

## Runtime data flow (not implemented)

When a supported host is available, the API should authorize the user's
ownership and quota before issuing a short-lived, scoped command to a
credential-authenticated Runtime Host Agent. The Agent should return measured
capabilities and actual lifecycle results. Remote-control signaling should
use short-lived authorization tied to one device and validate WebSocket
origins. No unrestricted ADB or host filesystem endpoint should be exposed.
