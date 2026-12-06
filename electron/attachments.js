const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp"]);
const DOCUMENT_EXTENSIONS = new Set([".docx", ".xlsx", ".pptx", ".pdf", ".txt", ".md", ".csv", ".json", ".log"]);
const IMAGE_MAX_BYTES = 8 * 1024 * 1024;
const DOCUMENT_MAX_BYTES = 50 * 1024 * 1024;
const MAX_TOTAL_FILES = 6;
const FILE_PREFIX = "kvant-attachment-";
const STALE_MS = 6 * 60 * 60 * 1000;

function toBuffer(data) {
  if (Buffer.isBuffer(data)) {
    return data;
  }
  if (data instanceof Uint8Array) {
    return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  }
  if (typeof data === "string") {
    const base64 = data.includes(",") ? data.slice(data.indexOf(",") + 1) : data;
    return Buffer.from(base64, "base64");
  }
  return null;
}

function sanitizeFileName(name) {
  let value = String(name || "").replace(/\\/g, "/");
  value = value.split("/").pop() || "";
  value = value.replace(/[\x00-\x1f<>:"/\\|?*]/g, "");
  value = value.replace(/\s+/g, " ").trim();
  value = value.replace(/[. ]+$/, "");
  if (!value) {
    value = "fayl";
  }
  const ext = path.extname(value);
  const stem = value.slice(0, value.length - ext.length);
  const clippedStem = (stem.length > 80 ? stem.slice(0, 80) : stem) || "fayl";
  return `${clippedStem}${ext}`;
}

function extensionOf(name) {
  return path.extname(String(name || "")).toLowerCase();
}

function createAttachmentStore({ baseDirectory } = {}) {
  if (!baseDirectory || typeof baseDirectory !== "string") {
    throw new Error("attachments: baseDirectory talab qilinadi.");
  }

  const store = new Map();
  fs.mkdirSync(baseDirectory, { recursive: true });

  function prepare(item) {
    const originalName = String((item && item.name) || "fayl");
    const ext = extensionOf(originalName);
    const isImage = IMAGE_EXTENSIONS.has(ext);
    const isDocument = DOCUMENT_EXTENSIONS.has(ext);
    if (!isImage && !isDocument) {
      throw new Error(`Ruxsat etilmagan fayl turi: ${originalName}`);
    }

    const mime = String((item && item.mime) || "").trim();
    if (isImage && !mime.toLowerCase().startsWith("image/")) {
      throw new Error(`Rasm fayl turi noto'g'ri: ${originalName}`);
    }

    const buffer = toBuffer(item && item.data);
    if (!buffer || buffer.length === 0) {
      throw new Error(`Bo'sh fayl: ${originalName}`);
    }

    const kind = isImage ? "image" : "document";
    const maxBytes = isImage ? IMAGE_MAX_BYTES : DOCUMENT_MAX_BYTES;
    if (buffer.length > maxBytes) {
      const limit = isImage ? "8 MB" : "50 MB";
      throw new Error(`Fayl hajmi ${limit} dan oshmasligi kerak: ${originalName}`);
    }

    const id = crypto.randomUUID();
    const name = sanitizeFileName(originalName);
    const fileName = `${FILE_PREFIX}${id}-${name}`;
    const fullPath = path.join(baseDirectory, fileName);
    const storedMime = mime || (isImage ? "application/octet-stream" : "application/octet-stream");

    return {
      id,
      buffer,
      meta: {
        id,
        name,
        mime: storedMime,
        kind,
        size: buffer.length,
        path: fullPath,
      },
    };
  }

  function save(items) {
    const list = Array.isArray(items) ? items : [];
    if (list.length === 0) {
      return [];
    }
    if (store.size + list.length > MAX_TOTAL_FILES) {
      throw new Error(`Bir vaqtda ko'pi bilan ${MAX_TOTAL_FILES} ta fayl biriktirish mumkin.`);
    }

    const prepared = list.map(prepare);
    const written = [];
    try {
      for (const entry of prepared) {
        fs.writeFileSync(entry.meta.path, entry.buffer, { mode: 0o600 });
        written.push(entry.meta.path);
        store.set(entry.id, entry.meta);
      }
    } catch (error) {
      for (const entry of prepared) {
        store.delete(entry.id);
      }
      for (const fullPath of written) {
        try {
          fs.rmSync(fullPath, { force: true });
        } catch {
          // ignore cleanup errors
        }
      }
      throw error;
    }

    return prepared.map((entry) => ({ ...entry.meta }));
  }

  function get(id) {
    const entry = store.get(id);
    return entry ? { ...entry } : null;
  }

  function remove(id) {
    const entry = store.get(id);
    store.delete(id);
    if (!entry) {
      return false;
    }
    try {
      fs.rmSync(entry.path, { force: true });
    } catch {
      // ignore missing file errors
    }
    return true;
  }

  function consume(ids) {
    const list = Array.isArray(ids) ? ids : [];
    const result = [];
    for (const id of list) {
      const entry = store.get(id);
      if (entry) {
        result.push({ ...entry });
        store.delete(id);
      }
    }
    return result;
  }

  function cleanupStale() {
    let entries;
    try {
      entries = fs.readdirSync(baseDirectory);
    } catch {
      return;
    }
    const now = Date.now();
    for (const entry of entries) {
      if (!entry.startsWith(FILE_PREFIX)) {
        continue;
      }
      const fullPath = path.join(baseDirectory, entry);
      try {
        const stat = fs.statSync(fullPath);
        if (now - (stat.mtimeMs || 0) > STALE_MS) {
          fs.rmSync(fullPath, { force: true });
        }
      } catch {
        // ignore individual file errors
      }
    }
  }

  cleanupStale();

  return {
    save,
    get,
    remove,
    consume,
    cleanupStale,
  };
}

module.exports = { createAttachmentStore };
