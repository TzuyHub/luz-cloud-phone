# LUZ CLOUD PHONE Test Report

## Executed automated tests

Command:

```bash
npx --yes node@20 --test
```

Result: 18/18 PASS using Node.js 20.

Coverage includes registration, duplicate identity rejection, login/logout,
legacy migration preservation, session and password behavior, storage ownership,
quotas, folder copy, previews, pagination, admin boundaries, audit events,
plan catalog, runtime schema, unavailable device behavior, root Pages assets,
and CORS preflight/origin rejection. Added coverage confirms registration is
bounded when the email provider stalls, no-provider registration is explicit,
duplicate retries do not create extra users/sessions, and missing storage
objects are marked unavailable without deleting metadata.

The system Node.js version is 26.13.1 while `better-sqlite3` is built for Node
20 (ABI 115). Running plain `npm test` under Node 26 fails before tests load
with `ERR_DLOPEN_FAILED`; use Node.js 20 as required by `package.json`.

## Static build

Command:

```bash
npm run build:pages
```

Result: PASS; generated `dist/.nojekyll`, `dist/index.html`, `dist/config.js`,
and `dist/public/` assets.

## Browser smoke tests

- PASS: folder copy UI
- PASS: pagination next-page UI
- PASS: text preview rendered as text, not HTML
- PASS: authenticated registration/dashboard/storage UI

## Remaining classifications

| Area | Classification |
| --- | --- |
| Authentication/account/storage/admin | PASS |
| Pages static build | PASS |
| Pages/API cross-origin browser authentication | BLOCKED; architecture/provider not configured |
| GitHub Pages deployment | PASS; managed deployment succeeded for `780986d6a96dda0fbd36757d1437dc9370c2e4de` |
| Public website HTTP/browser verification | BLOCKED; this environment could not resolve `tzuyhub.github.io` |
| Runtime Host registration/heartbeat | NOT IMPLEMENTED |
| Android 13/14 provisioning | NOT TESTED; no real host |
| ADB operations/APK management | BLOCKED |
| WebRTC streaming/input | BLOCKED |
| Real terminal | BLOCKED |
| Email delivery provider | BLOCKED; no credentials |
| Production backup/restore | NOT TESTED |

The successful Pages workflow is
[run 52532357817](https://github.com/TzuyHub/luz-cloud-phone/actions/runs/52532357817).
The Pages API reports the site as built at
https://tzuyhub.github.io/luz-cloud-phone/, but direct browser and HTTP checks
from this environment failed with DNS resolution errors.
