"use strict";

const db = require("./db");
const notifications = require("./notifications");
const planCatalog = require("./plans");

const roles = new Set(["USER", "ADMIN", "SUPER_ADMIN"]);
const statuses = new Set(["ACTIVE", "SUSPENDED"]);
const userFields = `
  public_id AS id, username, email, status, role, plan,
  storage_quota_bytes AS storageQuotaBytes,
  device_quota AS deviceQuota, email_verified_at AS emailVerifiedAt,
  created_at AS createdAt
`;

function adminOnly(req, res, next) {
  if (!["ADMIN", "SUPER_ADMIN"].includes(req.user.role)) {
    return res.status(403).json({ error: "Administrator access is required." });
  }
  next();
}

function adminError(code, message) {
  return Object.assign(new Error(message), { code });
}

function listUsers(search) {
  if (search !== undefined && typeof search !== "string") {
    throw adminError("INVALID_SEARCH", "Search query is invalid.");
  }
  const term = (search || "").trim();
  if (term.length > 100) {
    throw adminError("INVALID_SEARCH", "Search query must be at most 100 characters.");
  }
  const users = db.prepare(`
    SELECT ${userFields}
    FROM users
    WHERE ? = '' OR public_id LIKE ? ESCAPE '\\'
      OR username LIKE ? ESCAPE '\\' OR email LIKE ? ESCAPE '\\'
    ORDER BY id DESC
    LIMIT 100
  `).all(
    term,
    `%${term.replace(/[\\%_]/g, "\\$&")}%`,
    `%${term.replace(/[\\%_]/g, "\\$&")}%`,
    `%${term.replace(/[\\%_]/g, "\\$&")}%`
  );
  return users;
}

function updateUser(actor, publicId, body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw adminError("INVALID_UPDATE", "Update body must be an object.");
  }
  const allowedFields = new Set([
    "role", "plan", "status", "storageQuotaBytes", "deviceQuota"
  ]);
  const unknown = Object.keys(body).filter(key => !allowedFields.has(key));
  if (unknown.length) {
    throw adminError("INVALID_UPDATE", "Update contains unsupported fields.");
  }
  const changes = {};
  if (Object.hasOwn(body, "role")) {
    if (actor.role !== "SUPER_ADMIN") {
      throw adminError("FORBIDDEN", "Only a super administrator can change roles.");
    }
    if (!roles.has(body.role)) {
      throw adminError("INVALID_UPDATE", "Role is invalid.");
    }
    changes.role = body.role;
  }
  if (Object.hasOwn(body, "plan")) {
    const plan = planCatalog.get(body.plan);
    if (!plan) {
      throw adminError("INVALID_UPDATE", "Plan is invalid.");
    }
    changes.plan = body.plan;
    if (!Object.hasOwn(body, "storageQuotaBytes")) {
      changes.storage_quota_bytes = plan.maxStorageBytes;
    }
    if (!Object.hasOwn(body, "deviceQuota")) {
      changes.device_quota = plan.maxDevices;
    }
  }
  if (Object.hasOwn(body, "status")) {
    if (!statuses.has(body.status)) {
      throw adminError("INVALID_UPDATE", "Account status is invalid.");
    }
    changes.status = body.status;
  }
  for (const [field, column] of [
    ["storageQuotaBytes", "storage_quota_bytes"],
    ["deviceQuota", "device_quota"]
  ]) {
    if (Object.hasOwn(body, field)) {
      if (!Number.isSafeInteger(body[field]) || body[field] < 0) {
        throw adminError("INVALID_UPDATE", `${field} must be a non-negative safe integer.`);
      }
      changes[column] = body[field];
    }
  }
  if (!Object.keys(changes).length) {
    throw adminError("INVALID_UPDATE", "No supported account changes were provided.");
  }

  return db.transaction(() => {
    const target = db.prepare(
      "SELECT id, public_id, role, status FROM users WHERE public_id = ?"
    ).get(publicId);
    if (!target) throw adminError("NOT_FOUND", "Account not found.");
    if (target.role === "SUPER_ADMIN" && actor.role !== "SUPER_ADMIN") {
      throw adminError("FORBIDDEN", "Only a super administrator can modify a super administrator.");
    }
    if (
      target.id === actor.id &&
      Object.hasOwn(changes, "role")
    ) {
      throw adminError("SELF_ROLE_CHANGE", "Administrators cannot change their own role.");
    }
    if (target.id === actor.id && changes.status === "SUSPENDED") {
      throw adminError("SELF_SUSPEND", "Administrators cannot suspend their own account.");
    }

    if (
      target.role === "SUPER_ADMIN" &&
      target.status === "ACTIVE" &&
      ((changes.role && changes.role !== "SUPER_ADMIN") ||
        changes.status === "SUSPENDED")
    ) {
      const activeSuperAdmins = db.prepare(`
        SELECT COUNT(*) AS count
        FROM users WHERE role = 'SUPER_ADMIN' AND status = 'ACTIVE'
      `).get().count;
      if (activeSuperAdmins <= 1) {
        throw adminError("LAST_SUPER_ADMIN", "The last active super administrator cannot be disabled.");
      }
    }

    const assignments = {
      role: "role",
      plan: "plan",
      status: "status",
      storage_quota_bytes: "storage_quota_bytes",
      device_quota: "device_quota"
    };
    const columns = Object.keys(changes);
    db.prepare(`
      UPDATE users
      SET ${columns.map(column => `${assignments[column]} = @${column}`).join(", ")}
      WHERE id = @id
    `).run({ ...changes, id: target.id });
    db.prepare(`
      INSERT INTO audit_logs (
        actor_user_id, actor_public_id, action, target_public_id,
        details_json, created_at
      ) VALUES (?, ?, 'ACCOUNT_UPDATED', ?, ?, ?)
    `).run(
      actor.id,
      actor.public_id,
      target.public_id,
      JSON.stringify(changes),
      Date.now()
    );
    notifications.create(
      target.id,
      "ACCOUNT_UPDATED",
      "Account updated",
      "An administrator updated your account settings."
    );
    return db.prepare(`SELECT ${userFields} FROM users WHERE id = ?`)
      .get(target.id);
  })();
}

function listAudit(limit = 100) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw adminError("INVALID_LIMIT", "Audit limit must be between 1 and 100.");
  }
  return db.prepare(`
    SELECT id, actor_public_id AS actorId, action,
      target_public_id AS targetId, details_json AS detailsJson,
      created_at AS createdAt
    FROM audit_logs
    ORDER BY id DESC
    LIMIT ?
  `).all(limit).map(entry => ({
    id: entry.id,
    actorId: entry.actorId,
    action: entry.action,
    targetId: entry.targetId,
    details: JSON.parse(entry.detailsJson),
    createdAt: entry.createdAt
  }));
}

module.exports = { adminOnly, listAudit, listUsers, updateUser };
