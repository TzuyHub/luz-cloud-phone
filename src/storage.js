"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const db = require("./db");
const notifications = require("./notifications");

const storageRoot = path.resolve(
  process.env.STORAGE_DIR || path.join(__dirname, "..", "data", "storage")
);
const previewTypes = new Set([
  "application/json",
  "image/gif",
  "image/jpeg",
  "image/png",
  "image/webp",
  "text/plain"
]);
fs.mkdirSync(storageRoot, { recursive: true, mode: 0o700 });

function storageError(code, message) {
  return Object.assign(new Error(message), { code });
}

function validateName(value) {
  if (typeof value !== "string") {
    throw storageError("INVALID_NAME", "Name must be 1-255 characters without path separators.");
  }
  const name = value.trim();
  if (
    !name ||
    name.length > 255 ||
    name === "." ||
    name === ".." ||
    /[/\\\0-\x1f\x7f]/.test(name)
  ) {
    throw storageError("INVALID_NAME", "Name must be 1-255 characters without path separators.");
  }
  return name;
}

function requireFolder(userId, folderId) {
  if (folderId === undefined || folderId === null || folderId === "") return null;
  if (typeof folderId !== "string" || !/^[0-9a-f-]{36}$/i.test(folderId)) {
    throw storageError("INVALID_FOLDER", "Folder ID is invalid.");
  }
  const folder = db.prepare(`
    SELECT id FROM storage_items
    WHERE id = ? AND user_id = ? AND kind = 'FOLDER'
  `).get(folderId, userId);
  if (!folder) throw storageError("NOT_FOUND", "Folder not found.");
  return folder.id;
}

function objectPath(userId, objectKey) {
  if (!/^[0-9a-f-]{36}$/i.test(objectKey)) {
    throw storageError("INVALID_OBJECT_KEY", "Stored file reference is invalid.");
  }
  const userRoot = path.join(storageRoot, String(userId));
  const result = path.resolve(userRoot, objectKey);
  if (!result.startsWith(`${userRoot}${path.sep}`)) {
    throw storageError("INVALID_OBJECT_KEY", "Stored file reference is invalid.");
  }
  return result;
}

function missingObject(userId, itemId) {
  console.error(JSON.stringify({
    event: "storage_object_missing",
    userId,
    itemId
  }));
  return storageError(
    "OBJECT_MISSING",
    "Nội dung tệp không có trong thư mục lưu trữ hiện tại. Metadata được giữ nguyên; kiểm tra STORAGE_DIR hoặc khôi phục tệp từ bản sao lưu."
  );
}

function itemById(userId, itemId) {
  const item = db.prepare(`
    SELECT id, parent_id AS parentId, name, kind, mime_type AS mimeType,
      size_bytes AS sizeBytes, created_at AS createdAt,
      updated_at AS updatedAt, object_key AS objectKey
    FROM storage_items
    WHERE id = ? AND user_id = ?
  `).get(itemId, userId);
  if (!item) throw storageError("NOT_FOUND", "Storage item not found.");
  return item;
}

function publicItem(item) {
  const { objectKey, ...safeItem } = item;
  return safeItem;
}

function list(userId, { parentId, search, limit = 100, offset = 0 }) {
  if (search !== undefined && typeof search !== "string") {
    throw storageError("INVALID_SEARCH", "Search query is invalid.");
  }
  const normalizedSearch = (search || "").trim();
  if (normalizedSearch.length > 100) {
    throw storageError("INVALID_SEARCH", "Search query must be at most 100 characters.");
  }
  if (
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 100 ||
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    offset > 1_000_000
  ) {
    throw storageError("INVALID_PAGINATION", "Storage page is invalid.");
  }
  const folderId = normalizedSearch ? null : requireFolder(userId, parentId);
  const pattern = `%${normalizedSearch.replace(/[\\%_]/g, "\\$&")}%`;
  const whereClause = normalizedSearch
    ? "user_id = ? AND name LIKE ? ESCAPE '\\'"
    : "user_id = ? AND parent_id IS ?";
  const filter = normalizedSearch ? pattern : folderId;
  const totalItems = db.prepare(
    `SELECT COUNT(*) AS count FROM storage_items WHERE ${whereClause}`
  ).get(userId, filter).count;
  const items = db.prepare(`
    SELECT id, parent_id AS parentId, name, kind,
      mime_type AS mimeType, size_bytes AS sizeBytes,
      created_at AS createdAt, updated_at AS updatedAt,
      object_key AS objectKey
    FROM storage_items
    WHERE ${whereClause}
    ORDER BY kind, name COLLATE NOCASE, id
    LIMIT ? OFFSET ?
  `).all(userId, filter, limit, offset).map(item => {
    const { objectKey, ...safeItem } = item;
    return {
      ...safeItem,
      ...(item.kind === "FILE"
        ? { contentAvailable: Boolean(
          objectKey && /^[0-9a-f-]{36}$/i.test(objectKey) &&
          fs.existsSync(objectPath(userId, objectKey))
        ) }
        : {})
    };
  });
  const usage = db.prepare(`
    SELECT COALESCE(SUM(size_bytes), 0) AS usedBytes
    FROM storage_items WHERE user_id = ? AND kind = 'FILE'
  `).get(userId).usedBytes;
  return { items, usedBytes: usage, totalItems, limit, offset };
}

function createFolder(userId, name, parentId) {
  const normalizedName = validateName(name);
  const now = Date.now();
  const id = crypto.randomUUID();
  try {
    db.transaction(() => {
      const parent = requireFolder(userId, parentId);
      db.prepare(`
        INSERT INTO storage_items (
          id, user_id, parent_id, name, kind, size_bytes, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'FOLDER', 0, ?, ?)
      `).run(id, userId, parent, normalizedName, now, now);
    })();
  } catch (error) {
    if (error.code === "SQLITE_CONSTRAINT_UNIQUE") {
      throw storageError("NAME_CONFLICT", "An item with that name already exists here.");
    }
    throw error;
  }
  return publicItem(itemById(userId, id));
}

function upload(userId, { name, parentId, body, mimeType, quotaBytes }) {
  const normalizedName = validateName(name);
  if (!Buffer.isBuffer(body)) throw storageError("INVALID_BODY", "File content is required.");
  const id = crypto.randomUUID();
  const objectKey = crypto.randomUUID();
  const userRoot = path.join(storageRoot, String(userId));
  const destination = objectPath(userId, objectKey);
  const temporaryPath = path.join(userRoot, `${crypto.randomUUID()}.upload`);
  fs.mkdirSync(userRoot, { recursive: true, mode: 0o700 });

  try {
    fs.writeFileSync(temporaryPath, body, { flag: "wx", mode: 0o600 });
    const commitUpload = db.transaction(() => {
      const parent = requireFolder(userId, parentId);
      const used = db.prepare(`
        SELECT COALESCE(SUM(size_bytes), 0) AS usedBytes
        FROM storage_items WHERE user_id = ? AND kind = 'FILE'
      `).get(userId).usedBytes;
      if (used + body.length > quotaBytes) {
        throw storageError("QUOTA_EXCEEDED", "Storage quota exceeded.");
      }
      const now = Date.now();
      fs.renameSync(temporaryPath, destination);
      db.prepare(`
        INSERT INTO storage_items (
          id, user_id, parent_id, name, kind, mime_type, size_bytes,
          object_key, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'FILE', ?, ?, ?, ?, ?)
      `).run(
        id, userId, parent, normalizedName, mimeType, body.length,
        objectKey, now, now
      );
      const threshold = Math.ceil(quotaBytes * 0.9);
      if (quotaBytes > 0 && used < threshold && used + body.length >= threshold) {
        notifications.create(
          userId,
          "STORAGE_WARNING",
          "Storage almost full",
          "Your storage usage has reached at least 90% of its quota."
        );
      }
    });
    commitUpload.immediate();
  } catch (error) {
    fs.rmSync(temporaryPath, { force: true });
    fs.rmSync(destination, { force: true });
    if (
      error.code === "SQLITE_CONSTRAINT_UNIQUE" ||
      error.code === "SQLITE_CONSTRAINT_PRIMARYKEY"
    ) {
      throw storageError("NAME_CONFLICT", "An item with that name already exists here.");
    }
    throw error;
  }
  return publicItem(itemById(userId, id));
}

function download(userId, itemId) {
  const item = itemById(userId, itemId);
  if (item.kind !== "FILE") throw storageError("NOT_FOUND", "File not found.");
  const filePath = objectPath(userId, item.objectKey);
  if (!fs.existsSync(filePath)) {
    throw missingObject(userId, item.id);
  }
  return { item: publicItem(item), filePath };
}

function preview(userId, itemId) {
  const { item, filePath } = download(userId, itemId);
  if (!previewTypes.has(item.mimeType)) {
    throw storageError("PREVIEW_UNAVAILABLE", "This file type cannot be previewed.");
  }
  if (item.sizeBytes > 2 * 1024 * 1024) {
    throw storageError("PREVIEW_TOO_LARGE", "Files larger than 2 MiB cannot be previewed.");
  }
  return { mimeType: item.mimeType, filePath };
}

function updateItem(userId, itemId, changes) {
  const current = itemById(userId, itemId);
  const hasName = Object.hasOwn(changes, "name");
  const hasParent = Object.hasOwn(changes, "parentId");
  if (!hasName && !hasParent) {
    throw storageError("INVALID_UPDATE", "Provide a new name or destination folder.");
  }
  const name = hasName ? validateName(changes.name) : current.name;
  const parentId = hasParent
    ? requireFolder(userId, changes.parentId)
    : current.parentId;
  if (current.kind === "FOLDER" && parentId) {
    const cycle = db.prepare(`
      WITH RECURSIVE descendants(id) AS (
        SELECT id FROM storage_items WHERE user_id = ? AND parent_id = ?
        UNION ALL
        SELECT child.id
        FROM storage_items child
        JOIN descendants parent ON child.parent_id = parent.id
        WHERE child.user_id = ?
      )
      SELECT 1 FROM descendants WHERE id = ? LIMIT 1
    `).get(userId, current.id, userId, parentId);
    if (current.id === parentId || cycle) {
      throw storageError("INVALID_FOLDER", "A folder cannot be moved inside itself.");
    }
  }
  try {
    db.prepare(`
      UPDATE storage_items
      SET name = ?, parent_id = ?, updated_at = ?
      WHERE id = ? AND user_id = ?
    `).run(name, parentId, Date.now(), current.id, userId);
  } catch (error) {
    if (error.code === "SQLITE_CONSTRAINT_UNIQUE") {
      throw storageError("NAME_CONFLICT", "An item with that name already exists here.");
    }
    throw error;
  }
  return publicItem(itemById(userId, current.id));
}

function copyFile(userId, itemId, { name, parentId, quotaBytes }) {
  const source = itemById(userId, itemId);
  if (source.kind !== "FILE") {
    throw storageError("NOT_COPYABLE", "Only files can be copied.");
  }
  const normalizedName = validateName(
    name === undefined ? `${source.name} copy` : name
  );
  const destinationFolder = parentId === undefined
    ? source.parentId
    : parentId;
  const sourcePath = objectPath(userId, source.objectKey);
  if (!fs.existsSync(sourcePath)) {
    throw missingObject(userId, source.id);
  }
  const id = crypto.randomUUID();
  const objectKey = crypto.randomUUID();
  const userRoot = path.join(storageRoot, String(userId));
  const destination = objectPath(userId, objectKey);
  const temporaryPath = path.join(userRoot, `${crypto.randomUUID()}.copy`);

  try {
    fs.copyFileSync(sourcePath, temporaryPath, fs.constants.COPYFILE_EXCL);
    const commitCopy = db.transaction(() => {
      const parent = requireFolder(userId, destinationFolder);
      const used = db.prepare(`
        SELECT COALESCE(SUM(size_bytes), 0) AS usedBytes
        FROM storage_items WHERE user_id = ? AND kind = 'FILE'
      `).get(userId).usedBytes;
      if (used + source.sizeBytes > quotaBytes) {
        throw storageError("QUOTA_EXCEEDED", "Storage quota exceeded.");
      }
      const now = Date.now();
      fs.renameSync(temporaryPath, destination);
      db.prepare(`
        INSERT INTO storage_items (
          id, user_id, parent_id, name, kind, mime_type, size_bytes,
          object_key, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'FILE', ?, ?, ?, ?, ?)
      `).run(
        id, userId, parent, normalizedName, source.mimeType,
        source.sizeBytes, objectKey, now, now
      );
      const threshold = Math.ceil(quotaBytes * 0.9);
      if (
        quotaBytes > 0 &&
        used < threshold &&
        used + source.sizeBytes >= threshold
      ) {
        notifications.create(
          userId,
          "STORAGE_WARNING",
          "Storage almost full",
          "Your storage usage has reached at least 90% of its quota."
        );
      }
    });
    commitCopy.immediate();
  } catch (error) {
    fs.rmSync(temporaryPath, { force: true });
    fs.rmSync(destination, { force: true });
    if (
      error.code === "SQLITE_CONSTRAINT_UNIQUE" ||
      error.code === "SQLITE_CONSTRAINT_PRIMARYKEY"
    ) {
      throw storageError("NAME_CONFLICT", "An item with that name already exists here.");
    }
    throw error;
  }
  return publicItem(itemById(userId, id));
}

function copyFolder(userId, source, { name, parentId, quotaBytes }) {
  const descendants = db.prepare(`
    WITH RECURSIVE subtree(
      id, parent_id, name, kind, mime_type, size_bytes, object_key, depth
    ) AS (
      SELECT id, parent_id, name, kind, mime_type, size_bytes, object_key, 0
      FROM storage_items
      WHERE id = ? AND user_id = ? AND kind = 'FOLDER'
      UNION ALL
      SELECT child.id, child.parent_id, child.name, child.kind,
        child.mime_type, child.size_bytes, child.object_key, parent.depth + 1
      FROM storage_items child
      JOIN subtree parent ON child.parent_id = parent.id
      WHERE child.user_id = ?
    )
    SELECT id, parent_id AS parentId, name, kind, mime_type AS mimeType,
      size_bytes AS sizeBytes, object_key AS objectKey, depth
    FROM subtree
    ORDER BY depth, id
  `).all(source.id, userId, userId);
  if (descendants.length > 1000) {
    throw storageError("COPY_TOO_LARGE", "Folder copy is limited to 1,000 items.");
  }

  const rootName = validateName(
    name === undefined ? `${source.name} copy` : name
  );
  const destinationFolder = parentId === undefined
    ? source.parentId
    : parentId;
  const userRoot = path.join(storageRoot, String(userId));
  fs.mkdirSync(userRoot, { recursive: true, mode: 0o700 });
  const copies = descendants.map(item => {
    const objectKey = item.kind === "FILE" ? crypto.randomUUID() : null;
    return {
      source: item,
      id: crypto.randomUUID(),
      objectKey,
      temporaryPath: objectKey
        ? path.join(userRoot, `${crypto.randomUUID()}.copy`)
        : null,
      destinationPath: objectKey ? objectPath(userId, objectKey) : null
    };
  });
  for (const copy of copies) {
    if (copy.source.kind !== "FILE") continue;
    const sourcePath = objectPath(userId, copy.source.objectKey);
    if (!fs.existsSync(sourcePath)) {
      throw missingObject(userId, copy.source.id);
    }
  }

  const temporaryPaths = [];
  const destinationPaths = [];
  try {
    for (const copy of copies) {
      if (copy.source.kind !== "FILE") continue;
      temporaryPaths.push(copy.temporaryPath);
      destinationPaths.push(copy.destinationPath);
      fs.copyFileSync(
        objectPath(userId, copy.source.objectKey),
        copy.temporaryPath,
        fs.constants.COPYFILE_EXCL
      );
    }

    const copyTree = db.transaction(() => {
      const parent = requireFolder(userId, destinationFolder);
      const used = db.prepare(`
        SELECT COALESCE(SUM(size_bytes), 0) AS usedBytes
        FROM storage_items WHERE user_id = ? AND kind = 'FILE'
      `).get(userId).usedBytes;
      const additionalBytes = copies.reduce(
        (total, copy) => total + (copy.source.kind === "FILE" ? copy.source.sizeBytes : 0),
        0
      );
      if (used + additionalBytes > quotaBytes) {
        throw storageError("QUOTA_EXCEEDED", "Storage quota exceeded.");
      }

      const idMap = new Map(copies.map(copy => [copy.source.id, copy.id]));
      for (const [index, copy] of copies.entries()) {
        const isRoot = index === 0;
        const newParentId = isRoot
          ? parent
          : idMap.get(copy.source.parentId);
        const now = Date.now();
        if (copy.source.kind === "FILE") {
          fs.renameSync(copy.temporaryPath, copy.destinationPath);
        }
        db.prepare(`
          INSERT INTO storage_items (
            id, user_id, parent_id, name, kind, mime_type, size_bytes,
            object_key, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          copy.id,
          userId,
          newParentId,
          isRoot ? rootName : copy.source.name,
          copy.source.kind,
          copy.source.mimeType,
          copy.source.sizeBytes,
          copy.objectKey,
          now,
          now
        );
      }

      const threshold = Math.ceil(quotaBytes * 0.9);
      if (quotaBytes > 0 && used < threshold && used + additionalBytes >= threshold) {
        notifications.create(
          userId,
          "STORAGE_WARNING",
          "Storage almost full",
          "Your storage usage has reached at least 90% of its quota."
        );
      }
      return copies[0].id;
    });
    copyTree.immediate();
  } catch (error) {
    for (const filePath of temporaryPaths) fs.rmSync(filePath, { force: true });
    for (const filePath of destinationPaths) fs.rmSync(filePath, { force: true });
    if (
      error.code === "SQLITE_CONSTRAINT_UNIQUE" ||
      error.code === "SQLITE_CONSTRAINT_PRIMARYKEY"
    ) {
      throw storageError("NAME_CONFLICT", "An item with that name already exists here.");
    }
    throw error;
  }
  return publicItem(itemById(userId, copies[0].id));
}

function copyItem(userId, itemId, options) {
  const source = itemById(userId, itemId);
  if (source.kind === "FOLDER") return copyFolder(userId, source, options);
  return copyFile(userId, itemId, options);
}

function remove(userId, itemId) {
  const item = itemById(userId, itemId);
  if (item.kind === "FOLDER") {
    const child = db.prepare(
      "SELECT 1 FROM storage_items WHERE user_id = ? AND parent_id = ? LIMIT 1"
    ).get(userId, item.id);
    if (child) throw storageError("FOLDER_NOT_EMPTY", "Remove or move folder contents first.");
    db.prepare("DELETE FROM storage_items WHERE id = ? AND user_id = ?")
      .run(item.id, userId);
    return;
  }

  const filePath = objectPath(userId, item.objectKey);
  const tombstone = path.join(path.dirname(filePath), `${crypto.randomUUID()}.deleting`);
  fs.renameSync(filePath, tombstone);
  try {
    db.prepare("DELETE FROM storage_items WHERE id = ? AND user_id = ?")
      .run(item.id, userId);
  } catch (error) {
    fs.renameSync(tombstone, filePath);
    throw error;
  }
  fs.rmSync(tombstone);
}

function prepareUserDeletion(userId) {
  const userRoot = path.join(storageRoot, String(userId));
  if (!fs.existsSync(userRoot)) {
    return { commit() {}, rollback() {} };
  }
  const tombstone = path.join(storageRoot, `.delete-${crypto.randomUUID()}`);
  fs.renameSync(userRoot, tombstone);
  let finished = false;
  return {
    commit() {
      fs.rmSync(tombstone, { recursive: true, force: true });
      finished = true;
    },
    rollback() {
      if (!finished && fs.existsSync(tombstone)) {
        fs.renameSync(tombstone, userRoot);
        finished = true;
      }
    }
  };
}

module.exports = {
  createFolder,
  copyItem,
  download,
  preview,
  list,
  prepareUserDeletion,
  remove,
  storageError,
  updateItem,
  upload
};
