"use strict";
require("dotenv").config();
const express = require("express");
const helmet = require("helmet");
const cookieParser = require("cookie-parser");
const rateLimit = require("express-rate-limit");
const bcrypt = require("bcryptjs");
const fs = require("node:fs");
const path = require("path");
const auth = require("./src/auth");
const db = require("./src/db");
const admin = require("./src/admin");
const notifications = require("./src/notifications");
const storage = require("./src/storage");
const plans = require("./src/plans");

const app = express();
const production = process.env.NODE_ENV === "production";
const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
const configuredAllowedOrigins = (process.env.APP_ALLOWED_ORIGINS || "")
  .split(",")
  .map(value => value.trim())
  .filter(Boolean)
  .map(value => {
    const url = new URL(value);
    if (
      !["http:", "https:"].includes(url.protocol) ||
      (production && url.protocol !== "https:")
    ) {
      throw new Error("APP_ALLOWED_ORIGINS must contain HTTPS origins in production.");
    }
    return url.origin;
  });
app.disable("x-powered-by");
app.set("trust proxy", production ? 1 : false);
app.use(helmet({
  contentSecurityPolicy: { directives: { styleSrc: ["'self'"] } }
}));
app.use(express.json({ limit: "20kb" }));
app.use(cookieParser());
app.use("/api", (_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});
app.use((req, res, next) => {
  const origin = req.get("origin");
  if (!origin) return next();

  let requestOrigin;
  try {
    requestOrigin = new URL(origin).origin;
  } catch {
    return res.status(403).json({ error: "Request origin is not allowed." });
  }
  const allowedOrigins = new Set([
    `${req.protocol}://${req.get("host")}`,
    ...configuredAllowedOrigins
  ]);
  if (!allowedOrigins.has(requestOrigin)) {
    return res.status(403).json({ error: "Request origin is not allowed." });
  }
  res.set("Vary", "Origin");
  res.set("Access-Control-Allow-Origin", requestOrigin);
  res.set("Access-Control-Allow-Credentials", "true");
  res.set("Access-Control-Allow-Methods", "GET,POST,PATCH,DELETE,OPTIONS");
  res.set(
    "Access-Control-Allow-Headers",
    "Content-Type,Authorization,X-File-Type"
  );
  if (req.method === "OPTIONS") return res.status(204).end();
  next();
});

app.use("/api/auth", rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: process.env.NODE_ENV === "test" ? 100 : 12,
  skip: req => req.method === "GET",
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: "Quá nhiều yêu cầu. Vui lòng thử lại sau." }
}));
app.use("/api/auth", auth.router);
app.use("/api/account", rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: process.env.NODE_ENV === "test" ? 100 : 12,
  skip: req => req.method === "GET",
  standardHeaders: "draft-7",
  legacyHeaders: false
}));
app.use("/api/storage", rateLimit({
  windowMs: 60 * 1000,
  limit: process.env.NODE_ENV === "test" ? 100 : 60,
  standardHeaders: "draft-7",
  legacyHeaders: false
}));
app.use("/api/admin", rateLimit({
  windowMs: 60 * 1000,
  limit: process.env.NODE_ENV === "test" ? 100 : 60,
  standardHeaders: "draft-7",
  legacyHeaders: false
}));
app.use("/api/notifications", rateLimit({
  windowMs: 60 * 1000,
  limit: process.env.NODE_ENV === "test" ? 100 : 60,
  standardHeaders: "draft-7",
  legacyHeaders: false
}));

function handleStorageError(error, res, next) {
  const statuses = {
    INVALID_NAME: 400,
    INVALID_FOLDER: 400,
    INVALID_SEARCH: 400,
    INVALID_PAGINATION: 400,
    INVALID_BODY: 400,
    INVALID_UPDATE: 400,
    NOT_COPYABLE: 400,
    NAME_CONFLICT: 409,
    QUOTA_EXCEEDED: 413,
    COPY_TOO_LARGE: 413,
    PREVIEW_TOO_LARGE: 413,
    PREVIEW_UNAVAILABLE: 415,
    FOLDER_NOT_EMPTY: 409,
    NOT_FOUND: 404,
    OBJECT_MISSING: 410,
    INVALID_OBJECT_KEY: 500
  };
  const status = statuses[error.code];
  if (!status) return next(error);
  return res.status(status).json({ error: error.message });
}

function parseStorageInteger(value, fallback) {
  if (value === undefined) return fallback;
  if (typeof value !== "string" || !/^\d+$/.test(value)) return Number.NaN;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : Number.NaN;
}

function handleAdminError(error, res, next) {
  const statuses = {
    INVALID_SEARCH: 400,
    INVALID_LIMIT: 400,
    INVALID_UPDATE: 400,
    SELF_ROLE_CHANGE: 400,
    SELF_SUSPEND: 400,
    FORBIDDEN: 403,
    NOT_FOUND: 404,
    LAST_SUPER_ADMIN: 409
  };
  const status = statuses[error.code];
  if (!status) return next(error);
  return res.status(status).json({ error: error.message });
}

app.get("/api/health", (_req, res) => {
  db.prepare("SELECT 1").get();
  res.json({ ok: true, app: "LUZ CLOUD PHONE", database: "READY" });
});
app.get("/api/plans", auth.requireAuth, (_req, res) => {
  res.json({ plans: plans.list() });
});
app.get("/api/system/status", auth.requireAuth, (req, res) => {
  const runtimeHosts = db.prepare(
    "SELECT COUNT(*) AS count FROM runtime_hosts"
  ).get().count;
  const devices = db.prepare(
    "SELECT COUNT(*) AS count FROM devices WHERE status != 'DELETED'"
  ).get().count;
  res.json({
    database: "READY",
    storage: "READY",
    runtimeHosts: {
      count: runtimeHosts,
      state: runtimeHosts === 0 ? "NOT_CONFIGURED" : "REPORTED"
    },
    devices: {
      count: devices,
      state: devices === 0 ? "UNAVAILABLE" : "REPORTED"
    },
    operatorVisible: ["ADMIN", "SUPER_ADMIN"].includes(req.user.role)
  });
});
app.get("/api/notifications", auth.requireAuth, (req, res) => {
  res.json(notifications.list(req.user.id));
});
app.patch(
  "/api/notifications/:id/read",
  auth.requireAuth,
  (req, res) => {
    if (!notifications.markRead(req.user.id, req.params.id)) {
      return res.status(404).json({ error: "Notification not found." });
    }
    res.json({ ok: true });
  }
);
app.post("/api/notifications/read-all", auth.requireAuth, (req, res) => {
  res.json({ ok: true, markedRead: notifications.markAllRead(req.user.id) });
});
app.get("/api/storage", auth.requireAuth, (req, res, next) => {
  try {
    const { items, usedBytes, totalItems, limit, offset } = storage.list(req.user.id, {
      parentId: req.query.parentId,
      search: req.query.search,
      limit: parseStorageInteger(req.query.limit, 100),
      offset: parseStorageInteger(req.query.offset, 0)
    });
    res.json({
      items,
      usedBytes,
      quotaBytes: req.user.storage_quota_bytes,
      totalItems,
      limit,
      offset
    });
  } catch (error) {
    handleStorageError(error, res, next);
  }
});
app.post("/api/storage/folders", auth.requireAuth, (req, res, next) => {
  try {
    const item = storage.createFolder(
      req.user.id,
      req.body && req.body.name,
      req.body && req.body.parentId
    );
    res.status(201).json({ item });
  } catch (error) {
    handleStorageError(error, res, next);
  }
});
app.post(
  "/api/storage/files",
  auth.requireAuth,
  express.raw({ type: "application/octet-stream", limit: MAX_UPLOAD_BYTES }),
  (req, res, next) => {
    if (!Buffer.isBuffer(req.body)) {
      return res.status(415).json({
        error: "Upload content type must be application/octet-stream."
      });
    }
    const requestedMimeType = req.get("x-file-type") || "application/octet-stream";
    const mimeType = /^[\w.+-]+\/[\w.+-]+$/.test(requestedMimeType)
      ? requestedMimeType
      : "application/octet-stream";
    try {
      const item = storage.upload(req.user.id, {
        name: req.query.name,
        parentId: req.query.parentId,
        body: req.body,
        mimeType,
        quotaBytes: req.user.storage_quota_bytes
      });
      res.status(201).json({ item });
    } catch (error) {
      handleStorageError(error, res, next);
    }
  }
);
app.patch("/api/storage/items/:id", auth.requireAuth, (req, res, next) => {
  try {
    const item = storage.updateItem(
      req.user.id,
      req.params.id,
      req.body || {}
    );
    res.json({ item });
  } catch (error) {
    handleStorageError(error, res, next);
  }
});
app.post("/api/storage/items/:id/copy", auth.requireAuth, (req, res, next) => {
  try {
    const item = storage.copyItem(req.user.id, req.params.id, {
      name: req.body && req.body.name,
      parentId: req.body && req.body.parentId,
      quotaBytes: req.user.storage_quota_bytes
    });
    res.status(201).json({ item });
  } catch (error) {
    handleStorageError(error, res, next);
  }
});
app.get("/api/storage/items/:id/preview", auth.requireAuth, (req, res, next) => {
  try {
    const { mimeType, filePath } = storage.preview(req.user.id, req.params.id);
    res.set({
      "Content-Type": mimeType,
      "Content-Disposition": "inline",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "X-Content-Type-Options": "nosniff"
    });
    fs.createReadStream(filePath).on("error", next).pipe(res);
  } catch (error) {
    handleStorageError(error, res, next);
  }
});
app.get("/api/storage/items/:id/download", auth.requireAuth, (req, res, next) => {
  try {
    const { item, filePath } = storage.download(req.user.id, req.params.id);
    res.set("X-Content-Type-Options", "nosniff");
    res.download(filePath, item.name, error => {
      if (error) next(error);
    });
  } catch (error) {
    handleStorageError(error, res, next);
  }
});
app.delete("/api/storage/items/:id", auth.requireAuth, (req, res, next) => {
  try {
    storage.remove(req.user.id, req.params.id);
    res.status(204).end();
  } catch (error) {
    handleStorageError(error, res, next);
  }
});
app.get("/api/admin/users", auth.requireAuth, admin.adminOnly, (req, res, next) => {
  try {
    res.json({ users: admin.listUsers(req.query.search) });
  } catch (error) {
    handleAdminError(error, res, next);
  }
});
app.patch(
  "/api/admin/users/:publicId",
  auth.requireAuth,
  admin.adminOnly,
  (req, res, next) => {
    try {
      const user = admin.updateUser(
        req.user,
        req.params.publicId,
        req.body
      );
      res.json({ user });
    } catch (error) {
      handleAdminError(error, res, next);
    }
  }
);
app.get("/api/admin/audit", auth.requireAuth, admin.adminOnly, (req, res, next) => {
  const requestedLimit = req.query.limit === undefined
    ? 100
    : Number(req.query.limit);
  try {
    res.json({ events: admin.listAudit(requestedLimit) });
  } catch (error) {
    handleAdminError(error, res, next);
  }
});
app.get("/api/devices", auth.requireAuth, (req, res) => {
  res.json({
    devices: db.prepare(`
      SELECT id, name, android_version AS androidVersion, status,
        cpu_cores AS cpuCores, ram_mb AS ramMb, storage_mb AS storageMb,
        resolution, density, last_seen_at AS lastSeenAt,
        created_at AS createdAt, updated_at AS updatedAt
      FROM devices
      WHERE owner_user_id = ? AND status != 'DELETED'
      ORDER BY created_at DESC
    `).all(req.user.id),
    state: "UNAVAILABLE",
    reason: "No verified Runtime Host is configured."
  });
});
app.get("/api/devices/:id", auth.requireAuth, (req, res) => {
  const device = db.prepare(`
    SELECT id, name, android_version AS androidVersion, status,
      cpu_cores AS cpuCores, ram_mb AS ramMb, storage_mb AS storageMb,
      resolution, density, last_seen_at AS lastSeenAt,
      created_at AS createdAt, updated_at AS updatedAt
    FROM devices
    WHERE id = ? AND owner_user_id = ? AND status != 'DELETED'
  `).get(req.params.id, req.user.id);
  if (!device) return res.status(404).json({ error: "Device not found." });
  res.json({ device });
});
app.post("/api/devices", auth.requireAuth, (_req, res) => {
  res.status(501).json({
    error: "Device provisioning is unavailable: no verified Runtime Host is configured."
  });
});
for (const action of ["start", "stop", "restart"]) {
  app.post(`/api/devices/:id/${action}`, auth.requireAuth, (_req, res) => {
    res.status(501).json({
      error: `Device ${action} is unavailable: no verified Runtime Host is configured.`
    });
  });
}
app.delete("/api/devices/:id", auth.requireAuth, (_req, res) => {
  res.status(501).json({
    error: "Device deletion is unavailable: no verified Runtime Host is configured."
  });
});
app.post("/api/runtime/register", auth.requireAuth, admin.adminOnly, (_req, res) => {
  res.status(501).json({
    error: "Runtime Host registration is not implemented."
  });
});
app.get("/api/runtime/hosts", auth.requireAuth, admin.adminOnly, (_req, res) => {
  res.json({
    hosts: db.prepare(`
      SELECT id, name, status, capabilities_json AS capabilitiesJson,
        heartbeat_at AS heartbeatAt, created_at AS createdAt,
        updated_at AS updatedAt
      FROM runtime_hosts
      ORDER BY created_at DESC
    `).all()
  });
});
app.get("/api/runtime/hosts/:id", auth.requireAuth, admin.adminOnly, (req, res) => {
  const host = db.prepare(`
    SELECT id, name, status, capabilities_json AS capabilitiesJson,
      heartbeat_at AS heartbeatAt, created_at AS createdAt,
      updated_at AS updatedAt
    FROM runtime_hosts
    WHERE id = ?
  `).get(req.params.id);
  if (!host) return res.status(404).json({ error: "Runtime Host not found." });
  res.json({ host });
});
app.get("/api/dashboard", auth.requireAuth, (req, res) => {
  const recentActivity = db.prepare(`
    SELECT success, user_agent, created_at
    FROM login_history
    WHERE user_id = ?
    ORDER BY created_at DESC
    LIMIT 5
  `).all(req.user.id).map(entry => ({
    type: entry.success === 1 ? "LOGIN_SUCCEEDED" : "LOGIN_FAILED",
    userAgent: entry.user_agent,
    createdAt: entry.created_at
  }));
  const storageUsage = storage.list(req.user.id, {}).usedBytes;

  res.json({
    account: {
      id: req.user.public_id,
      username: req.user.username,
      displayName: req.user.display_name,
      plan: req.user.plan,
      role: req.user.role,
      deviceQuota: req.user.device_quota,
      storageQuotaBytes: req.user.storage_quota_bytes
    },
    cloudPhones: {
      state: "UNAVAILABLE",
      total: null,
      running: null,
      stopped: null,
      offline: null,
      reason: "No device service or verified Runtime Host is configured."
    },
    runtimeHost: {
      state: "NOT_CONFIGURED",
      reason: "No Runtime Host is registered."
    },
    storage: {
      state: "READY",
      usedBytes: storageUsage,
      quotaBytes: req.user.storage_quota_bytes,
      reason: "Persistent local storage is available."
    },
    recentActivity
  });
});
app.get("/api/account", auth.requireAuth, (req, res) => {
  res.json({ user: {
    id: req.user.public_id,
    username: req.user.username,
    displayName: req.user.display_name,
    email: req.user.email,
    emailVerified: Boolean(req.user.email_verified_at),
    emailVerifiedAt: req.user.email_verified_at,
    createdAt: req.user.created_at,
    status: req.user.status,
    role: req.user.role,
    plan: req.user.plan,
    storageQuotaBytes: req.user.storage_quota_bytes,
    deviceQuota: req.user.device_quota,
    avatarKey: req.user.avatar_key,
    language: req.user.language,
    theme: req.user.theme,
    notificationsEnabled: Boolean(req.user.notifications_enabled)
  }});
});

app.patch("/api/account/profile", auth.requireAuth, (req, res) => {
  const body = req.body || {};
  const displayName = Object.hasOwn(body, "displayName")
    ? String(body.displayName).trim()
    : null;
  const language = Object.hasOwn(body, "language") ? body.language : null;
  const theme = Object.hasOwn(body, "theme") ? body.theme : null;
  const notificationsEnabled = Object.hasOwn(body, "notificationsEnabled")
    ? body.notificationsEnabled
    : null;

  if (displayName !== null && (displayName.length < 1 || displayName.length > 80)) {
    return res.status(400).json({ error: "Display name must be 1-80 characters." });
  }
  if (language !== null && !["en", "vi"].includes(language)) {
    return res.status(400).json({ error: "Language must be en or vi." });
  }
  if (theme !== null && !["dark", "light", "system"].includes(theme)) {
    return res.status(400).json({ error: "Theme must be dark, light, or system." });
  }
  if (notificationsEnabled !== null && typeof notificationsEnabled !== "boolean") {
    return res.status(400).json({ error: "notificationsEnabled must be boolean." });
  }
  if (
    displayName === null &&
    language === null &&
    theme === null &&
    notificationsEnabled === null
  ) {
    return res.status(400).json({ error: "No profile preferences were provided." });
  }

  db.prepare(`
    UPDATE profiles
    SET display_name = COALESCE(?, display_name),
        language = COALESCE(?, language),
        theme = COALESCE(?, theme),
        notifications_enabled = COALESCE(?, notifications_enabled),
        updated_at = ?
    WHERE user_id = ?
  `).run(
    displayName,
    language,
    theme,
    notificationsEnabled === null ? null : Number(notificationsEnabled),
    Date.now(),
    req.user.id
  );
  res.json({ ok: true });
});

app.post("/api/account/password", auth.requireAuth, (req, res) => {
  const currentPassword = String((req.body && req.body.currentPassword) || "");
  const password = String((req.body && req.body.password) || "");
  const confirmation = String(
    (req.body && req.body.passwordConfirmation) || ""
  );
  const user = db.prepare(
    "SELECT password_hash FROM users WHERE id = ?"
  ).get(req.user.id);
  if (!user || !bcrypt.compareSync(currentPassword, user.password_hash)) {
    return res.status(401).json({ error: "Current password is incorrect." });
  }
  if (password.length < 8 || Buffer.byteLength(password, "utf8") > 72) {
    return res.status(400).json({
      error: "Password must be at least 8 characters and at most 72 bytes."
    });
  }
  if (password !== confirmation) {
    return res.status(400).json({ error: "Password confirmation does not match." });
  }

  const passwordHash = bcrypt.hashSync(password, 12);
  db.transaction(() => {
    db.prepare("UPDATE users SET password_hash = ? WHERE id = ?")
      .run(passwordHash, req.user.id);
    db.prepare("DELETE FROM sessions WHERE user_id = ? AND id != ?")
      .run(req.user.id, req.user.session_id);
  })();
  res.json({ ok: true, otherSessionsRevoked: true });
});

app.delete("/api/account", auth.requireAuth, (req, res) => {
  const password = String((req.body && req.body.password) || "");
  const confirmation = String((req.body && req.body.confirmation) || "");
  const user = db.prepare(
    "SELECT password_hash FROM users WHERE id = ?"
  ).get(req.user.id);
  if (!user || !bcrypt.compareSync(password, user.password_hash)) {
    return res.status(401).json({ error: "Current password is incorrect." });
  }
  if (confirmation !== req.user.public_id) {
    return res.status(400).json({
      error: "Enter the account ID exactly to confirm deletion."
    });
  }
  if (req.user.role === "SUPER_ADMIN" && req.user.status === "ACTIVE") {
    const activeSuperAdmins = db.prepare(`
      SELECT COUNT(*) AS count FROM users
      WHERE role = 'SUPER_ADMIN' AND status = 'ACTIVE'
    `).get().count;
    if (activeSuperAdmins <= 1) {
      return res.status(409).json({
        error: "The last active super administrator cannot delete their account."
      });
    }
  }
  const storageDeletion = storage.prepareUserDeletion(req.user.id);
  try {
    db.transaction(() => {
      db.prepare(`
        INSERT INTO audit_logs (
          actor_user_id, actor_public_id, action, target_public_id,
          details_json, created_at
        ) VALUES (?, ?, 'ACCOUNT_SELF_DELETED', ?, '{}', ?)
      `).run(
        req.user.id,
        req.user.public_id,
        req.user.public_id,
        Date.now()
      );
      db.prepare("DELETE FROM users WHERE id = ?").run(req.user.id);
    })();
  } catch (error) {
    storageDeletion.rollback();
    throw error;
  }
  res.clearCookie("luz_session", {
    httpOnly: true,
    secure: production || process.env.COOKIE_SAME_SITE?.toLowerCase() === "none",
    sameSite: ["strict", "lax", "none"].includes(
      process.env.COOKIE_SAME_SITE?.toLowerCase()
    )
      ? process.env.COOKIE_SAME_SITE.toLowerCase()
      : "strict",
    path: "/"
  });
  try {
    storageDeletion.commit();
  } catch (error) {
    console.error(error);
    return res.status(500).json({
      error: "Account was deleted, but stored-file cleanup failed."
    });
  }
  res.status(204).end();
});

app.use("/api", (_req, res) =>
  res.status(404).json({ error: "API endpoint not found." })
);
app.get("/config.js", (_req, res) =>
  res.sendFile(path.join(__dirname, "config.js"))
);
app.use("/public", express.static(path.join(__dirname, "public")));
app.get("*", (_req, res) =>
  res.sendFile(path.join(__dirname, "index.html"))
);
app.use((err, _req, res, _next) => {
  if (err.type === "entity.parse.failed") {
    return res.status(400).json({ error: "Invalid JSON request body." });
  }
  if (err.type === "entity.too.large") {
    return res.status(413).json({ error: "Request body is too large." });
  }
  console.error(err);
  res.status(500).json({ error: "Lỗi máy chủ." });
});

const port = Number(process.env.PORT || 3000);
app.listen(port, () =>
  console.log("LUZ CLOUD PHONE listening on :" + port)
);
