# LUZ CLOUD PHONE Implementation Plan

## Objective

Complete the platform incrementally from the existing maintained source,
preserving SQLite records and the original ZIP. Android and Runtime Host
features must remain unavailable until measured and verified.

## Phase status

| Phase | Status | Next action |
| --- | --- | --- |
| 1. Repository audit | PASS | Audit reports generated |
| 2. ZIP/source analysis | PASS | ZIP extracted separately and inventoried |
| 3. Architecture/migration plan | IN PROGRESS | Decide additive backend structure and Pages deployment contract |
| 4. Backend/authentication | PARTIAL PASS | Harden CSRF/CORS and test remaining account flows |
| 5. Frontend/GitHub Pages | PARTIAL PASS | Root entrypoint and branch-root Pages configuration verified; backend API and authentication are not configured |
| 6. Database/persistence | PARTIAL PASS | Additive runtime/device/application/settings migrations added; backup/restore remains untested |
| 7. Runtime Host Agent | BLOCKED | Requires a real Linux host and Android runtime |
| 8. Android integration | BLOCKED | Requires verified KVM/compatibility and runtime |
| 9. Streaming/control | BLOCKED | Requires real frame/input transport |
| 10. Administration/security | PARTIAL PASS | Complete plan policy and runtime audit operations |
| 11. Automated testing | PARTIAL PASS | Add runtime/Pages/security test classifications |
| 12. Docs/final report | IN PROGRESS | Add API/installation/troubleshooting/test report |

## Architecture migration

Preserve `server.js` and `src/` for compatibility, but introduce domain modules
instead of recreating the project:

- `backend/src/routes/` for Express routers
- `backend/src/middleware/` for auth, rate, origin, and validation
- `backend/src/services/` for accounts, storage, runtime, and admin
- `backend/src/database/migrations/` for additive migration modules
- `runtime-host/src/` for an independent agent
- `runtime-host/adapters/` for emulator/container implementations
- `tests/unit/`, `tests/integration/`, `tests/security/`, `tests/frontend/`
- `tests/runtime/` for capability and provisioning checks

The migration should be additive and compatibility-preserving. Do not move or
delete existing working files until routes and tests are migrated.

## Highest-priority implementation sequence

1. Complete the static frontend build contract and GitHub Pages workflow,
   using `https://tzuyhub.github.io/luz-cloud-phone/` as the base path.
2. Implement an explicit Pages/API authentication architecture. Prefer the
   API and frontend on the same site or same-site proxy; avoid cross-site
   session assumptions. Add and test CSRF behavior.
3. Add additive SQLite migrations for runtime hosts, devices, assignments,
   applications, activity/system settings, and streaming sessions.
4. Implement plan-tier policy in a server-side catalog; enforce device, CPU,
   RAM, Android-version, and storage limits before provisioning.
5. Build Runtime Host registration and authentication without exposing agent
   credentials to browsers.
6. Detect Linux capabilities and supported runtime dependencies. Record actual
   host states and measured metrics.
7. Add only a verified emulator/container adapter. Require host capability
   evidence and authenticated ADB access.
8. Implement device lifecycle and ownership checks; report actual lifecycle
   results only.
9. Implement real screen streaming with authenticated signaling, device
   ownership checks, Origin validation, reconnection, and authorized input.
10. Implement device file transfer and APK operations through the runtime.
11. Expand admin monitoring, audit, system settings, and notification events.
12. Add integration, frontend, security, and runtime compatibility tests.
13. Produce deployment and test reports. Do not deploy or publish.

## Required compatibility checks

- `/dev/kvm` presence and actual usability
- CPU virtualization support
- Required container/binder/cgroups/KVM permissions
- RAM and disk availability
- Android emulator/container dependencies
- Real ADB reachability
- Real frame delivery
- Real touch/keyboard input
- Host start/stop and restart behavior

No result should be marked PASS without an executed test.
