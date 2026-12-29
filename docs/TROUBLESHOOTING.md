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

## Database migration error

Do not delete `data/luz.db`. Restore a backup and inspect migration versions.
Migrations are additive and should not reset existing records.
