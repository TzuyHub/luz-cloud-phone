# LUZ CLOUD PHONE API

All protected routes require the `luz_session` HttpOnly cookie.

## Health and system

- `GET /api/health` - database health; not proof of Android availability
- `GET /api/system/status` - protected database/storage/host/device status
- `GET /api/plans` - protected account plan catalog

## Authentication

- `POST /api/auth/register`
- `POST /api/auth/login`
- `POST /api/auth/logout`
- `GET /api/auth/me`
- `GET /api/auth/sessions`
- `DELETE /api/auth/sessions/:id`
- `GET /api/auth/login-history`
- `POST /api/auth/verify-email`
- `POST /api/auth/verify-email/resend`
- `POST /api/auth/forgot-password`
- `POST /api/auth/reset-password`

## Account and dashboard

- `GET /api/account`
- `PATCH /api/account/profile`
- `POST /api/account/password`
- `DELETE /api/account`
- `GET /api/dashboard`

## Storage

- `GET /api/storage`
- `POST /api/storage/folders`
- `POST /api/storage/files`
- `GET /api/storage/items/:id/download`
- `GET /api/storage/items/:id/preview`
- `PATCH /api/storage/items/:id`
- `POST /api/storage/items/:id/copy`
- `DELETE /api/storage/items/:id`

Storage endpoints are owner-scoped. Upload content uses
`application/octet-stream`, the 20 MiB limit, and `X-File-Type`.

## Devices

- `GET /api/devices`
- `GET /api/devices/:id`
- `POST /api/devices` - currently `501 Not Implemented`
- `POST /api/devices/:id/start` - currently `501`
- `POST /api/devices/:id/stop` - currently `501`
- `POST /api/devices/:id/restart` - currently `501`
- `DELETE /api/devices/:id` - currently `501`

The database can hold future device records, but the API does not create or
report fake devices. All lifecycle endpoints are blocked until a verified
Runtime Host exists.

## Runtime

- `POST /api/runtime/register` - admin; currently `501`
- `GET /api/runtime/hosts` - admin; returns database records
- `GET /api/runtime/hosts/:id` - admin; returns one database record

## Administration and notifications

- `GET /api/admin/users`
- `PATCH /api/admin/users/:publicId`
- `GET /api/admin/audit`
- `GET /api/notifications`
- `PATCH /api/notifications/:id/read`
- `POST /api/notifications/read-all`

Admin routes require `ADMIN` or `SUPER_ADMIN`. Role changes require
`SUPER_ADMIN`.
