# LUZ CLOUD PHONE Troubleshooting

## `better_sqlite3.node` ABI mismatch

Use Node.js 20. The native module is not validated on Node.js 26.

```bash
npx --yes node@20 --test
```

## Login works locally but fails on GitHub Pages

Pages and the API must share a trusted site/proxy architecture or use explicit
credentialed CORS and secure cross-site cookies. Configure
`PAGES_API_BASE_URL`, `APP_ALLOWED_ORIGINS`, and `COOKIE_SAME_SITE`; verify
browser cookie policies. Never place API secrets in Pages.

## Device operations return 501

This means no verified Runtime Host is configured. It is intentional. Do not
expect fake devices, lifecycle success, or Android metrics.

## Runtime Host reports OFFLINE or INCOMPATIBLE

Verify host heartbeat and capability evidence before provisioning. Confirm
KVM/container support, permissions, RAM, disk, dependencies, and ADB
connectivity on the actual Linux host.

## Storage quota exceeded

Check `storage_quota_bytes` and actual measured file usage. Folder copy and
upload operations enforce quota before metadata commit.

## Storage file content is unavailable

The storage listing marks a file whose database metadata exists but whose
object bytes are missing as unavailable. The API returns HTTP 410 and writes a
`storage_object_missing` log entry without logging the filename or contents.
Check that `STORAGE_DIR` is the same durable directory used with `DB_PATH`,
then restore the exact object from backup. Do not delete metadata or the
database to suppress the error; the application cannot reconstruct missing
file bytes.

## Registration email takes too long or fails

Account, profile, and session creation is committed transactionally before
email delivery is attempted. Provider requests are aborted after at most five
seconds (`EMAIL_DELIVERY_TIMEOUT_MS` can lower, but not raise, this limit). The
registration response reports email as `failed` or `not_configured`; it never
claims delivery succeeded. If the browser reports a registration timeout, try
signing in before submitting registration again. Unique email/username
constraints prevent duplicate accounts.

## Database migration error

Do not delete `data/luz.db`. Restore a backup and inspect migration versions.
Migrations are additive and should not reset existing records.
