"use strict";

const $ = id => document.getElementById(id);
const configuredApiBaseUrl = window.LUZ_CONFIG?.apiBaseUrl;
const apiBaseUrl = typeof configuredApiBaseUrl === "string"
  ? configuredApiBaseUrl.trim().replace(/\/+$/, "")
  : "";
const apiUrl = path => `${apiBaseUrl}${path}`;
const hostedOnGitHubPages = location.hostname.endsWith(".github.io");
let backendReachable = false;
const previewableTypes = new Set([
  "application/json",
  "image/gif",
  "image/jpeg",
  "image/png",
  "image/webp",
  "text/plain"
]);
let mode = "login";
let resetToken = "";
let previewObjectUrl = null;
let currentFolderId = null;
let folderPath = [];
let currentStorageSearch = "";
let currentStorageOffset = 0;
const storagePageSize = 50;
let currentUserRole = "USER";
let currentUserPublicId = "";

async function checkBackend() {
  if (!apiBaseUrl && hostedOnGitHubPages) {
    $("backendStatus").textContent =
      "Backend not configured. Set a trusted HTTPS API URL to enable accounts and storage.";
    $("backendStatus").classList.add("unavailable");
    $("submit").disabled = true;
    $("forgotLink").disabled = true;
    return false;
  }
  if (apiBaseUrl) {
    try {
      const configuredUrl = new URL(apiBaseUrl);
      if (
        !["http:", "https:"].includes(configuredUrl.protocol) ||
        configuredUrl.username ||
        configuredUrl.password ||
        configuredUrl.search ||
        configuredUrl.hash ||
        (location.protocol === "https:" && configuredUrl.protocol !== "https:")
      ) {
        throw new Error("API URL must be a safe HTTP(S) origin without credentials, query, or fragment.");
      }
    } catch (error) {
      $("backendStatus").textContent = `Backend configuration error: ${error.message}`;
      $("backendStatus").classList.add("unavailable");
      $("submit").disabled = true;
      $("forgotLink").disabled = true;
      return false;
    }
  }
  try {
    const response = await fetch(apiUrl("/api/health"), {
      credentials: "include",
      cache: "no-store"
    });
    if (!response.ok) throw new Error(`Health check returned HTTP ${response.status}.`);
    const health = await response.json();
    if (health.ok !== true) throw new Error("Backend health check did not confirm readiness.");
    backendReachable = true;
    const remoteApi =
      new URL(apiUrl("/api/health"), location.href).origin !== location.origin;
    $("backendStatus").textContent =
      `Backend connected · database ${health.database || "status unknown"}. ${
        remoteApi
          ? "Cross-site login also requires compatible CORS, SameSite cookies, and browser third-party-cookie support."
          : "Android runtime is reported separately."
      }`;
    $("backendStatus").classList.remove("unavailable");
    $("submit").disabled = false;
    $("forgotLink").disabled = false;
    return true;
  } catch (error) {
    $("backendStatus").textContent =
      `Backend unavailable: ${error.message} Check API URL, CORS, and cookie configuration.`;
    $("backendStatus").classList.add("unavailable");
    $("submit").disabled = true;
    $("forgotLink").disabled = true;
    return false;
  }
}

function setMode(value) {
  mode = value;
  $("heading").textContent = value === "login" ? "Đăng nhập" : "Tạo tài khoản";
  $("submit").textContent = value === "login" ? "Đăng nhập" : "Đăng ký";
  $("loginTab").classList.toggle("active", value === "login");
  $("registerTab").classList.toggle("active", value === "register");
  $("password").autocomplete = value === "login" ? "current-password" : "new-password";
  $("usernameField").hidden = value !== "register";
  $("confirmationField").hidden = value !== "register";
  $("username").required = value === "register";
  $("passwordConfirmation").required = value === "register";
  $("termsAccepted").required = value === "register";
  if (value === "login") {
    $("username").value = "";
    $("passwordConfirmation").value = "";
    $("termsAccepted").checked = false;
  }
  $("message").textContent = "";
}

async function api(url, body, method, options = {}) {
  if (!backendReachable) {
    throw new Error("Backend is not connected. Account and storage actions are unavailable.");
  }
  const response = await fetch(apiUrl(url), {
    method: method || (body ? "POST" : "GET"),
    headers: body ? { "Content-Type": "application/json" } : {},
    credentials: "include",
    body: body ? JSON.stringify(body) : undefined,
    signal: options.signal
  });
  if (response.status === 204) return {};
  const data = await response.json().catch(() => ({
    error: "Phản hồi máy chủ không hợp lệ."
  }));
  if (!response.ok) {
    throw Object.assign(new Error(data.error || "Yêu cầu thất bại."), {
      status: response.status
    });
  }
  return data;
}

function showUser(user) {
  $("authCard").style.display = "none";
  $("userCard").style.display = "block";
  $("account").textContent = `ID ${user.id} · @${user.username} · ${user.email}`;
  $("userStatus").textContent = user.emailVerified
    ? "Email đã xác minh."
    : "Email chưa xác minh. Hãy kiểm tra hộp thư.";
  $("resendVerification").hidden = Boolean(user.emailVerified);
  loadDashboard();
  loadDevices();
  loadStorage();
  loadNotifications();
  loadAccount();
  loadSessions();
  loadHistory();
}

function formatBytes(bytes) {
  if (bytes === 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
}

async function previewFile(item) {
  try {
    const response = await fetch(
      apiUrl(`/api/storage/items/${encodeURIComponent(item.id)}/preview`),
      { credentials: "include" }
    );
    const data = response.ok ? null : await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(data.error || "Unable to preview this file.");
    }
    const blob = await response.blob();
    const mimeType = response.headers.get("content-type")
      .split(";")[0].trim().toLowerCase();
    const image = $("previewImage");
    const text = $("previewText");
    image.hidden = true;
    image.removeAttribute("src");
    text.hidden = true;
    text.textContent = "";
    $("previewTitle").textContent = item.name;
    if (previewObjectUrl) URL.revokeObjectURL(previewObjectUrl);
    previewObjectUrl = null;
    if (mimeType.startsWith("image/")) {
      previewObjectUrl = URL.createObjectURL(blob);
      image.src = previewObjectUrl;
      image.alt = item.name;
      image.hidden = false;
    } else if (mimeType === "text/plain" || mimeType === "application/json") {
      text.textContent = await blob.text();
      text.hidden = false;
    } else {
      throw new Error("The server returned an unsupported preview type.");
    }
    $("previewDialog").showModal();
    $("storageMessage").textContent = "";
  } catch (error) {
    $("storageMessage").textContent = error.message;
  }
}

function clearPreview() {
  if (previewObjectUrl) URL.revokeObjectURL(previewObjectUrl);
  previewObjectUrl = null;
  $("previewImage").removeAttribute("src");
  $("previewText").textContent = "";
}

async function loadDashboard() {
  const activity = $("recentActivity");
  try {
    const dashboard = await api("/api/dashboard");
    $("planValue").textContent = `${dashboard.account.plan} · ${dashboard.account.role}`;
    $("phoneState").textContent = "Unavailable";
    $("phoneDetail").textContent = dashboard.cloudPhones.reason;
    $("runtimeState").textContent = "Not configured";
    $("runtimeDetail").textContent = dashboard.runtimeHost.reason;
    $("storageState").textContent = "Ready";
    $("storageDetail").textContent =
      `${formatBytes(dashboard.storage.usedBytes)} used · ${formatBytes(dashboard.storage.quotaBytes)} quota`;
    activity.replaceChildren();
    if (dashboard.recentActivity.length === 0) {
      const empty = document.createElement("li");
      empty.textContent = "No recent activity.";
      activity.append(empty);
      return;
    }
    for (const entry of dashboard.recentActivity) {
      const row = document.createElement("li");
      row.textContent =
        `${entry.type === "LOGIN_SUCCEEDED" ? "Successful login" : "Failed login"} · ${new Date(entry.createdAt).toLocaleString()} · ${entry.userAgent || "Unknown client"}`;
      activity.append(row);
    }
  } catch (error) {
    $("phoneState").textContent = "Status unavailable";
    $("phoneDetail").textContent = error.message;
    $("runtimeState").textContent = "Status unavailable";
    $("runtimeDetail").textContent = error.message;
    $("storageState").textContent = "Status unavailable";
    $("storageDetail").textContent = error.message;
    const row = document.createElement("li");
    row.textContent = error.message;
    activity.replaceChildren(row);
  }
}

async function loadDevices() {
  const list = $("deviceList");
  try {
    const result = await api("/api/devices");
    $("deviceStatus").textContent = result.state === "UNAVAILABLE"
      ? result.reason
      : `${result.devices.length} device(s)`;
    list.replaceChildren();
    if (!result.devices.length) {
      const empty = document.createElement("li");
      empty.textContent = result.state === "UNAVAILABLE"
        ? "No device service is available. No devices are simulated."
        : "No Cloud Phones have been provisioned.";
      list.append(empty);
      return;
    }
    for (const device of result.devices) {
      const row = document.createElement("li");
      row.textContent =
        `${device.name} · Android ${device.androidVersion || "version unavailable"} · ${device.status}`;
      list.append(row);
    }
  } catch (error) {
    $("deviceStatus").textContent = error.message;
    list.replaceChildren();
  }
}

async function loadStorage(search = currentStorageSearch, offset = currentStorageOffset) {
  currentStorageSearch = search;
  currentStorageOffset = offset;
  const params = new URLSearchParams();
  if (search) params.set("search", search);
  else if (currentFolderId) params.set("parentId", currentFolderId);
  params.set("limit", String(storagePageSize));
  params.set("offset", String(offset));
  const suffix = `?${params}`;
  try {
    const result = await api(`/api/storage${suffix}`);
    if (offset > 0 && offset >= result.totalItems) {
      const lastOffset = result.totalItems === 0
        ? 0
        : Math.floor((result.totalItems - 1) / result.limit) * result.limit;
      if (lastOffset !== offset) return loadStorage(search, lastOffset);
    }
    $("storageSummary").textContent =
      `${formatBytes(result.usedBytes)} used of ${formatBytes(result.quotaBytes)}.`;
    const breadcrumb = $("storageBreadcrumb");
    breadcrumb.replaceChildren();
    const root = document.createElement("button");
    root.type = "button";
    root.textContent = search ? "Search results" : "My files";
    root.onclick = () => {
      currentFolderId = null;
      folderPath = [];
      $("storageSearch").value = "";
      loadStorage("", 0);
    };
    breadcrumb.append(root);
    if (!search) {
      for (const [index, folder] of folderPath.entries()) {
        const separator = document.createElement("span");
        separator.textContent = "/";
        breadcrumb.append(separator);
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = folder.name;
        button.onclick = () => {
          folderPath = folderPath.slice(0, index + 1);
          currentFolderId = folder.id;
          loadStorage("", 0);
        };
        breadcrumb.append(button);
      }
    }

    const list = $("storageItems");
    list.replaceChildren();
    if (result.items.length === 0) {
      const empty = document.createElement("li");
      empty.textContent = search ? "No matching files or folders." : "This folder is empty.";
      list.append(empty);
    }
    for (const item of result.items) {
      const row = document.createElement("li");
      const detail = document.createElement("span");
      detail.textContent = item.kind === "FILE"
        ? `${item.name} · ${formatBytes(item.sizeBytes)}`
        : `${item.name} · Folder`;
      row.append(detail);
      if (item.kind === "FOLDER") {
        const open = document.createElement("button");
        open.type = "button";
        open.textContent = "Open";
        open.onclick = () => {
          currentFolderId = item.id;
          folderPath.push({ id: item.id, name: item.name });
          $("storageSearch").value = "";
          loadStorage("", 0);
        };
        row.append(open);
      } else {
        const contentAvailable = item.contentAvailable !== false;
        if (contentAvailable) {
          const download = document.createElement("a");
          download.href = apiUrl(`/api/storage/items/${encodeURIComponent(item.id)}/download`);
          download.textContent = "Download";
          row.append(download);
        } else {
          const unavailable = document.createElement("span");
          unavailable.textContent = "Nội dung tệp không có trên ổ lưu trữ";
          unavailable.setAttribute("role", "status");
          row.append(unavailable);
        }
        if (contentAvailable && previewableTypes.has(item.mimeType)) {
          const preview = document.createElement("button");
          preview.type = "button";
          preview.textContent = "Preview";
          preview.onclick = () => previewFile(item);
          row.append(preview);
        }
      }
      const copy = document.createElement("button");
      copy.type = "button";
      copy.textContent = "Copy";
      copy.disabled = item.kind === "FILE" && item.contentAvailable === false;
      if (copy.disabled) {
        copy.title = "Không thể sao chép vì nội dung tệp không còn trong ổ lưu trữ.";
      }
      copy.onclick = async () => {
        try {
          await api(`/api/storage/items/${encodeURIComponent(item.id)}/copy`, {});
          await loadStorage(search, currentStorageOffset);
          await loadDashboard();
        } catch (error) {
          $("storageMessage").textContent = error.message;
        }
      };
      row.append(copy);
      const destinations = [
        { id: "", name: "My files" },
        ...folderPath.map(folder => ({ id: folder.id, name: folder.name })),
        ...result.items
          .filter(entry => entry.kind === "FOLDER")
          .map(folder => ({ id: folder.id, name: folder.name }))
      ];
      const destinationSelect = document.createElement("select");
      destinationSelect.setAttribute("aria-label", `Move ${item.name} to`);
      const addedDestinations = new Set();
      for (const destination of destinations) {
        if (addedDestinations.has(destination.id)) continue;
        addedDestinations.add(destination.id);
        const option = document.createElement("option");
        option.value = destination.id;
        option.textContent = destination.id
          ? `${destination.name} · ${destination.id.slice(0, 8)}`
          : destination.name;
        destinationSelect.append(option);
      }
      destinationSelect.value = item.parentId || "";
      const move = document.createElement("button");
      move.type = "button";
      move.textContent = "Move";
      move.onclick = async () => {
        try {
          await api(`/api/storage/items/${encodeURIComponent(item.id)}`, {
            parentId: destinationSelect.value || null
          }, "PATCH");
          $("storageMessage").textContent = "";
          await loadStorage(search, currentStorageOffset);
          await loadDashboard();
        } catch (error) {
          $("storageMessage").textContent = error.message;
        }
      };
      row.append(destinationSelect, move);
      const rename = document.createElement("button");
      rename.type = "button";
      rename.textContent = "Rename";
      rename.onclick = async () => {
        const name = window.prompt("New name", item.name);
        if (name === null || name.trim() === item.name) return;
        try {
          await api(`/api/storage/items/${encodeURIComponent(item.id)}`, { name }, "PATCH");
          await loadStorage(search, currentStorageOffset);
        } catch (error) {
          $("storageMessage").textContent = error.message;
        }
      };
      row.append(rename);
      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = "Delete";
      remove.onclick = async () => {
        if (!window.confirm(`Delete "${item.name}"?`)) return;
        try {
          await api(`/api/storage/items/${encodeURIComponent(item.id)}`, {}, "DELETE");
          $("storageMessage").textContent = "";
          await loadStorage(search, currentStorageOffset);
          await loadDashboard();
        } catch (error) {
          $("storageMessage").textContent = error.message;
        }
      };
      row.append(remove);
      list.append(row);
    }

    const pagination = $("storagePagination");
    pagination.replaceChildren();
    pagination.hidden = result.totalItems <= result.limit;
    if (!pagination.hidden) {
      const range = document.createElement("span");
      range.textContent =
        `Showing ${offset + 1}-${Math.min(offset + result.items.length, result.totalItems)} of ${result.totalItems}`;
      const previous = document.createElement("button");
      previous.type = "button";
      previous.textContent = "Previous";
      previous.disabled = offset === 0;
      previous.onclick = () =>
        loadStorage(search, Math.max(0, offset - result.limit));
      const next = document.createElement("button");
      next.type = "button";
      next.textContent = "Next";
      next.disabled = offset + result.items.length >= result.totalItems;
      next.onclick = () => loadStorage(search, offset + result.limit);
      pagination.append(range, previous, next);
    }
  } catch (error) {
    $("storageSummary").textContent = error.message;
    $("storageItems").replaceChildren();
    $("storagePagination").replaceChildren();
    $("storagePagination").hidden = true;
  }
}

function applyTheme(theme) {
  const effectiveTheme = theme === "system"
    ? (window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark")
    : theme;
  document.documentElement.dataset.theme = effectiveTheme;
}

async function loadAccount() {
  try {
    const { user } = await api("/api/account");
    currentUserRole = user.role;
    currentUserPublicId = user.id;
    $("displayName").value = user.displayName;
    $("language").value = user.language;
    $("theme").value = user.theme;
    applyTheme(user.theme);
    $("notificationsEnabled").checked = user.notificationsEnabled;
    $("planValue").textContent = `${user.plan} · ${user.role}`;
    const isAdmin = ["ADMIN", "SUPER_ADMIN"].includes(user.role);
    $("adminNav").hidden = !isAdmin;
    $("admin-center").hidden = !isAdmin;
    if (isAdmin) loadAdmin();
    $("account").textContent =
      `ID ${user.id} · @${user.username} · ${user.email}`;
    $("userStatus").textContent = user.emailVerified
      ? "Email đã xác minh."
      : "Email chưa xác minh. Hãy kiểm tra hộp thư.";
    $("resendVerification").hidden = Boolean(user.emailVerified);
  } catch (error) {
    $("userStatus").textContent = error.message;
  }
}

async function loadAdmin(search = "") {
  try {
    const params = new URLSearchParams();
    if (search) params.set("search", search);
    const query = params.toString();
    const { users } = await api(`/api/admin/users${query ? `?${query}` : ""}`);
    const list = $("adminUsers");
    list.replaceChildren();
    if (!users.length) {
      const empty = document.createElement("li");
      empty.textContent = "No matching accounts.";
      list.append(empty);
    }
    for (const user of users) {
      const row = document.createElement("li");
      const summary = document.createElement("span");
      summary.textContent =
        `${user.id} · @${user.username} · ${user.email} · ${user.status}`;
      row.append(summary);
      const editor = document.createElement("div");
      editor.className = "adminEditor";
      const plan = document.createElement("select");
      plan.setAttribute("aria-label", `Plan for ${user.username}`);
      for (const value of ["FREE", "STANDARD", "PRO"]) {
        const option = document.createElement("option");
        option.value = value;
        option.textContent = value;
        plan.append(option);
      }
      plan.value = user.plan;
      const status = document.createElement("select");
      status.setAttribute("aria-label", `Status for ${user.username}`);
      for (const value of ["ACTIVE", "SUSPENDED"]) {
        const option = document.createElement("option");
        option.value = value;
        option.textContent = value;
        status.append(option);
      }
      status.value = user.status;
      const role = document.createElement("select");
      role.setAttribute("aria-label", `Role for ${user.username}`);
      for (const value of ["USER", "ADMIN", "SUPER_ADMIN"]) {
        const option = document.createElement("option");
        option.value = value;
        option.textContent = value;
        role.append(option);
      }
      role.value = user.role;
      role.disabled =
        currentUserRole !== "SUPER_ADMIN" || user.id === currentUserPublicId;
      status.disabled = user.id === currentUserPublicId;
      const storageQuota = document.createElement("input");
      storageQuota.type = "number";
      storageQuota.min = "0";
      storageQuota.step = "1";
      storageQuota.value = String(user.storageQuotaBytes);
      storageQuota.setAttribute("aria-label", `Storage quota bytes for ${user.username}`);
      const deviceQuota = document.createElement("input");
      deviceQuota.type = "number";
      deviceQuota.min = "0";
      deviceQuota.step = "1";
      deviceQuota.value = String(user.deviceQuota);
      deviceQuota.setAttribute("aria-label", `Device quota for ${user.username}`);
      const save = document.createElement("button");
      save.type = "button";
      save.textContent = "Save";
      save.onclick = async () => {
        const changes = {
          plan: plan.value,
          status: status.value,
          storageQuotaBytes: Number(storageQuota.value),
          deviceQuota: Number(deviceQuota.value)
        };
        if (
          currentUserRole === "SUPER_ADMIN" &&
          user.id !== currentUserPublicId
        ) {
          changes.role = role.value;
        }
        save.disabled = true;
        try {
          await api(`/api/admin/users/${encodeURIComponent(user.id)}`, changes, "PATCH");
          $("adminMessage").textContent = "Account updated.";
          await loadAdmin($("adminSearch").value.trim());
        } catch (error) {
          $("adminMessage").textContent = error.message;
        } finally {
          save.disabled = false;
        }
      };
      editor.append(plan, status, role, storageQuota, deviceQuota, save);
      row.append(editor);
      list.append(row);
    }

    const { events } = await api("/api/admin/audit");
    const audit = $("adminAudit");
    audit.replaceChildren();
    for (const event of events) {
      const row = document.createElement("li");
      row.textContent =
        `${event.action} · ${event.actorId} → ${event.targetId || "—"} · ${new Date(event.createdAt).toLocaleString()} · ${JSON.stringify(event.details)}`;
      audit.append(row);
    }
    if (!events.length) {
      const empty = document.createElement("li");
      empty.textContent = "No privileged changes recorded yet.";
      audit.append(empty);
    }
  } catch (error) {
    $("adminMessage").textContent = error.message;
  }
}

async function loadNotifications() {
  try {
    const result = await api("/api/notifications");
    const badge = $("notificationBadge");
    badge.textContent = String(result.unreadCount);
    badge.hidden = result.unreadCount === 0;
    const list = $("notificationsList");
    list.replaceChildren();
    if (!result.notifications.length) {
      const empty = document.createElement("li");
      empty.textContent = "You have no notifications.";
      list.append(empty);
    }
    for (const notification of result.notifications) {
      const row = document.createElement("li");
      const message = document.createElement("span");
      message.textContent =
        `${notification.readAt ? "" : "New · "}${notification.title} — ${notification.message} · ${new Date(notification.createdAt).toLocaleString()}`;
      row.append(message);
      if (!notification.readAt) {
        const markRead = document.createElement("button");
        markRead.type = "button";
        markRead.textContent = "Mark read";
        markRead.onclick = async () => {
          try {
            await api(
              `/api/notifications/${encodeURIComponent(notification.id)}/read`,
              {},
              "PATCH"
            );
            await loadNotifications();
          } catch (error) {
            message.textContent = error.message;
          }
        };
        row.append(markRead);
      }
      list.append(row);
    }
  } catch (error) {
    const row = document.createElement("li");
    row.textContent = error.message;
    $("notificationsList").replaceChildren(row);
  }
}

async function loadSessions() {
  try {
    const { sessions } = await api("/api/auth/sessions");
    const list = $("sessionsList");
    list.replaceChildren();
    for (const session of sessions) {
      const row = document.createElement("li");
      const detail = document.createElement("span");
      detail.textContent = `${session.current ? "This browser" : "Other session"} · Expires ${new Date(session.expiresAt).toLocaleString()}`;
      row.append(detail);
      if (!session.current) {
        const revoke = document.createElement("button");
        revoke.type = "button";
        revoke.textContent = "Revoke";
        revoke.onclick = async () => {
          try {
            await api(`/api/auth/sessions/${session.id}`, {}, "DELETE");
            await loadSessions();
          } catch (error) {
            $("sessionsMessage").textContent = error.message;
          }
        };
        row.append(revoke);
      }
      list.append(row);
    }
    $("sessionsMessage").textContent = sessions.length
      ? ""
      : "No active sessions.";
  } catch (error) {
    $("sessionsMessage").textContent = error.message;
  }
}

async function loadHistory() {
  try {
    const { history } = await api("/api/auth/login-history");
    const list = $("historyList");
    list.replaceChildren();
    for (const entry of history) {
      const row = document.createElement("li");
      row.textContent = `${entry.success ? "Successful login" : "Failed login"} · ${new Date(entry.createdAt).toLocaleString()} · ${entry.userAgent || "Unknown client"}`;
      list.append(row);
    }
    if (!history.length) {
      const empty = document.createElement("li");
      empty.textContent = "No login history yet.";
      list.append(empty);
    }
  } catch (error) {
    const row = document.createElement("li");
    row.textContent = error.message;
    $("historyList").replaceChildren(row);
  }
}

async function checkSession() {
  try {
    const data = await api("/api/auth/me");
    showUser(data.user);
  } catch (error) {
    if (error.status !== 401) $("message").textContent = error.message;
  }
}

$("loginTab").onclick = () => setMode("login");
$("registerTab").onclick = () => setMode("register");
$("previewClose").onclick = () => $("previewDialog").close();
$("previewDialog").addEventListener("close", clearPreview);
$("createFolderForm").onsubmit = async event => {
  event.preventDefault();
  $("folderSubmit").disabled = true;
  try {
    await api("/api/storage/folders", {
      name: $("folderName").value,
      parentId: currentFolderId
    });
    $("folderName").value = "";
    $("storageMessage").textContent = "";
    await loadStorage();
  } catch (error) {
    $("storageMessage").textContent = error.message;
  } finally {
    $("folderSubmit").disabled = false;
  }
};
$("uploadForm").onsubmit = event => {
  event.preventDefault();
  const file = $("storageFile").files[0];
  if (!file) return;
  const params = new URLSearchParams({ name: file.name });
  if (currentFolderId) params.set("parentId", currentFolderId);
  const request = new XMLHttpRequest();
  request.open("POST", apiUrl(`/api/storage/files?${params}`));
  request.withCredentials = true;
  request.setRequestHeader("Content-Type", "application/octet-stream");
  request.setRequestHeader("X-File-Type", file.type || "application/octet-stream");
  $("uploadSubmit").disabled = true;
  $("storageProgress").hidden = false;
  $("storageProgress").value = 0;
  $("storageMessage").textContent = "Uploading...";
  request.upload.onprogress = event => {
    if (event.lengthComputable) {
      $("storageProgress").value = Math.round(event.loaded / event.total * 100);
    }
  };
  request.onload = async () => {
    let data;
    try {
      data = JSON.parse(request.responseText);
    } catch {
      data = { error: "Server returned an invalid response." };
    }
    if (request.status < 200 || request.status >= 300) {
      $("storageMessage").textContent = data.error || "Upload failed.";
    } else {
      $("storageMessage").textContent = "";
      $("uploadForm").reset();
      await loadStorage();
      await loadDashboard();
    }
    $("uploadSubmit").disabled = false;
    $("storageProgress").hidden = true;
  };
  request.onerror = () => {
    $("storageMessage").textContent = "Network error during upload.";
    $("uploadSubmit").disabled = false;
    $("storageProgress").hidden = true;
  };
  request.send(file);
};
$("storageSearchForm").onsubmit = event => {
  event.preventDefault();
  loadStorage($("storageSearch").value.trim(), 0);
};
$("adminSearchForm").onsubmit = event => {
  event.preventDefault();
  loadAdmin($("adminSearch").value.trim());
};
$("markAllNotifications").onclick = async () => {
  try {
    await api("/api/notifications/read-all", {});
    await loadNotifications();
  } catch (error) {
    $("notificationsList").textContent = error.message;
  }
};
$("form").onsubmit = async event => {
  event.preventDefault();
  const registering = mode === "register";
  $("submit").disabled = true;
  $("message").textContent = "Đang xử lý...";
  try {
    const data = await api(`/api/auth/${mode}`, {
      email: $("email").value,
      password: $("password").value,
      ...(registering ? {
        username: $("username").value,
        passwordConfirmation: $("passwordConfirmation").value,
        termsAccepted: $("termsAccepted").checked
      } : {})
    }, undefined, registering
      ? { signal: AbortSignal.timeout(15_000) }
      : {});
    showUser(data.user);
    if (data.emailVerificationMessage) {
      $("userStatus").textContent = data.emailVerificationMessage;
    } else if (data.emailVerification === "sent") {
      $("userStatus").textContent =
        "Email xác minh đã được gửi. Hãy kiểm tra hộp thư.";
    }
  } catch (error) {
    $("message").textContent = registering &&
      ["TimeoutError", "AbortError"].includes(error.name)
      ? "Không nhận được phản hồi đăng ký đúng hạn. Tài khoản có thể đã được tạo; hãy thử đăng nhập trước khi gửi đăng ký lại."
      : error.message;
  } finally {
    $("submit").disabled = false;
  }
};
$("profileForm").onsubmit = async event => {
  event.preventDefault();
  $("profileSubmit").disabled = true;
  $("profileMessage").textContent = "Saving...";
  try {
    await api("/api/account/profile", {
      displayName: $("displayName").value,
      language: $("language").value,
      theme: $("theme").value,
      notificationsEnabled: $("notificationsEnabled").checked
    }, "PATCH");
    applyTheme($("theme").value);
    $("profileMessage").textContent = "Preferences saved.";
  } catch (error) {
    $("profileMessage").textContent = error.message;
  } finally {
    $("profileSubmit").disabled = false;
  }
};
window.matchMedia("(prefers-color-scheme: light)").addEventListener("change", () => {
  if ($("theme").value === "system") applyTheme("system");
});
$("passwordForm").onsubmit = async event => {
  event.preventDefault();
  $("passwordSubmit").disabled = true;
  $("passwordMessage").textContent = "Updating password...";
  try {
    await api("/api/account/password", {
      currentPassword: $("currentPassword").value,
      password: $("newPassword").value,
      passwordConfirmation: $("newPasswordConfirmation").value
    });
    $("passwordMessage").textContent = "Password updated. Other sessions were revoked.";
    $("passwordForm").reset();
    await loadSessions();
  } catch (error) {
    $("passwordMessage").textContent = error.message;
  } finally {
    $("passwordSubmit").disabled = false;
  }
};
$("deleteForm").onsubmit = async event => {
  event.preventDefault();
  if (!window.confirm("This permanently deletes your account and cannot be undone. Continue?")) {
    return;
  }
  $("deleteSubmit").disabled = true;
  $("deleteMessage").textContent = "Deleting account...";
  try {
    await api("/api/account", {
      password: $("deletePassword").value,
      confirmation: $("deleteConfirmation").value
    }, "DELETE");
    $("userCard").style.display = "none";
    $("authCard").style.display = "block";
    $("message").textContent = "Account deleted.";
  } catch (error) {
    $("deleteMessage").textContent = error.message;
  } finally {
    $("deleteSubmit").disabled = false;
  }
};

$("forgotLink").onclick = () => {
  $("authCard").hidden = true;
  $("forgotCard").hidden = false;
  $("forgotMessage").textContent = "";
};
$("backToLogin").onclick = () => {
  $("forgotCard").hidden = true;
  $("authCard").hidden = false;
};
$("forgotForm").onsubmit = async event => {
  event.preventDefault();
  $("forgotSubmit").disabled = true;
  $("forgotMessage").textContent = "Đang xử lý...";
  try {
    const result = await api("/api/auth/forgot-password", {
      email: $("forgotEmail").value
    });
    $("forgotMessage").textContent = result.message;
  } catch (error) {
    $("forgotMessage").textContent = error.message;
  } finally {
    $("forgotSubmit").disabled = false;
  }
};
$("resetForm").onsubmit = async event => {
  event.preventDefault();
  $("resetSubmit").disabled = true;
  $("resetMessage").textContent = "Đang xử lý...";
  try {
    await api("/api/auth/reset-password", {
      token: resetToken,
      password: $("resetPassword").value,
      passwordConfirmation: $("resetConfirmation").value
    });
    $("resetMessage").textContent = "Mật khẩu đã được cập nhật. Hãy đăng nhập lại.";
    resetToken = "";
  } catch (error) {
    $("resetMessage").textContent = error.message;
  } finally {
    $("resetSubmit").disabled = false;
  }
};
$("resendVerification").onclick = async () => {
  try {
    await api("/api/auth/verify-email/resend", {});
    $("userStatus").textContent = "Email xác minh đã được gửi.";
  } catch (error) {
    $("userStatus").textContent = error.message;
  }
};
$("logout").onclick = async () => {
  try {
    await api("/api/auth/logout", {});
    $("userCard").style.display = "none";
    $("authCard").style.display = "block";
    $("password").value = "";
    setMode("login");
  } catch (error) {
    $("userStatus").textContent = error.message;
  }
};

async function boot() {
  const hasBackend = await checkBackend();
  const [action, token] = location.hash.slice(1).split("=", 2);
  if (action && token) {
    history.replaceState(null, "", location.pathname + location.search);
    if (action === "reset-password") {
      resetToken = token;
      $("authCard").hidden = true;
      $("resetCard").hidden = false;
      if (!hasBackend) {
        $("resetMessage").textContent =
          "Password reset is unavailable because the backend is not connected.";
        $("resetSubmit").disabled = true;
      }
      return;
    }
    if (action === "verify-email") {
      try {
        await api("/api/auth/verify-email", { token });
        $("message").textContent = "Email đã được xác minh. Hãy đăng nhập.";
      } catch (error) {
        $("message").textContent = error.message;
      }
    }
  }
  if (hasBackend) await checkSession();
}

boot();
