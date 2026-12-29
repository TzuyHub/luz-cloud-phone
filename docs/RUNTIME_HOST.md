# Runtime Host

No Runtime Host Agent or Android runtime is present. The current app cannot
create, start, stop, stream, or control Android devices. Android 13/14
compatibility is therefore not tested.

## Required before integration

- Provision a separate host with a supported Redroid, Waydroid, or Android VM
  runtime and verify actual host capabilities.
- Register hosts with revocable, scoped credentials; never return agent
  credentials to a browser.
- Require HTTPS in production and authenticate every host operation.
- Report measured capability and host state (`ONLINE`, `OFFLINE`,
  `INCOMPATIBLE`, or `ERROR`) rather than assuming support.
- Enforce device ownership, plan/quota authorization, rate limits, audit logs,
  and WebSocket Origin checks at the service boundary.
- Test start/stop and ADB against a real supported runtime before advertising
  the device as running.

Codespaces and GitHub Pages are not considered Android virtualization hosts.
