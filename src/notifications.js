"use strict";

const crypto = require("node:crypto");
const db = require("./db");

function create(userId, type, title, message) {
  if (
    !/^[A-Z][A-Z0-9_]{0,63}$/.test(type) ||
    typeof title !== "string" ||
    title.length < 1 ||
    title.length > 120 ||
    typeof message !== "string" ||
    message.length < 1 ||
    message.length > 500
  ) {
    throw new Error("Notification content is invalid.");
  }
  const profile = db.prepare(
    "SELECT notifications_enabled FROM profiles WHERE user_id = ?"
  ).get(userId);
  if (!profile) throw new Error("Notification account profile is missing.");
  if (!profile.notifications_enabled) return null;

  const id = crypto.randomUUID();
  db.prepare(`
    INSERT INTO notifications (id, user_id, type, title, message, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(id, userId, type, title, message, Date.now());
  db.prepare(`
    DELETE FROM notifications
    WHERE user_id = ? AND id NOT IN (
      SELECT id FROM notifications
      WHERE user_id = ?
      ORDER BY created_at DESC, id DESC
      LIMIT 100
    )
  `).run(userId, userId);
  return id;
}

function list(userId) {
  const notifications = db.prepare(`
    SELECT id, type, title, message, created_at AS createdAt,
      read_at AS readAt
    FROM notifications
    WHERE user_id = ?
    ORDER BY created_at DESC, id DESC
    LIMIT 50
  `).all(userId);
  const unreadCount = db.prepare(`
    SELECT COUNT(*) AS count FROM notifications
    WHERE user_id = ? AND read_at IS NULL
  `).get(userId).count;
  return { notifications, unreadCount };
}

function markRead(userId, notificationId) {
  const result = db.prepare(`
    UPDATE notifications
    SET read_at = COALESCE(read_at, ?)
    WHERE id = ? AND user_id = ?
  `).run(Date.now(), notificationId, userId);
  return result.changes === 1;
}

function markAllRead(userId) {
  return db.prepare(`
    UPDATE notifications SET read_at = ?
    WHERE user_id = ? AND read_at IS NULL
  `).run(Date.now(), userId).changes;
}

module.exports = { create, list, markAllRead, markRead };
