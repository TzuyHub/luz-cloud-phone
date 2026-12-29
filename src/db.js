"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const Database = require("better-sqlite3");

const dbPath = process.env.DB_PATH || path.join(__dirname, "..", "data", "luz.db");
fs.mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });

const db = new Database(dbPath);
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");
db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expiry ON sessions(expires_at);
CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
`);

function hasColumn(table, column) {
  return db.prepare(`PRAGMA table_info(${table})`).all()
    .some(row => row.name === column);
}

function usernameFor(email, id, existing) {
  let base = email.split("@")[0]
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, "_")
    .replace(/^_+|_+$/g, "");
  if (!/^[a-z0-9]/.test(base)) base = `user_${base}`;
  if (base.length < 3) base = `user_${id}`;
  base = base.slice(0, 24);
  let candidate = base;
  let suffix = 1;
  while (existing.has(candidate.toLowerCase())) {
    const tail = `_${id}${suffix === 1 ? "" : `_${suffix}`}`;
    candidate = `${base.slice(0, 30 - tail.length)}${tail}`;
    suffix += 1;
  }
  existing.add(candidate.toLowerCase());
  return candidate;
}

function applyIdentityMigration() {
  const applied = db.prepare(
    "SELECT 1 FROM schema_migrations WHERE version = 1"
  ).get();
  if (applied) return;

  const migrate = db.transaction(() => {
    const columns = [
      ["internal_uuid", "TEXT"],
      ["public_id", "TEXT"],
      ["username", "TEXT"],
      ["status", "TEXT NOT NULL DEFAULT 'ACTIVE'"],
      ["role", "TEXT NOT NULL DEFAULT 'USER'"],
      ["plan", "TEXT NOT NULL DEFAULT 'FREE'"],
      ["storage_quota_bytes", "INTEGER NOT NULL DEFAULT 1073741824"],
      ["device_quota", "INTEGER NOT NULL DEFAULT 1"],
      ["email_verified_at", "TEXT"],
      ["terms_accepted_at", "TEXT"],
      ["terms_version", "TEXT"]
    ];
    for (const [column, definition] of columns) {
      if (!hasColumn("users", column)) {
        db.exec(`ALTER TABLE users ADD COLUMN ${column} ${definition}`);
      }
    }

    const existing = new Set(
      db.prepare("SELECT username FROM users WHERE username IS NOT NULL")
        .all()
        .map(row => row.username.toLowerCase())
    );
    const users = db.prepare(
      "SELECT id, email FROM users ORDER BY id"
    ).all();
    const update = db.prepare(`
      UPDATE users
      SET internal_uuid = COALESCE(internal_uuid, ?),
          public_id = COALESCE(public_id, ?),
          username = COALESCE(username, ?)
      WHERE id = ?
    `);
    for (const user of users) {
      update.run(
        crypto.randomUUID(),
        `LUZ-${String(user.id).padStart(6, "0")}`,
        usernameFor(user.email, user.id, existing),
        user.id
      );
    }

    db.exec(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_users_internal_uuid
        ON users(internal_uuid);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_users_public_id
        ON users(public_id);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username
        ON users(username COLLATE NOCASE);
      INSERT INTO schema_migrations (version, name)
        VALUES (1, 'permanent-account-identities');
    `);
  });
  migrate();
}

function applyLoginHistoryMigration() {
  const applied = db.prepare(
    "SELECT 1 FROM schema_migrations WHERE version = 2"
  ).get();
  if (applied) return;

  db.transaction(() => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS login_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        success INTEGER NOT NULL CHECK (success IN (0, 1)),
        user_agent TEXT,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_login_history_user_created
        ON login_history(user_id, created_at DESC);
      INSERT INTO schema_migrations (version, name)
        VALUES (2, 'login-history');
    `);
  })();
}

function applyEmailTokenMigration() {
  const applied = db.prepare(
    "SELECT 1 FROM schema_migrations WHERE version = 3"
  ).get();
  if (applied) return;

  db.transaction(() => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS email_action_tokens (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        purpose TEXT NOT NULL CHECK (purpose IN ('VERIFY_EMAIL', 'PASSWORD_RESET')),
        token_hash TEXT NOT NULL UNIQUE,
        expires_at INTEGER NOT NULL,
        used_at INTEGER,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_email_tokens_user_purpose
        ON email_action_tokens(user_id, purpose, expires_at);
      INSERT INTO schema_migrations (version, name)
        VALUES (3, 'email-action-tokens');
    `);
  })();
}

function applyProfileMigration() {
  const applied = db.prepare(
    "SELECT 1 FROM schema_migrations WHERE version = 4"
  ).get();
  if (applied) return;

  db.transaction(() => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS profiles (
        user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        display_name TEXT NOT NULL,
        avatar_key TEXT,
        language TEXT NOT NULL DEFAULT 'en' CHECK (language IN ('en', 'vi')),
        theme TEXT NOT NULL DEFAULT 'dark' CHECK (theme IN ('dark', 'light', 'system')),
        notifications_enabled INTEGER NOT NULL DEFAULT 1
          CHECK (notifications_enabled IN (0, 1)),
        updated_at INTEGER NOT NULL
      );
    `);
    const now = Date.now();
    db.prepare(`
      INSERT OR IGNORE INTO profiles (user_id, display_name, updated_at)
      SELECT id, username, ? FROM users
    `).run(now);
    db.exec(`
      INSERT INTO schema_migrations (version, name)
        VALUES (4, 'account-profiles');
    `);
  })();
}

function applyStorageMigration() {
  const applied = db.prepare(
    "SELECT 1 FROM schema_migrations WHERE version = 5"
  ).get();
  if (applied) return;

  db.transaction(() => {
    db.exec(`
      CREATE TABLE storage_items (
        id TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        parent_id TEXT REFERENCES storage_items(id) ON DELETE CASCADE,
        name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 255),
        kind TEXT NOT NULL CHECK (kind IN ('FILE', 'FOLDER')),
        mime_type TEXT,
        size_bytes INTEGER NOT NULL DEFAULT 0 CHECK (size_bytes >= 0),
        object_key TEXT UNIQUE,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        CHECK (
          (kind = 'FOLDER' AND size_bytes = 0 AND object_key IS NULL) OR
          (kind = 'FILE' AND object_key IS NOT NULL)
        )
      );
      CREATE UNIQUE INDEX idx_storage_unique_name
        ON storage_items(user_id, COALESCE(parent_id, ''), name COLLATE NOCASE);
      CREATE INDEX idx_storage_user_parent
        ON storage_items(user_id, parent_id, name);
      CREATE INDEX idx_storage_user_kind
        ON storage_items(user_id, kind);
      INSERT INTO schema_migrations (version, name)
        VALUES (5, 'owner-scoped-storage-metadata');
    `);
  })();
}

function applyAuditMigration() {
  const applied = db.prepare(
    "SELECT 1 FROM schema_migrations WHERE version = 6"
  ).get();
  if (applied) return;

  db.transaction(() => {
    db.exec(`
      CREATE TABLE audit_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        actor_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        actor_public_id TEXT NOT NULL,
        action TEXT NOT NULL,
        target_public_id TEXT,
        details_json TEXT NOT NULL DEFAULT '{}',
        created_at INTEGER NOT NULL
      );
      CREATE INDEX idx_audit_created
        ON audit_logs(created_at DESC, id DESC);
      CREATE INDEX idx_audit_actor
        ON audit_logs(actor_public_id, created_at DESC);
      INSERT INTO schema_migrations (version, name)
        VALUES (6, 'privileged-audit-logs');
    `);
  })();
}

function applyNotificationsMigration() {
  const applied = db.prepare(
    "SELECT 1 FROM schema_migrations WHERE version = 7"
  ).get();
  if (applied) return;

  db.transaction(() => {
    db.exec(`
      CREATE TABLE notifications (
        id TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        type TEXT NOT NULL,
        title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
        message TEXT NOT NULL CHECK (length(message) BETWEEN 1 AND 500),
        created_at INTEGER NOT NULL,
        read_at INTEGER
      );
      CREATE INDEX idx_notifications_user_created
        ON notifications(user_id, created_at DESC);
      CREATE INDEX idx_notifications_user_unread
        ON notifications(user_id, read_at, created_at DESC);
      INSERT INTO schema_migrations (version, name)
        VALUES (7, 'in-app-notifications');
    `);
  })();
}

function applyRuntimeAndPlanMigration() {
  const applied = db.prepare(
    "SELECT 1 FROM schema_migrations WHERE version = 8"
  ).get();
  if (applied) return;

  db.transaction(() => {
    db.exec(`
      CREATE TABLE account_plans (
        name TEXT PRIMARY KEY CHECK (name IN ('FREE','STANDARD','PRO','ADMIN','SUPER_ADMIN')),
        max_devices INTEGER NOT NULL CHECK (max_devices >= 0),
        max_storage_bytes INTEGER NOT NULL CHECK (max_storage_bytes >= 0),
        max_cpu_cores INTEGER NOT NULL CHECK (max_cpu_cores >= 0),
        max_ram_mb INTEGER NOT NULL CHECK (max_ram_mb >= 0),
        allowed_android_versions_json TEXT NOT NULL DEFAULT '[]',
        updated_at INTEGER NOT NULL
      );
      INSERT INTO account_plans (
        name, max_devices, max_storage_bytes, max_cpu_cores, max_ram_mb,
        allowed_android_versions_json, updated_at
      ) VALUES
        ('FREE', 1, 1073741824, 2, 2048, '["13","14"]', CAST(strftime('%s','now') AS INTEGER) * 1000),
        ('STANDARD', 3, 10737418240, 4, 4096, '["13","14"]', CAST(strftime('%s','now') AS INTEGER) * 1000),
        ('PRO', 10, 107374182400, 8, 8192, '["13","14"]', CAST(strftime('%s','now') AS INTEGER) * 1000),
        ('ADMIN', 10, 107374182400, 8, 8192, '["13","14"]', CAST(strftime('%s','now') AS INTEGER) * 1000),
        ('SUPER_ADMIN', 100, 1099511627776, 16, 32768, '["13","14"]', CAST(strftime('%s','now') AS INTEGER) * 1000);

      CREATE TABLE runtime_hosts (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('ONLINE','OFFLINE','INCOMPATIBLE','ERROR')),
        capabilities_json TEXT NOT NULL DEFAULT '{}',
        heartbeat_at INTEGER,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX idx_runtime_hosts_status
        ON runtime_hosts(status, heartbeat_at DESC);

      CREATE TABLE runtime_host_credentials (
        host_id TEXT NOT NULL REFERENCES runtime_hosts(id) ON DELETE CASCADE,
        credential_hash TEXT NOT NULL UNIQUE,
        expires_at INTEGER,
        revoked_at INTEGER,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX idx_runtime_host_credentials_host
        ON runtime_host_credentials(host_id, revoked_at);

      CREATE TABLE devices (
        id TEXT PRIMARY KEY,
        owner_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        runtime_host_id TEXT REFERENCES runtime_hosts(id) ON DELETE SET NULL,
        name TEXT NOT NULL,
        android_version TEXT,
        status TEXT NOT NULL CHECK (status IN ('CREATING','RUNNING','STOPPED','OFFLINE','ERROR','DELETED')),
        cpu_cores INTEGER NOT NULL CHECK (cpu_cores >= 1),
        ram_mb INTEGER NOT NULL CHECK (ram_mb >= 256),
        storage_mb INTEGER NOT NULL CHECK (storage_mb >= 512),
        resolution TEXT,
        density INTEGER,
        last_seen_at INTEGER,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX idx_devices_owner
        ON devices(owner_user_id, status, created_at DESC);
      CREATE INDEX idx_devices_host
        ON devices(runtime_host_id, status);

      CREATE TABLE device_assignments (
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
        assigned_at INTEGER NOT NULL,
        PRIMARY KEY (user_id, device_id)
      );

      CREATE TABLE applications (
        id TEXT PRIMARY KEY,
        device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
        package_name TEXT NOT NULL,
        version_name TEXT,
        install_status TEXT NOT NULL CHECK (
          install_status IN ('NOT_INSTALLED','INSTALLING','INSTALLED','UNINSTALLING','ERROR')
        ),
        install_log TEXT,
        updated_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        UNIQUE(device_id, package_name)
      );
      CREATE INDEX idx_applications_device
        ON applications(device_id, package_name);

      CREATE TABLE activity_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        actor_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        action TEXT NOT NULL,
        target_type TEXT,
        target_id TEXT,
        details_json TEXT NOT NULL DEFAULT '{}',
        created_at INTEGER NOT NULL
      );
      CREATE INDEX idx_activity_logs_created
        ON activity_logs(created_at DESC, id DESC);
      CREATE INDEX idx_activity_logs_actor
        ON activity_logs(actor_user_id, created_at DESC);

      CREATE TABLE system_settings (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
      INSERT INTO schema_migrations (version, name)
        VALUES (8, 'plans-runtime-device-schema');
    `);
  })();
}

applyIdentityMigration();
applyLoginHistoryMigration();
applyEmailTokenMigration();
applyProfileMigration();
applyStorageMigration();
applyAuditMigration();
applyNotificationsMigration();
applyRuntimeAndPlanMigration();

module.exports = db;
