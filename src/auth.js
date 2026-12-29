"use strict";
const express = require("express");
const bcrypt = require("bcryptjs");
const crypto = require("crypto");
const db = require("./db");
const emailService = require("./email");
const notifications = require("./notifications");

const router = express.Router();

const COOKIE = "luz_session";
const SESSION_MS = 7 * 24 * 60 * 60 * 1000;
const VERIFY_TOKEN_MS = 24 * 60 * 60 * 1000;
const RESET_TOKEN_MS = 60 * 60 * 1000;
const DUMMY_PASSWORD_HASH = bcrypt.hashSync(
  crypto.randomBytes(32).toString("hex"),
  12
);
const cookieSameSite = ["strict", "lax", "none"].includes(
  (process.env.COOKIE_SAME_SITE || "").toLowerCase()
)
  ? process.env.COOKIE_SAME_SITE.toLowerCase()
  : "strict";
const cookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production" || cookieSameSite === "none",
  sameSite: cookieSameSite,
  path: "/"
};
const hashToken = token =>
  crypto.createHash("sha256").update(token).digest("hex");
const asyncRoute = handler => (req, res, next) =>
  Promise.resolve().then(() => handler(req, res)).catch(next);

function createEmailActionToken(userId, purpose, lifetime) {
  const token = crypto.randomBytes(32).toString("base64url");
  const now = Date.now();
  db.transaction(() => {
    db.prepare(`
      DELETE FROM email_action_tokens
      WHERE user_id = ? AND purpose = ? AND used_at IS NULL
    `).run(userId, purpose);
    db.prepare(`
      INSERT INTO email_action_tokens (
        user_id, purpose, token_hash, expires_at, created_at
      ) VALUES (?, ?, ?, ?, ?)
    `).run(userId, purpose, hashToken(token), now + lifetime, now);
  })();
  return token;
}

function createSession(userId) {
  const token = crypto.randomBytes(32).toString("base64url");
  const now = Date.now();
  db.prepare(
    "INSERT INTO sessions (user_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?)"
  ).run(userId, hashToken(token), now + SESSION_MS, now);
  return token;
}

function setSessionCookie(token, res) {
  res.cookie(COOKIE, token, { ...cookieOptions, maxAge: SESSION_MS });
}

function clearSession(req, res) {
  const token = req.cookies && req.cookies[COOKIE];
  if (token) {
    db.prepare("DELETE FROM sessions WHERE token_hash = ?")
      .run(hashToken(token));
    res.clearCookie(COOKIE, cookieOptions);
  }
}

function requireAuth(req, res, next) {
  const token = req.cookies && req.cookies[COOKIE];
  if (!token) return res.status(401).json({ error: "Bạn cần đăng nhập." });

  const hashed = hashToken(token);
  const session = db.prepare(`
    SELECT users.id, users.internal_uuid, users.public_id, users.username,
      users.email, users.created_at, users.status, users.role, users.plan,
      users.storage_quota_bytes, users.device_quota, users.email_verified_at,
      profiles.display_name, profiles.avatar_key, profiles.language,
      profiles.theme, profiles.notifications_enabled,
      sessions.id AS session_id, sessions.created_at AS session_created_at,
      sessions.expires_at
    FROM sessions
    JOIN users ON users.id = sessions.user_id
    JOIN profiles ON profiles.user_id = users.id
    WHERE sessions.token_hash = ?
  `).get(hashed);

  if (!session || session.expires_at <= Date.now()) {
    db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(hashed);
    res.clearCookie(COOKIE, cookieOptions);
    return res.status(401).json({ error: "Phiên đăng nhập đã hết hạn." });
  }
  if (session.status !== "ACTIVE") {
    db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(hashed);
    res.clearCookie(COOKIE, cookieOptions);
    return res.status(403).json({ error: "Tài khoản hiện không hoạt động." });
  }
  req.user = session;
  next();
}

router.post("/register", asyncRoute(async (req, res) => {
  const requestId = crypto.randomUUID();
  const startedAt = Date.now();
  const logStage = (stage, outcome) => {
    console.info(JSON.stringify({
      event: "registration_stage",
      requestId,
      stage,
      outcome,
      durationMs: Date.now() - startedAt
    }));
  };
  const email = String((req.body && req.body.email) || "")
    .trim().toLowerCase();
  const username = String((req.body && req.body.username) || "")
    .trim().toLowerCase();
  const password = String((req.body && req.body.password) || "");
  const passwordConfirmation = String(
    (req.body && req.body.passwordConfirmation) || ""
  );
  const termsAccepted = req.body && req.body.termsAccepted === true;

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    return res.status(400).json({ error: "Email không hợp lệ." });
  }
  if (!/^[a-z0-9][a-z0-9_]{2,29}$/.test(username)) {
    return res.status(400).json({
      error: "Tên người dùng cần 3-30 ký tự: chữ thường, số hoặc dấu gạch dưới."
    });
  }
  if (password.length < 8 || Buffer.byteLength(password, "utf8") > 72) {
    return res.status(400).json({
      error: "Mật khẩu cần ít nhất 8 ký tự, tối đa 72 byte."
    });
  }
  if (password !== passwordConfirmation) {
    return res.status(400).json({ error: "Mật khẩu xác nhận không khớp." });
  }
  if (!termsAccepted) {
    return res.status(400).json({ error: "Bạn cần đồng ý với điều khoản." });
  }

  let account;
  try {
    const hashingStartedAt = Date.now();
    const passwordHash = bcrypt.hashSync(password, 12);
    console.info(JSON.stringify({
      event: "registration_stage",
      requestId,
      stage: "password_hash",
      outcome: "complete",
      durationMs: Date.now() - hashingStartedAt
    }));
    const createAccount = db.transaction(() => {
      const result = db.prepare(`
        INSERT INTO users (
          email, password_hash, username, internal_uuid,
          terms_accepted_at, terms_version
        ) VALUES (?, ?, ?, ?, ?, ?)
      `).run(
        email,
        passwordHash,
        username,
        crypto.randomUUID(),
        new Date().toISOString(),
        "1"
      );
      const id = Number(result.lastInsertRowid);
      const publicId = `LUZ-${String(id).padStart(6, "0")}`;
      db.prepare("UPDATE users SET public_id = ? WHERE id = ?")
        .run(publicId, id);
      db.prepare(`
        INSERT INTO profiles (user_id, display_name, updated_at)
        VALUES (?, ?, ?)
      `).run(id, username, Date.now());
      const token = createSession(id);
      return { id, publicId, token };
    });
    account = createAccount();
    logStage("sqlite_account_and_session", "committed");
  } catch (error) {
    logStage(
      "sqlite_account_and_session",
      String(error.code || "").startsWith("SQLITE_CONSTRAINT")
        ? "duplicate"
        : "failed"
    );
    if (String(error.code || "").startsWith("SQLITE_CONSTRAINT")) {
      return res.status(409).json({
        error: "Email hoặc tên người dùng này đã được đăng ký. Hãy đăng nhập nếu đây là tài khoản của bạn."
      });
    }
    throw error;
  }

  const { id, publicId, token: sessionToken } = account;
  setSessionCookie(sessionToken, res);
  let emailVerification = "not_configured";
  if (emailService.isEmailConfigured()) {
    logStage("email_delivery", "started");
    try {
      const token = createEmailActionToken(id, "VERIFY_EMAIL", VERIFY_TOKEN_MS);
      await emailService.sendEmail({
        to: email,
        subject: "Verify your LUZ CLOUD PHONE account",
        text: `Verify your email: ${emailService.accountLink(
          `verify-email=${token}`
        )}`
      });
      emailVerification = "sent";
      logStage("email_delivery", "sent");
    } catch (deliveryError) {
      logStage(
        "email_delivery",
        deliveryError.name === "TimeoutError" ? "timed_out" : "failed"
      );
      emailVerification = "failed";
    }
  } else {
    logStage("email_delivery", "not_configured");
  }
  return res.status(201).json({
    ok: true,
    emailVerification,
    emailVerificationMessage: emailVerification === "failed"
      ? "Tài khoản đã được tạo nhưng chưa gửi được email xác minh. Hãy thử gửi lại email từ tài khoản."
      : emailVerification === "not_configured"
        ? "Tài khoản đã được tạo. Email provider chưa được cấu hình nên chưa thể gửi email xác minh."
        : undefined,
    user: { id: publicId, username, email, emailVerified: false }
  });
}));

router.post("/login", (req, res) => {
  const email = String((req.body && req.body.email) || "")
    .trim().toLowerCase();
  const password = String((req.body && req.body.password) || "");
  if (Buffer.byteLength(password, "utf8") > 72) {
    return res.status(400).json({
      error: "Password must be at most 72 bytes."
    });
  }
  const user = db.prepare(
    `SELECT id, public_id, username, email, password_hash, status,
      email_verified_at FROM users WHERE email = ?`
  ).get(email);

  const passwordMatches = bcrypt.compareSync(
    password,
    user ? user.password_hash : DUMMY_PASSWORD_HASH
  );
  if (!user || !passwordMatches) {
    if (user) {
      db.prepare(`
        INSERT INTO login_history (user_id, success, user_agent, created_at)
        VALUES (?, 0, ?, ?)
      `).run(user.id, req.get("user-agent") || null, Date.now());
    }
    return res.status(401).json({
      error: "Email hoặc mật khẩu không chính xác."
    });
  }
  if (user.status !== "ACTIVE") {
    return res.status(403).json({ error: "Tài khoản hiện không hoạt động." });
  }

  const sessionToken = createSession(user.id);
  db.prepare(`
    INSERT INTO login_history (user_id, success, user_agent, created_at)
    VALUES (?, 1, ?, ?)
  `).run(user.id, req.get("user-agent") || null, Date.now());
  notifications.create(
    user.id,
    "NEW_LOGIN",
    "New sign-in",
    "A new sign-in was recorded for your account."
  );
  clearSession(req, res);
  setSessionCookie(sessionToken, res);
  return res.json({
    ok: true,
    user: {
      id: user.public_id,
      username: user.username,
      email: user.email,
      emailVerified: Boolean(user.email_verified_at)
    }
  });
});

router.get("/me", requireAuth, (req, res) => {
  res.json({
    user: {
      id: req.user.public_id,
      username: req.user.username,
      email: req.user.email,
      emailVerified: Boolean(req.user.email_verified_at),
      emailVerifiedAt: req.user.email_verified_at,
      createdAt: req.user.created_at
    }
  });
});

router.post("/verify-email", (req, res) => {
  const token = String((req.body && req.body.token) || "");
  if (!/^[A-Za-z0-9_-]{40,60}$/.test(token)) {
    return res.status(400).json({ error: "Verification token is invalid." });
  }
  const action = db.prepare(`
    SELECT id, user_id
    FROM email_action_tokens
    WHERE token_hash = ? AND purpose = 'VERIFY_EMAIL'
      AND used_at IS NULL AND expires_at > ?
  `).get(hashToken(token), Date.now());
  if (!action) {
    return res.status(400).json({ error: "Verification token is invalid or expired." });
  }

  const now = Date.now();
  const verified = db.transaction(() => {
    const result = db.prepare(`
      UPDATE email_action_tokens SET used_at = ?
      WHERE id = ? AND used_at IS NULL AND expires_at > ?
    `).run(now, action.id, now);
    if (result.changes !== 1) return false;
    db.prepare(`
      UPDATE users SET email_verified_at = COALESCE(email_verified_at, ?)
      WHERE id = ?
    `).run(new Date(now).toISOString(), action.user_id);
    return true;
  })();
  if (!verified) {
    return res.status(400).json({ error: "Verification token is invalid or expired." });
  }
  res.json({ ok: true, emailVerified: true });
});

router.post("/verify-email/resend", requireAuth, asyncRoute(async (req, res) => {
  if (req.user.email_verified_at) {
    return res.json({ ok: true, emailVerified: true });
  }
  if (!emailService.isEmailConfigured()) {
    return res.status(503).json({ error: "Email delivery is not configured." });
  }
  const token = createEmailActionToken(
    req.user.id,
    "VERIFY_EMAIL",
    VERIFY_TOKEN_MS
  );
  try {
    await emailService.sendEmail({
      to: req.user.email,
      subject: "Verify your LUZ CLOUD PHONE account",
      text: `Verify your email: ${emailService.accountLink(
        `verify-email=${token}`
      )}`
    });
    res.json({ ok: true, emailVerification: "sent" });
  } catch (error) {
    console.error("Verification email delivery failed:", error.message);
    return res.status(503).json({ error: "Verification email delivery failed." });
  }
}));

router.post("/forgot-password", asyncRoute(async (req, res) => {
  const address = String((req.body && req.body.email) || "")
    .trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address) || address.length > 254) {
    return res.status(400).json({ error: "Email is invalid." });
  }
  if (!emailService.isEmailConfigured()) {
    return res.status(503).json({ error: "Email delivery is not configured." });
  }

  const user = db.prepare(
    "SELECT id FROM users WHERE email = ?"
  ).get(address);
  if (!user) {
    return res.status(202).json({
      ok: true,
      message: "If the account exists, a reset link will be sent."
    });
  }

  const token = createEmailActionToken(
    user.id,
    "PASSWORD_RESET",
    RESET_TOKEN_MS
  );
  try {
    await emailService.sendEmail({
      to: address,
      subject: "Reset your LUZ CLOUD PHONE password",
      text: `Reset your password: ${emailService.accountLink(
        `reset-password=${token}`
      )}`
    });
    res.status(202).json({
      ok: true,
      message: "If the account exists, a reset link will be sent."
    });
  } catch (error) {
    console.error("Password reset email delivery failed:", error.message);
    return res.status(503).json({ error: "Password reset email delivery failed." });
  }
}));

router.post("/reset-password", (req, res) => {
  const token = String((req.body && req.body.token) || "");
  const password = String((req.body && req.body.password) || "");
  const confirmation = String(
    (req.body && req.body.passwordConfirmation) || ""
  );
  if (password.length < 8 || Buffer.byteLength(password, "utf8") > 72) {
    return res.status(400).json({
      error: "Password must be at least 8 characters and at most 72 bytes."
    });
  }
  if (password !== confirmation) {
    return res.status(400).json({ error: "Password confirmation does not match." });
  }
  if (!/^[A-Za-z0-9_-]{40,60}$/.test(token)) {
    return res.status(400).json({ error: "Reset token is invalid or expired." });
  }

  const action = db.prepare(`
    SELECT id, user_id
    FROM email_action_tokens
    WHERE token_hash = ? AND purpose = 'PASSWORD_RESET'
      AND used_at IS NULL AND expires_at > ?
  `).get(hashToken(token), Date.now());
  if (!action) {
    return res.status(400).json({ error: "Reset token is invalid or expired." });
  }

  const passwordHash = bcrypt.hashSync(password, 12);
  const now = Date.now();
  const reset = db.transaction(() => {
    const result = db.prepare(`
      UPDATE email_action_tokens SET used_at = ?
      WHERE id = ? AND used_at IS NULL AND expires_at > ?
    `).run(now, action.id, now);
    if (result.changes !== 1) return false;
    db.prepare("UPDATE users SET password_hash = ? WHERE id = ?")
      .run(passwordHash, action.user_id);
    db.prepare("DELETE FROM sessions WHERE user_id = ?")
      .run(action.user_id);
    db.prepare(`
      UPDATE email_action_tokens SET used_at = ?
      WHERE user_id = ? AND purpose = 'PASSWORD_RESET' AND used_at IS NULL
    `).run(now, action.user_id);
    return true;
  })();
  if (!reset) {
    return res.status(400).json({ error: "Reset token is invalid or expired." });
  }
  res.json({ ok: true });
});

router.get("/sessions", requireAuth, (req, res) => {
  const sessions = db.prepare(`
    SELECT id, created_at, expires_at
    FROM sessions
    WHERE user_id = ? AND expires_at > ?
    ORDER BY created_at DESC
  `).all(req.user.id, Date.now()).map(session => ({
    id: session.id,
    createdAt: session.created_at,
    expiresAt: session.expires_at,
    current: session.id === req.user.session_id
  }));
  res.json({ sessions });
});

router.delete("/sessions/:id", requireAuth, (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) {
    return res.status(400).json({ error: "Phiên đăng nhập không hợp lệ." });
  }
  const result = db.prepare(
    "DELETE FROM sessions WHERE id = ? AND user_id = ?"
  ).run(id, req.user.id);
  if (result.changes === 0) {
    return res.status(404).json({ error: "Không tìm thấy phiên đăng nhập." });
  }
  res.json({ ok: true });
});

router.get("/login-history", requireAuth, (req, res) => {
  const history = db.prepare(`
    SELECT success, user_agent, created_at
    FROM login_history
    WHERE user_id = ?
    ORDER BY created_at DESC
    LIMIT 50
  `).all(req.user.id).map(entry => ({
    success: entry.success === 1,
    userAgent: entry.user_agent,
    createdAt: entry.created_at
  }));
  res.json({ history });
});

router.post("/logout", (req, res) => {
  clearSession(req, res);
  res.json({ ok: true });
});

module.exports = { router, requireAuth };
