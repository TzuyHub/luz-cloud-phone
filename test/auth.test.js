"use strict";

const assert = require("node:assert/strict");
const bcrypt = require("bcryptjs");
const crypto = require("node:crypto");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { after, before, test } = require("node:test");
const Database = require("better-sqlite3");
const email = require("../src/email");

const root = path.join(__dirname, "..");
const legacyToken = "legacy-session-token";
let server;
let emailServer;
let baseUrl;
let dataDir;
let dbPath;
let storageDir;
let emailPort;
const deliveredEmails = [];

async function reservePort() {
  const listener = net.createServer();
  await new Promise((resolve, reject) => {
    listener.once("error", reject);
    listener.listen(0, "127.0.0.1", resolve);
  });
  const { port } = listener.address();
  await new Promise((resolve, reject) =>
    listener.close(error => error ? reject(error) : resolve())
  );
  return port;
}

async function waitForServer(child, url) {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`Server exited early with code ${child.exitCode}`);
    }
    try {
      const response = await fetch(`${url}/api/health`);
      if (response.ok) return;
    } catch {
      await new Promise(resolve => setTimeout(resolve, 50));
    }
  }
  throw new Error("Server did not become healthy before timeout");
}

before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "luz-auth-test-"));
  dbPath = path.join(dataDir, "test.db");
  storageDir = path.join(dataDir, "storage");
  const legacyDb = new Database(dbPath);
  legacyDb.exec(`
    CREATE TABLE users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL
    );
  `);
  legacyDb.prepare(`
    INSERT INTO users (id, email, password_hash, created_at)
    VALUES (42, ?, ?, '2025-01-01 00:00:00')
  `).run("legacy@example.com", bcrypt.hashSync("legacy-password", 4));
  legacyDb.prepare(`
    INSERT INTO sessions (user_id, token_hash, expires_at, created_at)
    VALUES (42, ?, ?, ?)
  `).run(
    crypto.createHash("sha256").update(legacyToken).digest("hex"),
    Date.now() + 60_000,
    Date.now()
  );
  legacyDb.close();

  emailServer = http.createServer((req, res) => {
    if (req.headers.authorization !== "Bearer test-email-token") {
      res.writeHead(401).end();
      return;
    }
    let body = "";
    req.setEncoding("utf8");
    req.on("data", chunk => { body += chunk; });
    req.on("end", () => {
      const message = JSON.parse(body);
      if (message.to === "slow-provider@example.com") {
        const timer = setTimeout(() => {
          if (!res.destroyed) res.writeHead(202).end();
        }, 1_500);
        res.on("close", () => clearTimeout(timer));
        return;
      }
      deliveredEmails.push(message);
      res.writeHead(202).end();
    });
  });
  await new Promise(resolve => emailServer.listen(0, "127.0.0.1", resolve));
  emailPort = emailServer.address().port;

  const port = await reservePort();
  baseUrl = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, ["server.js"], {
    cwd: root,
    env: {
      ...process.env,
      NODE_ENV: "test",
      PORT: String(port),
      DB_PATH: dbPath,
      STORAGE_DIR: storageDir,
      EMAIL_PROVIDER_URL: `http://127.0.0.1:${emailPort}/send`,
      EMAIL_PROVIDER_TOKEN: "test-email-token",
      EMAIL_FROM: "noreply@example.com",
      PUBLIC_APP_URL: `http://127.0.0.1:${port}`,
      EMAIL_DELIVERY_TIMEOUT_MS: "300"
    },
    stdio: ["ignore", "pipe", "pipe"]
  });
  let output = "";
  server.stderr.on("data", chunk => { output += chunk; });
  server.stdout.on("data", chunk => { output += chunk; });
  server.on("error", error => { output += error.message; });
  try {
    await waitForServer(server, baseUrl);
  } catch (error) {
    throw new Error(`${error.message}\n${output}`);
  }
});

after(async () => {
  if (server && server.exitCode === null) {
    server.kill("SIGTERM");
    await new Promise(resolve => server.once("exit", resolve));
  }
  if (emailServer) {
    await new Promise(resolve => emailServer.close(resolve));
  }
  if (dataDir) fs.rmSync(dataDir, { recursive: true, force: true });
});

function tokenFromEmail(subject, fragment) {
  const message = deliveredEmails.find(entry => entry.subject === subject);
  assert.ok(message, `Expected an email with subject: ${subject}`);
  const match = message.text.match(new RegExp(`#${fragment}=([A-Za-z0-9_-]+)`));
  assert.ok(match, "Expected a token in the email action link");
  return match[1];
}

test("registration rejects invalid email and short passwords", async () => {
  const invalidEmail = await fetch(`${baseUrl}/api/auth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "bad", password: "long-enough-password" })
  });
  assert.equal(invalidEmail.status, 400);

  const shortPassword = await fetch(`${baseUrl}/api/auth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "valid@example.com", password: "short" })
  });
  assert.equal(shortPassword.status, 400);
});

test("static frontend has a restrictive content security policy", async () => {
  const response = await fetch(`${baseUrl}/`);
  const policy = response.headers.get("content-security-policy");
  assert.ok(policy.includes("script-src 'self'"));
  assert.ok(policy.includes("style-src 'self'"));
  assert.equal(policy.includes("unsafe-inline"), false);
  const html = await response.text();
  assert.match(html, /id="devices"/);
  assert.match(html, /id="remote-control"/);
  assert.match(html, /href="public\/styles\.css(?:\?[^"]*)?"/);
  assert.match(html, /src="public\/app\.js(?:\?[^"]*)?" defer/);
  assert.match(html, /No simulated\s+device screen is shown/);
  const appAsset = await fetch(`${baseUrl}/public/app.js`);
  assert.equal(appAsset.status, 200);
  const appSource = await appAsset.text();
  assert.match(appSource, /Backend not configured/);
  assert.match(appSource, /Nội dung tệp không có trên ổ lưu trữ/);
  assert.match(appSource, /hãy thử đăng nhập trước khi gửi đăng ký lại/);
  const configAsset = await fetch(`${baseUrl}/config.js`);
  assert.equal(configAsset.status, 200);
  assert.match(await configAsset.text(), /apiBaseUrl/);
  const missingRootPath = await fetch(`${baseUrl}/not-an-api-route`);
  assert.equal(missingRootPath.status, 200);
  assert.match(await missingRootPath.text(), /LUZ CLOUD PHONE/);
});

test("API CORS only allows the request origin", async () => {
  const preflight = await fetch(`${baseUrl}/api/account/profile`, {
    method: "OPTIONS",
    headers: {
      origin: baseUrl,
      "access-control-request-method": "PATCH",
      "access-control-request-headers": "content-type"
    }
  });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("access-control-allow-origin"), baseUrl);
  assert.equal(preflight.headers.get("access-control-allow-credentials"), "true");

  const rejected = await fetch(`${baseUrl}/api/account/profile`, {
    method: "OPTIONS",
    headers: { origin: "https://untrusted.example" }
  });
  assert.equal(rejected.status, 403);
});

test("email action links require an HTTPS public URL in production", () => {
  const previousNodeEnv = process.env.NODE_ENV;
  const previousPublicUrl = process.env.PUBLIC_APP_URL;
  try {
    process.env.NODE_ENV = "production";
    process.env.PUBLIC_APP_URL = "http://app.example.com";
    assert.throws(() => email.accountLink("verify-email=token"), /HTTPS/);

    process.env.PUBLIC_APP_URL = "https://app.example.com";
    assert.equal(
      email.accountLink("verify-email=token"),
      "https://app.example.com/#verify-email=token"
    );
  } finally {
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousNodeEnv;
    if (previousPublicUrl === undefined) delete process.env.PUBLIC_APP_URL;
    else process.env.PUBLIC_APP_URL = previousPublicUrl;
  }
});

test("API rejects malformed, oversized and unknown requests explicitly", async () => {
  assert.equal(
    (await fetch(`${baseUrl}/api/dashboard`)).status,
    401
  );

  const malformed = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{"
  });
  assert.equal(malformed.status, 400);

  const oversized = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ value: "x".repeat(21 * 1024) })
  });
  assert.equal(oversized.status, 413);

  const unknown = await fetch(`${baseUrl}/api/not-a-real-route`);
  assert.equal(unknown.status, 404);
  assert.deepEqual(await unknown.json(), { error: "API endpoint not found." });
});

test("registration, protected account access, and logout work", async () => {
  const registration = await fetch(`${baseUrl}/api/auth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      email: "person@example.com",
      username: "person",
      password: "a-long-valid-password",
      passwordConfirmation: "a-long-valid-password",
      termsAccepted: true,
      role: "SUPER_ADMIN",
      plan: "PRO",
      deviceQuota: 999999
    })
  });
  assert.equal(registration.status, 201);
  const registered = await registration.json();
  assert.equal(registered.emailVerification, "sent");
  assert.equal(registered.user.email, "person@example.com");
  assert.equal(registered.user.username, "person");
  assert.match(registered.user.id, /^LUZ-\d{6}$/);
  assert.equal(Object.hasOwn(registered.user, "password_hash"), false);
  assert.equal(Object.hasOwn(registered.user, "internal_uuid"), false);
  const cookie = registration.headers.get("set-cookie").split(";")[0];
  assert.ok(cookie.startsWith("luz_session="));

  const account = await fetch(`${baseUrl}/api/account`, {
    headers: { cookie }
  });
  assert.equal(account.status, 200);
  const accountData = await account.json();
  assert.equal(accountData.user.id, registered.user.id);
  assert.equal(accountData.user.role, "USER");
  assert.equal(accountData.user.plan, "FREE");
  assert.equal(accountData.user.deviceQuota, 1);
  assert.equal(accountData.user.emailVerified, false);
  assert.equal(accountData.user.displayName, "person");

  const dashboardResponse = await fetch(`${baseUrl}/api/dashboard`, {
    headers: { cookie }
  });
  assert.equal(dashboardResponse.status, 200);
  const dashboard = await dashboardResponse.json();
  assert.equal(dashboard.account.id, registered.user.id);
  assert.equal(dashboard.cloudPhones.state, "UNAVAILABLE");
  assert.equal(dashboard.cloudPhones.total, null);
  assert.equal(dashboard.runtimeHost.state, "NOT_CONFIGURED");
  assert.equal(dashboard.storage.state, "READY");
  assert.equal(dashboard.storage.usedBytes, 0);

  const profileUpdate = await fetch(`${baseUrl}/api/account/profile`, {
    method: "PATCH",
    headers: {
      cookie,
      origin: baseUrl,
      "content-type": "application/json"
    },
    body: JSON.stringify({
      displayName: "Person One",
      language: "vi",
      theme: "light",
      notificationsEnabled: false
    })
  });
  assert.equal(profileUpdate.status, 200, await profileUpdate.clone().text());
  const invalidTheme = await fetch(`${baseUrl}/api/account/profile`, {
    method: "PATCH",
    headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify({ theme: "ultraviolet" })
  });
  assert.equal(invalidTheme.status, 400);
  const hostileOrigin = await fetch(`${baseUrl}/api/account/profile`, {
    method: "PATCH",
    headers: {
      cookie,
      origin: "https://untrusted.example",
      "content-type": "application/json"
    },
    body: JSON.stringify({ displayName: "Attacker" })
  });
  assert.equal(hostileOrigin.status, 403);
  const updatedAccount = await fetch(`${baseUrl}/api/account`, {
    headers: { cookie }
  });
  const updatedProfile = (await updatedAccount.json()).user;
  assert.equal(updatedProfile.displayName, "Person One");
  assert.equal(updatedProfile.language, "vi");
  assert.equal(updatedProfile.theme, "light");
  assert.equal(updatedProfile.notificationsEnabled, false);

  const verification = await fetch(`${baseUrl}/api/auth/verify-email`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      token: tokenFromEmail("Verify your LUZ CLOUD PHONE account", "verify-email")
    })
  });
  assert.equal(verification.status, 200);
  const reusedVerification = await fetch(`${baseUrl}/api/auth/verify-email`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      token: tokenFromEmail("Verify your LUZ CLOUD PHONE account", "verify-email")
    })
  });
  assert.equal(reusedVerification.status, 400);
  const verified = await fetch(`${baseUrl}/api/auth/me`, { headers: { cookie } });
  assert.equal((await verified.json()).user.emailVerified, true);

  const noAccountReset = await fetch(`${baseUrl}/api/auth/forgot-password`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "missing@example.com" })
  });
  assert.equal(noAccountReset.status, 202);

  const resetRequest = await fetch(`${baseUrl}/api/auth/forgot-password`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "person@example.com" })
  });
  assert.equal(resetRequest.status, 202);
  const resetToken = tokenFromEmail(
    "Reset your LUZ CLOUD PHONE password",
    "reset-password"
  );
  const reset = await fetch(`${baseUrl}/api/auth/reset-password`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      token: resetToken,
      password: "a-new-long-password",
      passwordConfirmation: "a-new-long-password"
    })
  });
  assert.equal(reset.status, 200);
  const reusedReset = await fetch(`${baseUrl}/api/auth/reset-password`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      token: resetToken,
      password: "another-new-password",
      passwordConfirmation: "another-new-password"
    })
  });
  assert.equal(reusedReset.status, 400);

  const revokedAfterReset = await fetch(`${baseUrl}/api/account`, {
    headers: { cookie }
  });
  assert.equal(revokedAfterReset.status, 401);

  const oldPassword = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      email: "person@example.com",
      password: "a-long-valid-password"
    })
  });
  assert.equal(oldPassword.status, 401);
  const newPassword = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      email: "person@example.com",
      password: "a-new-long-password"
    })
  });
  assert.equal(newPassword.status, 200);
  const newCookie = newPassword.headers.get("set-cookie").split(";")[0];

  const logout = await fetch(`${baseUrl}/api/auth/logout`, {
    method: "POST",
    headers: { cookie: newCookie }
  });
  assert.equal(logout.status, 200);
  const revokedAccount = await fetch(`${baseUrl}/api/account`, {
    headers: { cookie: newCookie }
  });
  assert.equal(revokedAccount.status, 401);
});

test("registration returns a bounded provider timeout without duplicating its account", async () => {
  const body = {
    email: "slow-provider@example.com",
    username: "slowprovider",
    password: "a-long-valid-password",
    passwordConfirmation: "a-long-valid-password",
    termsAccepted: true
  };
  const startedAt = Date.now();
  const response = await fetch(`${baseUrl}/api/auth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(3_000)
  });
  const elapsedMs = Date.now() - startedAt;
  assert.equal(response.status, 201);
  assert.ok(elapsedMs < 1_200, `registration took ${elapsedMs}ms`);
  const result = await response.json();
  assert.equal(result.emailVerification, "failed");
  assert.match(result.emailVerificationMessage, /chưa gửi được email xác minh/);
  const cookie = response.headers.get("set-cookie").split(";")[0];
  const authenticated = await fetch(`${baseUrl}/api/auth/me`, {
    headers: { cookie }
  });
  assert.equal(authenticated.status, 200);

  const duplicate = await fetch(`${baseUrl}/api/auth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  });
  assert.equal(duplicate.status, 409);
  const database = new Database(dbPath);
  assert.equal(database.prepare(
    "SELECT COUNT(*) AS count FROM users WHERE email = ?"
  ).get(body.email).count, 1);
  assert.equal(database.prepare(
    "SELECT COUNT(*) AS count FROM sessions WHERE user_id = (SELECT id FROM users WHERE email = ?)"
  ).get(body.email).count, 1);
  database.close();
});

test("registration without an email provider is explicit and leaves one account", async () => {
  const isolatedDir = fs.mkdtempSync(path.join(os.tmpdir(), "luz-no-email-test-"));
  const isolatedDbPath = path.join(isolatedDir, "test.db");
  const isolatedStorageDir = path.join(isolatedDir, "storage");
  const isolatedPort = await reservePort();
  const isolatedUrl = `http://127.0.0.1:${isolatedPort}`;
  const env = {
    ...process.env,
    NODE_ENV: "test",
    PORT: String(isolatedPort),
    DB_PATH: isolatedDbPath,
    STORAGE_DIR: isolatedStorageDir
  };
  delete env.EMAIL_PROVIDER_URL;
  delete env.EMAIL_PROVIDER_TOKEN;
  delete env.EMAIL_FROM;
  const child = spawn(process.execPath, ["server.js"], {
    cwd: root,
    env,
    stdio: "ignore"
  });
  try {
    await waitForServer(child, isolatedUrl);
    const body = {
      email: "no-provider@example.com",
      username: "noprovider",
      password: "a-long-valid-password",
      passwordConfirmation: "a-long-valid-password",
      termsAccepted: true
    };
    const response = await fetch(`${isolatedUrl}/api/auth/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(5_000)
    });
    assert.equal(response.status, 201);
    const result = await response.json();
    assert.equal(result.emailVerification, "not_configured");
    assert.match(result.emailVerificationMessage, /provider chưa được cấu hình/);

    const duplicate = await fetch(`${isolatedUrl}/api/auth/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body)
    });
    assert.equal(duplicate.status, 409);

    const database = new Database(isolatedDbPath);
    assert.equal(database.prepare(
      "SELECT COUNT(*) AS count FROM users WHERE email = ?"
    ).get(body.email).count, 1);
    assert.equal(database.prepare(
      "SELECT COUNT(*) AS count FROM email_action_tokens WHERE user_id = (SELECT id FROM users WHERE email = ?)"
    ).get(body.email).count, 0);
    database.close();
  } finally {
    if (child.exitCode === null) {
      await new Promise(resolve => {
        child.once("exit", resolve);
        child.kill("SIGTERM");
      });
    }
    fs.rmSync(isolatedDir, { recursive: true, force: true });
  }
});

test("legacy user and active session survive the additive identity migration", async () => {
  const response = await fetch(`${baseUrl}/api/account`, {
    headers: { cookie: `luz_session=${legacyToken}` }
  });
  assert.equal(response.status, 200);
  const { user } = await response.json();
  assert.equal(user.id, "LUZ-000042");
  assert.equal(user.username, "legacy");
  assert.equal(user.email, "legacy@example.com");
  assert.equal(user.createdAt, "2025-01-01 00:00:00");
  assert.equal(Object.hasOwn(user, "internal_uuid"), false);
});

test("users can inspect and revoke their own sessions and login history", async () => {
  const failedLogin = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json", "user-agent": "bad-auth-test" },
    body: JSON.stringify({
      email: "legacy@example.com",
      password: "incorrect-password"
    })
  });
  assert.equal(failedLogin.status, 401);

  const login = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json", "user-agent": "auth-test" },
    body: JSON.stringify({
      email: "legacy@example.com",
      password: "legacy-password"
    })
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.get("set-cookie").split(";")[0];

  const sessionsResponse = await fetch(`${baseUrl}/api/auth/sessions`, {
    headers: { cookie }
  });
  assert.equal(sessionsResponse.status, 200, await sessionsResponse.clone().text());
  const { sessions } = await sessionsResponse.json();
  assert.equal(sessions.length, 2);
  const currentSession = sessions.find(session => session.current);
  assert.ok(currentSession);

  const historyResponse = await fetch(`${baseUrl}/api/auth/login-history`, {
    headers: { cookie }
  });
  const { history } = await historyResponse.json();
  assert.equal(history[0].success, true);
  assert.equal(history[0].userAgent, "auth-test");
  assert.equal(history[1].success, false);
  assert.equal(history[1].userAgent, "bad-auth-test");

  const notificationsResponse = await fetch(`${baseUrl}/api/notifications`, {
    headers: { cookie }
  });
  assert.equal(notificationsResponse.status, 200);
  const notifications = await notificationsResponse.json();
  assert.equal(notifications.unreadCount, 1);
  assert.equal(notifications.notifications[0].type, "NEW_LOGIN");
  const markedRead = await fetch(
    `${baseUrl}/api/notifications/${notifications.notifications[0].id}/read`,
    {
      method: "PATCH",
      headers: { cookie }
    }
  );
  assert.equal(markedRead.status, 200);
  assert.equal((await (await fetch(`${baseUrl}/api/notifications`, {
    headers: { cookie }
  })).json()).unreadCount, 0);

  const dashboardResponse = await fetch(`${baseUrl}/api/dashboard`, {
    headers: { cookie }
  });
  assert.equal(dashboardResponse.status, 200);
  const { recentActivity } = await dashboardResponse.json();
  assert.equal(recentActivity[0].type, "LOGIN_SUCCEEDED");
  assert.equal(recentActivity[0].userAgent, "auth-test");
  assert.equal(recentActivity[1].type, "LOGIN_FAILED");
  assert.equal(recentActivity[1].userAgent, "bad-auth-test");

  const revoke = await fetch(
    `${baseUrl}/api/auth/sessions/${currentSession.id}`,
    { method: "DELETE", headers: { cookie } }
  );
  assert.equal(revoke.status, 200);
  const revoked = await fetch(`${baseUrl}/api/auth/me`, { headers: { cookie } });
  assert.equal(revoked.status, 401);
});

test("local storage enforces ownership, safe names, quotas, and deletion", async () => {
  assert.equal((await fetch(`${baseUrl}/api/storage`)).status, 401);

  async function register(emailAddress, username) {
    const response = await fetch(`${baseUrl}/api/auth/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: emailAddress,
        username,
        password: "a-long-valid-password",
        passwordConfirmation: "a-long-valid-password",
        termsAccepted: true
      })
    });
    assert.equal(response.status, 201);
    return {
      user: (await response.json()).user,
      cookie: response.headers.get("set-cookie").split(";")[0]
    };
  }

  const owner = await register("storage-owner@example.com", "storageowner");
  const other = await register("storage-other@example.com", "storageother");
  const database = new Database(dbPath);
  database.prepare("UPDATE users SET storage_quota_bytes = 15 WHERE public_id = ?")
    .run(owner.user.id);
  database.close();

  const folderResponse = await fetch(`${baseUrl}/api/storage/folders`, {
    method: "POST",
    headers: { cookie: owner.cookie, "content-type": "application/json" },
    body: JSON.stringify({ name: "Documents" })
  });
  assert.equal(folderResponse.status, 201);
  const folder = (await folderResponse.json()).item;
  assert.equal((await fetch(`${baseUrl}/api/storage?parentId=invalid`, {
    headers: { cookie: owner.cookie }
  })).status, 400);
  const nestedResponse = await fetch(`${baseUrl}/api/storage/folders`, {
    method: "POST",
    headers: { cookie: owner.cookie, "content-type": "application/json" },
    body: JSON.stringify({ name: "Nested", parentId: folder.id })
  });
  const nestedFolder = (await nestedResponse.json()).item;
  const folderCycle = await fetch(`${baseUrl}/api/storage/items/${folder.id}`, {
    method: "PATCH",
    headers: { cookie: owner.cookie, "content-type": "application/json" },
    body: JSON.stringify({ parentId: nestedFolder.id })
  });
  assert.equal(folderCycle.status, 400);

  const uploadUrl = new URL(`${baseUrl}/api/storage/files`);
  uploadUrl.searchParams.set("name", "hello.txt");
  uploadUrl.searchParams.set("parentId", folder.id);
  const upload = await fetch(uploadUrl, {
    method: "POST",
    headers: {
      cookie: owner.cookie,
      "content-type": "application/octet-stream",
      "x-file-type": "text/plain"
    },
    body: Buffer.from("hello")
  });
  assert.equal(upload.status, 201, await upload.clone().text());
  const file = (await upload.json()).item;
  assert.equal(file.sizeBytes, 5);
  assert.equal(Object.hasOwn(file, "objectKey"), false);
  const preview = await fetch(
    `${baseUrl}/api/storage/items/${file.id}/preview`,
    { headers: { cookie: owner.cookie } }
  );
  assert.equal(preview.status, 200);
  assert.equal(
    preview.headers.get("content-type").split(";")[0],
    "text/plain"
  );
  assert.equal(preview.headers.get("content-disposition"), "inline");
  assert.equal(preview.headers.get("x-content-type-options"), "nosniff");
  assert.equal(await preview.text(), "hello");
  const previewDatabase = new Database(dbPath);
  previewDatabase.prepare(
    "UPDATE storage_items SET mime_type = 'text/html' WHERE id = ?"
  ).run(file.id);
  const unsafePreview = await fetch(
    `${baseUrl}/api/storage/items/${file.id}/preview`,
    { headers: { cookie: owner.cookie } }
  );
  assert.equal(unsafePreview.status, 415);
  previewDatabase.prepare(
    "UPDATE storage_items SET mime_type = 'text/plain' WHERE id = ?"
  ).run(file.id);
  previewDatabase.prepare(
    "UPDATE storage_items SET size_bytes = ? WHERE id = ?"
  ).run(2 * 1024 * 1024 + 1, file.id);
  const oversizedPreview = await fetch(
    `${baseUrl}/api/storage/items/${file.id}/preview`,
    { headers: { cookie: owner.cookie } }
  );
  assert.equal(oversizedPreview.status, 413);
  previewDatabase.prepare(
    "UPDATE storage_items SET size_bytes = 5 WHERE id = ?"
  ).run(file.id);
  previewDatabase.close();

  const folderContents = await fetch(
    `${baseUrl}/api/storage?parentId=${encodeURIComponent(folder.id)}`,
    { headers: { cookie: owner.cookie } }
  );
  const listing = await folderContents.json();
  assert.equal(listing.usedBytes, 5);
  assert.equal(listing.quotaBytes, 15);
  assert.equal(listing.items[0].id, file.id);
  assert.equal(listing.items[0].contentAvailable, true);

  const identityDatabase = new Database(dbPath);
  const internalUserId = identityDatabase.prepare(
    "SELECT id FROM users WHERE public_id = ?"
  ).get(owner.user.id).id;
  identityDatabase.prepare("UPDATE users SET storage_quota_bytes = 9 WHERE id = ?")
    .run(internalUserId);
  identityDatabase.close();
  const storageFilesBeforeFailedCopy = fs.readdirSync(
    path.join(storageDir, String(internalUserId))
  );
  const rejectedFolderCopy = await fetch(
    `${baseUrl}/api/storage/items/${folder.id}/copy`,
    {
      method: "POST",
      headers: { cookie: owner.cookie, "content-type": "application/json" },
      body: JSON.stringify({ name: "Over quota copy" })
    }
  );
  assert.equal(rejectedFolderCopy.status, 413);
  assert.deepEqual(
    fs.readdirSync(path.join(storageDir, String(internalUserId))),
    storageFilesBeforeFailedCopy
  );
  const rejectedCopyListing = await fetch(`${baseUrl}/api/storage`, {
    headers: { cookie: owner.cookie }
  });
  assert.equal((await rejectedCopyListing.json()).usedBytes, 5);
  const quotaDatabase = new Database(dbPath);
  quotaDatabase.prepare("UPDATE users SET storage_quota_bytes = 15 WHERE id = ?")
    .run(internalUserId);
  quotaDatabase.close();

  const folderCopyResponse = await fetch(
    `${baseUrl}/api/storage/items/${folder.id}/copy`,
    {
      method: "POST",
      headers: { cookie: owner.cookie, "content-type": "application/json" },
      body: JSON.stringify({ name: "Documents backup" })
    }
  );
  assert.equal(folderCopyResponse.status, 201);
  const folderCopy = (await folderCopyResponse.json()).item;
  const copiedFolderContents = await fetch(
    `${baseUrl}/api/storage?parentId=${encodeURIComponent(folderCopy.id)}`,
    { headers: { cookie: owner.cookie } }
  );
  const copiedFolderItems = (await copiedFolderContents.json()).items;
  assert.deepEqual(
    copiedFolderItems.map(item => item.name).sort(),
    ["Nested", "hello.txt"]
  );
  const firstRootPage = await fetch(`${baseUrl}/api/storage?limit=1&offset=0`, {
    headers: { cookie: owner.cookie }
  });
  const firstRootData = await firstRootPage.json();
  const secondRootPage = await fetch(`${baseUrl}/api/storage?limit=1&offset=1`, {
    headers: { cookie: owner.cookie }
  });
  const secondRootData = await secondRootPage.json();
  assert.equal(firstRootData.totalItems, 2);
  assert.equal(firstRootData.items.length, 1);
  assert.equal(secondRootData.offset, 1);
  assert.equal(secondRootData.items.length, 1);
  assert.notEqual(firstRootData.items[0].id, secondRootData.items[0].id);
  const invalidPage = await fetch(`${baseUrl}/api/storage?limit=101`, {
    headers: { cookie: owner.cookie }
  });
  assert.equal(invalidPage.status, 400);
  const secondSearchPage = await fetch(
    `${baseUrl}/api/storage?search=hello&limit=1&offset=1`,
    { headers: { cookie: owner.cookie } }
  );
  const secondSearchData = await secondSearchPage.json();
  assert.equal(secondSearchData.totalItems, 2);
  assert.equal(secondSearchData.items.length, 1);
  const copiedFile = copiedFolderItems.find(item => item.kind === "FILE");
  const copiedDownload = await fetch(
    `${baseUrl}/api/storage/items/${copiedFile.id}/download`,
    { headers: { cookie: owner.cookie } }
  );
  assert.equal(await copiedDownload.text(), "hello");

  const search = await fetch(`${baseUrl}/api/storage?search=hello`, {
    headers: { cookie: owner.cookie }
  });
  assert.ok((await search.json()).items.some(item => item.id === file.id));

  const duplicateUrl = new URL(`${baseUrl}/api/storage/files`);
  duplicateUrl.searchParams.set("name", "HELLO.TXT");
  duplicateUrl.searchParams.set("parentId", folder.id);
  const duplicate = await fetch(duplicateUrl, {
    method: "POST",
    headers: {
      cookie: owner.cookie,
      "content-type": "application/octet-stream"
    },
    body: Buffer.from("x")
  });
  assert.equal(duplicate.status, 409);

  const rename = await fetch(`${baseUrl}/api/storage/items/${file.id}`, {
    method: "PATCH",
    headers: { cookie: owner.cookie, "content-type": "application/json" },
    body: JSON.stringify({ name: "renamed.txt" })
  });
  assert.equal(rename.status, 200);
  assert.equal((await rename.json()).item.name, "renamed.txt");

  const move = await fetch(`${baseUrl}/api/storage/items/${file.id}`, {
    method: "PATCH",
    headers: { cookie: owner.cookie, "content-type": "application/json" },
    body: JSON.stringify({ parentId: null })
  });
  assert.equal(move.status, 200);
  assert.equal((await move.json()).item.parentId, null);

  const overQuotaUrl = new URL(`${baseUrl}/api/storage/files`);
  overQuotaUrl.searchParams.set("name", "too-large.txt");
  const overQuota = await fetch(overQuotaUrl, {
    method: "POST",
    headers: {
      cookie: owner.cookie,
      "content-type": "application/octet-stream"
    },
    body: Buffer.from("123456")
  });
  assert.equal(overQuota.status, 413);

  const copy = await fetch(`${baseUrl}/api/storage/items/${file.id}/copy`, {
    method: "POST",
    headers: { cookie: owner.cookie, "content-type": "application/json" },
    body: JSON.stringify({ name: "copy.txt" })
  });
  assert.equal(copy.status, 201);
  const extraFileCopy = (await copy.json()).item;
  const storageNotices = await fetch(`${baseUrl}/api/notifications`, {
    headers: { cookie: owner.cookie }
  });
  const storageNoticeData = await storageNotices.json();
  assert.equal(storageNoticeData.unreadCount, 1);
  assert.equal(storageNoticeData.notifications[0].type, "STORAGE_WARNING");
  const otherNotifications = await fetch(`${baseUrl}/api/notifications`, {
    headers: { cookie: other.cookie }
  });
  assert.equal((await otherNotifications.json()).unreadCount, 0);
  assert.equal((await fetch(
    `${baseUrl}/api/notifications/${storageNoticeData.notifications[0].id}/read`,
    { method: "PATCH", headers: { cookie: other.cookie } }
  )).status, 404);
  const markAll = await fetch(`${baseUrl}/api/notifications/read-all`, {
    method: "POST",
    headers: { cookie: owner.cookie, "content-type": "application/json" },
    body: "{}"
  });
  assert.equal((await markAll.json()).markedRead, 1);
  const fullQuota = await fetch(`${baseUrl}/api/storage`, {
    headers: { cookie: owner.cookie }
  });
  assert.equal((await fullQuota.json()).usedBytes, 15);

  const traversalUrl = new URL(`${baseUrl}/api/storage/files`);
  traversalUrl.searchParams.set("name", "../outside.txt");
  const traversal = await fetch(traversalUrl, {
    method: "POST",
    headers: {
      cookie: owner.cookie,
      "content-type": "application/octet-stream"
    },
    body: Buffer.from("x")
  });
  assert.equal(traversal.status, 400);
  const invalidNameUrl = new URL(`${baseUrl}/api/storage/files`);
  invalidNameUrl.searchParams.set("name", "bad\nname.txt");
  const invalidName = await fetch(invalidNameUrl, {
    method: "POST",
    headers: {
      cookie: owner.cookie,
      "content-type": "application/octet-stream"
    },
    body: Buffer.from("x")
  });
  assert.equal(invalidName.status, 400);

  const forbiddenDownload = await fetch(
    `${baseUrl}/api/storage/items/${file.id}/download`,
    { headers: { cookie: other.cookie } }
  );
  assert.equal(forbiddenDownload.status, 404);
  const forbiddenPreview = await fetch(
    `${baseUrl}/api/storage/items/${file.id}/preview`,
    { headers: { cookie: other.cookie } }
  );
  assert.equal(forbiddenPreview.status, 404);
  assert.equal((await fetch(
    `${baseUrl}/api/storage?parentId=${encodeURIComponent(folder.id)}`,
    { headers: { cookie: other.cookie } }
  )).status, 404);

  const nonemptyFolderDelete = await fetch(
    `${baseUrl}/api/storage/items/${folder.id}`,
    { method: "DELETE", headers: { cookie: owner.cookie } }
  );
  assert.equal(nonemptyFolderDelete.status, 409);

  const downloaded = await fetch(
    `${baseUrl}/api/storage/items/${file.id}/download`,
    { headers: { cookie: owner.cookie } }
  );
  assert.equal(downloaded.status, 200);
  assert.equal(await downloaded.text(), "hello");
  assert.equal(downloaded.headers.get("x-content-type-options"), "nosniff");

  const storageKeyDatabase = new Database(dbPath);
  const storageKey = storageKeyDatabase.prepare(
    "SELECT object_key FROM storage_items WHERE id = ?"
  ).get(file.id).object_key;
  storageKeyDatabase.close();
  const missingFilePath = path.join(
    storageDir,
    String(internalUserId),
    storageKey
  );
  const recoveryFilePath = `${missingFilePath}.test-backup`;
  fs.renameSync(missingFilePath, recoveryFilePath);
  try {
    const missingListingResponse = await fetch(
      `${baseUrl}/api/storage?search=renamed`,
      { headers: { cookie: owner.cookie } }
    );
    const missingListing = await missingListingResponse.json();
    assert.equal(missingListing.items[0].contentAvailable, false);

    const missingPreview = await fetch(
      `${baseUrl}/api/storage/items/${file.id}/preview`,
      { headers: { cookie: owner.cookie } }
    );
    assert.equal(missingPreview.status, 410);
    assert.match((await missingPreview.json()).error, /STORAGE_DIR/);

    const missingCopy = await fetch(
      `${baseUrl}/api/storage/items/${file.id}/copy`,
      {
        method: "POST",
        headers: { cookie: owner.cookie, "content-type": "application/json" },
        body: JSON.stringify({ name: "missing-copy.txt" })
      }
    );
    assert.equal(missingCopy.status, 410);
  } finally {
    fs.renameSync(recoveryFilePath, missingFilePath);
  }

  assert.equal((await fetch(`${baseUrl}/api/storage/items/${extraFileCopy.id}`, {
    method: "DELETE",
    headers: { cookie: owner.cookie }
  })).status, 204);
  assert.equal((await fetch(`${baseUrl}/api/storage/items/${copiedFile.id}`, {
    method: "DELETE",
    headers: { cookie: owner.cookie }
  })).status, 204);
  const copiedNested = copiedFolderItems.find(item => item.kind === "FOLDER");
  assert.equal((await fetch(`${baseUrl}/api/storage/items/${copiedNested.id}`, {
    method: "DELETE",
    headers: { cookie: owner.cookie }
  })).status, 204);
  assert.equal((await fetch(`${baseUrl}/api/storage/items/${folderCopy.id}`, {
    method: "DELETE",
    headers: { cookie: owner.cookie }
  })).status, 204);
  assert.equal((await fetch(`${baseUrl}/api/storage/items/${file.id}`, {
    method: "DELETE",
    headers: { cookie: owner.cookie }
  })).status, 204);
  assert.equal((await fetch(`${baseUrl}/api/storage/items/${nestedFolder.id}`, {
    method: "DELETE",
    headers: { cookie: owner.cookie }
  })).status, 204);
  assert.equal((await fetch(`${baseUrl}/api/storage/items/${folder.id}`, {
    method: "DELETE",
    headers: { cookie: owner.cookie }
  })).status, 204);

  const rootListing = await fetch(`${baseUrl}/api/storage`, {
    headers: { cookie: owner.cookie }
  });
  assert.equal((await rootListing.json()).usedBytes, 0);

  const accountRow = new Database(dbPath);
  const internalId = accountRow.prepare(
    "SELECT id FROM users WHERE public_id = ?"
  ).get(owner.user.id).id;
  accountRow.close();
  const accountDelete = await fetch(`${baseUrl}/api/account`, {
    method: "DELETE",
    headers: { cookie: owner.cookie, "content-type": "application/json" },
    body: JSON.stringify({
      password: "a-long-valid-password",
      confirmation: owner.user.id
    })
  });
  assert.equal(accountDelete.status, 204);
  assert.equal(fs.existsSync(path.join(storageDir, String(internalId))), false);
});

test("plan catalog, runtime schema, and unavailable device APIs remain truthful", async () => {
  const register = await fetch(`${baseUrl}/api/auth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      email: "plan-catalog@example.com",
      username: "plancatalog",
      password: "a-long-valid-password",
      passwordConfirmation: "a-long-valid-password",
      termsAccepted: true
    })
  });
  assert.equal(register.status, 201);
  const cookie = register.headers.get("set-cookie").split(";")[0];

  const plansResponse = await fetch(`${baseUrl}/api/plans`, {
    headers: { cookie }
  });
  assert.equal(plansResponse.status, 200);
  const catalog = (await plansResponse.json()).plans;
  assert.deepEqual(catalog.map(plan => plan.name), ["FREE", "STANDARD", "PRO"]);
  assert.equal(catalog.find(plan => plan.name === "PRO").maxDevices, 10);
  assert.deepEqual(catalog[0].allowedAndroidVersions, ["13", "14"]);

  const database = new Database(dbPath);
  for (const table of [
    "account_plans",
    "runtime_hosts",
    "runtime_host_credentials",
    "devices",
    "device_assignments",
    "applications",
    "activity_logs",
    "system_settings"
  ]) {
    assert.ok(database.prepare(
      "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?"
    ).get(table), `missing table ${table}`);
  }
  database.close();

  const status = await fetch(`${baseUrl}/api/system/status`, {
    headers: { cookie }
  });
  assert.equal(status.status, 200);
  const systemStatus = await status.json();
  assert.equal(systemStatus.database, "READY");
  assert.equal(systemStatus.runtimeHosts.count, 0);
  assert.equal(systemStatus.devices.count, 0);

  const devices = await fetch(`${baseUrl}/api/devices`, {
    headers: { cookie }
  });
  assert.equal(devices.status, 200);
  const deviceData = await devices.json();
  assert.deepEqual(deviceData.devices, []);
  assert.equal(deviceData.state, "UNAVAILABLE");

  const create = await fetch(`${baseUrl}/api/devices`, {
    method: "POST",
    headers: { cookie, "content-type": "application/json" },
    body: "{}"
  });
  assert.equal(create.status, 501);

  const runtimeHosts = await fetch(`${baseUrl}/api/runtime/hosts`, {
    headers: { cookie }
  });
  assert.equal(runtimeHosts.status, 403);
});

test("admin controls enforce role boundaries and audit privileged changes", async () => {
  async function register(emailAddress, username) {
    const response = await fetch(`${baseUrl}/api/auth/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: emailAddress,
        username,
        password: "a-long-valid-password",
        passwordConfirmation: "a-long-valid-password",
        termsAccepted: true
      })
    });
    assert.equal(response.status, 201);
    return {
      user: (await response.json()).user,
      cookie: response.headers.get("set-cookie").split(";")[0]
    };
  }

  const rootAdmin = await register("root-admin@example.com", "rootadmin");
  const target = await register("managed-user@example.com", "manageduser");
  const regularAdmin = await register("ordinary-admin@example.com", "ordinaryadmin");
  const database = new Database(dbPath);
  database.prepare("UPDATE users SET role = 'SUPER_ADMIN' WHERE public_id = ?")
    .run(rootAdmin.user.id);
  database.prepare("UPDATE users SET role = 'ADMIN' WHERE public_id = ?")
    .run(regularAdmin.user.id);
  database.close();

  assert.equal((await fetch(`${baseUrl}/api/admin/users`, {
    headers: { cookie: target.cookie }
  })).status, 403);

  const usersResponse = await fetch(
    `${baseUrl}/api/admin/users?search=${encodeURIComponent(target.user.id)}`,
    { headers: { cookie: rootAdmin.cookie } }
  );
  assert.equal(usersResponse.status, 200);
  const listedUsers = (await usersResponse.json()).users;
  assert.equal(listedUsers.length, 1);
  assert.equal(listedUsers[0].id, target.user.id);
  assert.equal(Object.hasOwn(listedUsers[0], "password_hash"), false);
  assert.equal(Object.hasOwn(listedUsers[0], "internal_uuid"), false);

  const updated = await fetch(
    `${baseUrl}/api/admin/users/${target.user.id}`,
    {
      method: "PATCH",
      headers: {
        cookie: rootAdmin.cookie,
        "content-type": "application/json"
      },
      body: JSON.stringify({
        plan: "PRO",
        status: "ACTIVE",
        storageQuotaBytes: 4096,
        deviceQuota: 3
      })
    }
  );
  assert.equal(updated.status, 200, await updated.clone().text());
  const managedUser = (await updated.json()).user;
  assert.equal(managedUser.plan, "PRO");
  assert.equal(managedUser.status, "ACTIVE");
  assert.equal(managedUser.storageQuotaBytes, 4096);
  assert.equal(managedUser.deviceQuota, 3);
  const planDefaultUpdate = await fetch(
    `${baseUrl}/api/admin/users/${target.user.id}`,
    {
      method: "PATCH",
      headers: {
        cookie: rootAdmin.cookie,
        "content-type": "application/json"
      },
      body: JSON.stringify({ plan: "STANDARD" })
    }
  );
  assert.equal(planDefaultUpdate.status, 200);
  const planDefaultUser = (await planDefaultUpdate.json()).user;
  assert.equal(planDefaultUser.plan, "STANDARD");
  assert.equal(planDefaultUser.storageQuotaBytes, 10737418240);
  assert.equal(planDefaultUser.deviceQuota, 3);
  const accountNotice = await fetch(`${baseUrl}/api/notifications`, {
    headers: { cookie: target.cookie }
  });
  assert.equal((await accountNotice.json()).notifications[0].type, "ACCOUNT_UPDATED");

  const suspendTarget = await fetch(
    `${baseUrl}/api/admin/users/${target.user.id}`,
    {
      method: "PATCH",
      headers: {
        cookie: rootAdmin.cookie,
        "content-type": "application/json"
      },
      body: JSON.stringify({ status: "SUSPENDED" })
    }
  );
  assert.equal(suspendTarget.status, 200);
  assert.equal((await fetch(`${baseUrl}/api/account`, {
    headers: { cookie: target.cookie }
  })).status, 403);

  const roleEscalation = await fetch(
    `${baseUrl}/api/admin/users/${target.user.id}`,
    {
      method: "PATCH",
      headers: {
        cookie: regularAdmin.cookie,
        "content-type": "application/json"
      },
      body: JSON.stringify({ role: "SUPER_ADMIN" })
    }
  );
  assert.equal(roleEscalation.status, 403);
  const superAdminModification = await fetch(
    `${baseUrl}/api/admin/users/${rootAdmin.user.id}`,
    {
      method: "PATCH",
      headers: {
        cookie: regularAdmin.cookie,
        "content-type": "application/json"
      },
      body: JSON.stringify({ plan: "PRO" })
    }
  );
  assert.equal(superAdminModification.status, 403);

  const selfPromotion = await fetch(
    `${baseUrl}/api/admin/users/${rootAdmin.user.id}`,
    {
      method: "PATCH",
      headers: {
        cookie: rootAdmin.cookie,
        "content-type": "application/json"
      },
      body: JSON.stringify({ role: "SUPER_ADMIN" })
    }
  );
  assert.equal(selfPromotion.status, 400);

  const lastAdminDeletion = await fetch(`${baseUrl}/api/account`, {
    method: "DELETE",
    headers: {
      cookie: rootAdmin.cookie,
      "content-type": "application/json"
    },
    body: JSON.stringify({
      password: "a-long-valid-password",
      confirmation: rootAdmin.user.id
    })
  });
  assert.equal(lastAdminDeletion.status, 409);

  const auditResponse = await fetch(`${baseUrl}/api/admin/audit`, {
    headers: { cookie: rootAdmin.cookie }
  });
  assert.equal(auditResponse.status, 200);
  const events = (await auditResponse.json()).events;
  assert.ok(events.some(event =>
    event.action === "ACCOUNT_UPDATED" &&
    event.actorId === rootAdmin.user.id &&
    event.targetId === target.user.id &&
    event.details.plan === "PRO"
  ));
});

test("expired sessions are rejected and removed", async () => {
  const db = new Database(dbPath);
  db.prepare("UPDATE sessions SET expires_at = ? WHERE token_hash = ?")
    .run(
      Date.now() - 1,
      crypto.createHash("sha256").update(legacyToken).digest("hex")
    );
  db.close();

  const response = await fetch(`${baseUrl}/api/auth/me`, {
    headers: { cookie: `luz_session=${legacyToken}` }
  });
  assert.equal(response.status, 401);

  const check = new Database(dbPath);
  const session = check.prepare(
    "SELECT id FROM sessions WHERE token_hash = ?"
  ).get(crypto.createHash("sha256").update(legacyToken).digest("hex"));
  check.close();
  assert.equal(session, undefined);
});

test("password changes preserve the current session and revoke other sessions", async () => {
  const firstLogin = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      email: "legacy@example.com",
      password: "legacy-password"
    })
  });
  const currentCookie = firstLogin.headers.get("set-cookie").split(";")[0];

  const secondLogin = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      email: "legacy@example.com",
      password: "legacy-password"
    })
  });
  const otherCookie = secondLogin.headers.get("set-cookie").split(";")[0];

  const passwordChange = await fetch(`${baseUrl}/api/account/password`, {
    method: "POST",
    headers: { cookie: currentCookie, "content-type": "application/json" },
    body: JSON.stringify({
      currentPassword: "legacy-password",
      password: "updated-legacy-password",
      passwordConfirmation: "updated-legacy-password"
    })
  });
  assert.equal(passwordChange.status, 200);
  assert.equal(
    (await fetch(`${baseUrl}/api/account`, {
      headers: { cookie: currentCookie }
    })).status,
    200
  );
  assert.equal(
    (await fetch(`${baseUrl}/api/account`, {
      headers: { cookie: otherCookie }
    })).status,
    401
  );
});

test("account deletion requires password and exact public ID confirmation", async () => {
  const registration = await fetch(`${baseUrl}/api/auth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      email: "delete@example.com",
      username: "delete_me",
      password: "delete-account-password",
      passwordConfirmation: "delete-account-password",
      termsAccepted: true
    })
  });
  const { user } = await registration.json();
  const cookie = registration.headers.get("set-cookie").split(";")[0];

  const rejected = await fetch(`${baseUrl}/api/account`, {
    method: "DELETE",
    headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify({
      password: "delete-account-password",
      confirmation: "wrong"
    })
  });
  assert.equal(rejected.status, 400);

  const deleted = await fetch(`${baseUrl}/api/account`, {
    method: "DELETE",
    headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify({
      password: "delete-account-password",
      confirmation: user.id
    })
  });
  assert.equal(deleted.status, 204);
  assert.equal(
    (await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: "delete@example.com",
        password: "delete-account-password"
      })
    })).status,
    401
  );
});

test("duplicate email is rejected without issuing another session", async () => {
  const response = await fetch(`${baseUrl}/api/auth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      email: "PERSON@example.com",
      username: "another",
      password: "a-long-valid-password",
      passwordConfirmation: "a-long-valid-password",
      termsAccepted: true
    })
  });
  assert.equal(response.status, 409);
  assert.equal(response.headers.get("set-cookie"), null);
});

test("registration rejects duplicate usernames and missing consent", async () => {
  const duplicateUsername = await fetch(`${baseUrl}/api/auth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      email: "different@example.com",
      username: "PERSON",
      password: "a-long-valid-password",
      passwordConfirmation: "a-long-valid-password",
      termsAccepted: true
    })
  });
  assert.equal(duplicateUsername.status, 409);

  const missingConsent = await fetch(`${baseUrl}/api/auth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      email: "third@example.com",
      username: "third",
      password: "a-long-valid-password",
      passwordConfirmation: "a-long-valid-password",
      termsAccepted: false
    })
  });
  assert.equal(missingConsent.status, 400);
});
