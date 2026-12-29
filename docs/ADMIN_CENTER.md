# Admin Center

## Access and bootstrap

The account-management and audit APIs require `ADMIN` or `SUPER_ADMIN` on the
server-side session. Registration cannot set a role. Bootstrap the first
super administrator out of band through trusted database access after creating
the account; back up the database first:

```sql
UPDATE users SET role = 'SUPER_ADMIN'
WHERE email = 'operator@example.com';
```

Do not expose database access to application users. Subsequent role changes
must use the super-admin API and are audited.

## Implemented

- Search up to 100 accounts by public ID, username, or email.
- Change account status, plan (`FREE`, `STANDARD`, `PRO`), storage quota, and
  device quota.
- `SUPER_ADMIN` can assign `USER`, `ADMIN`, or `SUPER_ADMIN`. An administrator
  cannot change their own role or suspend their own account. Only a
  super-admin can change roles.
- The last active super administrator cannot be suspended or self-delete.
- Successful account changes and self-deletion create audit records. The
  in-app Admin Center displays account controls and recent audit entries.

Storage quota changes are enforced by the local storage backend. Device quota
is stored and can be administered but is not enforceable until device
provisioning exists. Plan edits do not activate paid billing or payment
processing.

## In-app notifications

The user notification center currently records successful sign-ins,
administrator account changes, and storage warnings at 90% quota. Users can
list their own notifications and mark one or all read. The service retains at
most 100 notifications per account and returns the newest 50.

Email notifications, device/runtime failure notices, host-offline notices,
and notification preferences for event types are not implemented.

## API

- `GET /api/admin/users?search=...`
- `PATCH /api/admin/users/:publicId`
- `GET /api/admin/audit?limit=...`
- `GET /api/notifications`
- `PATCH /api/notifications/:id/read`
- `POST /api/notifications/read-all`
