# Cloud Storage

## Current implementation

The app provides a local persistent storage backend. Set `STORAGE_DIR` to a
durable directory outside the public web root; the default is
`data/storage/`. File bytes are stored on disk, while names, ownership, sizes,
MIME metadata, and folder relationships are stored in SQLite. Each file gets
an opaque server-generated object key and is never served by static hosting.

The backend enforces each account's `storage_quota_bytes` against measured
stored file sizes. Upload requests are limited to 20 MiB and require an
`application/octet-stream` body. Downloads use attachment disposition and
`X-Content-Type-Options: nosniff`. Deleting an account removes its private
storage directory.

## API

- `GET /api/storage?parentId=...&limit=50&offset=0` lists an owned folder's
  immediate contents. `limit` defaults to 100 and is bounded to 1-100;
  `offset` defaults to 0 and is bounded to 1,000,000.
- `GET /api/storage?search=...&limit=50&offset=0` searches the account's file
  and folder names. Both responses include `totalItems`, `limit`, and `offset`.
- `POST /api/storage/folders` creates a folder (`name`, optional `parentId`).
- `POST /api/storage/files?name=...&parentId=...` uploads a bounded raw body;
  optional `X-File-Type` records the MIME type.
- `GET /api/storage/items/:id/download` downloads an owned file.
- `GET /api/storage/items/:id/preview` previews owned PNG, JPEG, GIF, WebP,
  plain-text, and JSON files up to 2 MiB. Other file types are rejected.
- `PATCH /api/storage/items/:id` renames an item or moves it into an owned
  destination folder (send `parentId: null` to move it to the root).
- `POST /api/storage/items/:id/copy` copies an owned file or folder tree,
  optionally using a new `name` and `parentId`. Folder copies are limited to
  1,000 items and count all copied file bytes against the account quota.
- `DELETE /api/storage/items/:id` deletes an owned file or an empty folder.

Names cannot contain path separators, duplicate names are rejected within a
folder, and all operations require an authenticated owner. Folder deletion
returns a conflict while it contains items.

## Not implemented

The UI supports pagination, safe previews, rename, file/folder copy, and moving
items to the current/visible folders or account root. Previews are owner-checked,
allowlisted, size-bounded, served with `nosniff` and a sandbox policy, and text
content is rendered as text rather than HTML. The API supports moving into any
owned folder. Administrators can edit per-account storage quotas in the Admin
Center. Plan-tier quota catalogs, device quota enforcement, and S3-compatible
or Cloudflare R2 storage are not implemented.
The local backend is a single-server development/deployment option, not a
replicated object store. Back up the storage directory together with the
SQLite database.

Storage listings report `contentAvailable` for each file using its
server-generated object reference and the configured storage directory. When
the database row exists but its object file does not, download, preview, and
copy return HTTP 410 and log a `storage_object_missing` event containing only
internal user/item IDs. Metadata is preserved; restore the object from backup
and confirm `STORAGE_DIR` points to the directory used with this database. The
backend cannot reconstruct missing file bytes.
