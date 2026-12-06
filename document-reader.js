const fs = require("node:fs");
const path = require("node:path");
const { execFile } = require("node:child_process");
const officeAgent = require("./office-agent");

const MAX_DOCUMENT_BYTES = 100 * 1024 * 1024;
const MAX_TEXT_CHARS = 120_000;
const MAX_PREVIEW_ROWS = 50;
const SUPPORTED_EXTENSIONS = new Set([
  ".docx", ".xlsx", ".pptx", ".pdf", ".txt", ".md", ".csv", ".json", ".log",
]);
const OFFICE_DOCUMENT_EXTENSIONS = new Set([".docx", ".xlsx", ".pptx", ".pdf", ".csv"]);

function scriptPath() {
  const candidates = [
    path.join(__dirname, "smart-office", "extract_document.py"),
    process.resourcesPath ? path.join(process.resourcesPath, "smart-office", "extract_document.py") : "",
  ].filter(Boolean);
  const found = candidates.find((candidate) => fs.existsSync(candidate));
  if (!found) throw new Error("Hujjat o'quvchi skripti topilmadi.");
  return found;
}

function isSupportedExtension(extension) {
  return SUPPORTED_EXTENSIONS.has(String(extension || "").toLowerCase());
}

function isOfficeDocumentExtension(extension) {
  return OFFICE_DOCUMENT_EXTENSIONS.has(String(extension || "").toLowerCase());
}

function safeString(value, maxLength = 4000) {
  return String(value ?? "").replace(/\0/g, "").slice(0, maxLength);
}

function normalizeRows(rows, headers) {
  const width = headers.length;
  return (Array.isArray(rows) ? rows : []).slice(0, officeAgent.MAX_TABLE_ROWS).map((row) => (
    Array.from({ length: width }, (_, index) => safeString(Array.isArray(row) ? row[index] : row))
  ));
}

function normalizeSource(source) {
  const value = source && typeof source === "object" ? source : {};
  const headers = Array.isArray(value.headers)
    ? value.headers.map((header, index) => safeString(header) || `Ustun ${index + 1}`).slice(0, officeAgent.MAX_TABLE_COLUMNS)
    : [];
  const lines = Array.isArray(value.lines) ? value.lines.map((line) => safeString(line)).slice(0, 200_000) : [];
  const rows = headers.length
    ? normalizeRows(value.rows, headers)
    : [];
  const format = headers.length && rows.length ? "table" : "text";
  return {
    format,
    headers,
    rows,
    lines: format === "table" ? lines : (lines.length ? lines : []),
    rowCount: Number(value.row_count ?? rows.length) || rows.length,
    columnCount: Number(value.column_count ?? headers.length) || headers.length,
    sheet: safeString(value.sheet, 200),
  };
}

function normalizeStats(stats) {
  const value = stats && typeof stats === "object" ? stats : {};
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, item]) => Number.isFinite(item) || typeof item === "string" || typeof item === "boolean")
      .slice(0, 20),
  );
}

function extractDocument(filePath, options = {}) {
  const resolved = path.resolve(String(filePath || ""));
  if (/^(?:\\\\|\/\/)/.test(resolved)) {
    throw new Error("Tarmoq (UNC) yo'llari xavfsizlik uchun o'qilmaydi.");
  }
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
    throw new Error("O'qiladigan fayl topilmadi.");
  }
  const extension = path.extname(resolved).toLowerCase();
  if (!isSupportedExtension(extension)) {
    throw new Error(`Bu fayl turi o'qilmaydi: ${extension || "kengaytmasiz"}`);
  }
  const stat = fs.statSync(resolved);
  if (stat.size > MAX_DOCUMENT_BYTES) {
    throw new Error("Hujjat juda katta: maksimal o'qish hajmi 100 MB.");
  }

  const python = officeAgent.pythonCommand();
  const payload = {
    path: resolved,
    mode: options.mode === "full" ? "full" : "text",
    max_text_chars: Math.min(Math.max(Number(options.maxTextChars) || MAX_TEXT_CHARS, 1000), MAX_TEXT_CHARS),
  };

  return new Promise((resolve, reject) => {
    const child = execFile(python.command, [...python.prefixArgs, scriptPath()], {
      windowsHide: true,
      timeout: 180_000,
      maxBuffer: 256 * 1024 * 1024,
      env: { ...process.env, PYTHONUTF8: "1", PYTHONIOENCODING: "utf-8" },
    }, (error, stdout, stderr) => {
      if (error) {
        reject(new Error(`Hujjat matnini o'qib bo'lmadi: ${String(stderr || error.message || "noma'lum xato").split(/\r?\n/)[0].slice(0, 500)}`));
        return;
      }
      let result;
      try {
        result = JSON.parse(String(stdout).trim());
      } catch {
        reject(new Error("Hujjat o'quvchisi yaroqli javob qaytarmadi."));
        return;
      }
      if (!result || result.ok !== true) {
        reject(new Error(`Hujjat matnini o'qib bo'lmadi: ${safeString(result?.error || "noma'lum xato", 500)}`));
        return;
      }
      resolve({
        kind: safeString(result.kind, 30) || "document",
        name: safeString(result.name, 300) || path.basename(resolved),
        path: resolved,
        extension: safeString(result.extension, 20) || extension,
        text: safeString(result.text, MAX_TEXT_CHARS),
        source: normalizeSource(result.source),
        stats: normalizeStats(result.stats),
        truncated: result.truncated === true,
      });
    });
    child.stdin.on("error", () => {});
    child.stdin.end(JSON.stringify(payload));
  });
}

function toParsedSource(document) {
  const source = document?.source;
  if (!source) return null;
  if (source.format === "table") {
    return {
      headers: source.headers,
      rows: source.rows,
      lines: source.lines,
      format: "table",
    };
  }
  const lines = source.lines.length ? source.lines : String(document?.text || "").split(/\r?\n/).filter((line) => line.trim());
  return { headers: [], rows: [], lines, format: "text" };
}

function contextForAI(document, maxTextChars = MAX_TEXT_CHARS) {
  const source = document?.source;
  return {
    name: document?.name || "",
    path: document?.path || "",
    kind: document?.kind || "document",
    extension: document?.extension || "",
    text: String(document?.text || "").slice(0, maxTextChars),
    stats: document?.stats || {},
    truncated: document?.truncated === true,
    sourcePreview: source?.format === "table"
      ? {
          headers: source.headers.slice(0, officeAgent.MAX_TABLE_COLUMNS),
          rows: source.rows.slice(0, MAX_PREVIEW_ROWS),
          row_count: source.rowCount,
          column_count: source.columnCount,
          sheet: source.sheet || undefined,
        }
      : null,
  };
}

function formatStats(document) {
  const stats = document?.stats || {};
  const parts = Object.entries(stats)
    .filter(([, value]) => Number.isFinite(value) && value > 0)
    .map(([key, value]) => `${key}: ${value}`);
  return parts.length ? parts.join(", ") : "";
}

function formatForChat(document) {
  const stats = formatStats(document);
  const header = [
    `Fayl: ${document.path}`,
    `Tur: ${document.kind}${document.extension}`,
    stats ? `Statistika: ${stats}` : "",
    document.truncated ? "Juda katta hujjat: ko'rsatilgan qism bilan tahlil qilinadi." : "",
  ].filter(Boolean).join("\n");
  const content = String(document.text || "").trim() || "Hujjatda o'qiladigan matn topilmadi.";
  const fenceLength = Math.max(3, ...(content.match(/`+/g) || []).map((run) => run.length + 1));
  const fence = "`".repeat(fenceLength);
  return `${header}\n\n${fence}text\n${content}\n${fence}`;
}

function formatDocuments(documents) {
  return (Array.isArray(documents) ? documents : [])
    .map((document) => formatForChat(document))
    .join("\n\n");
}

module.exports = {
  MAX_DOCUMENT_BYTES,
  MAX_TEXT_CHARS,
  SUPPORTED_EXTENSIONS,
  OFFICE_DOCUMENT_EXTENSIONS,
  extractDocument,
  isSupportedExtension,
  isOfficeDocumentExtension,
  toParsedSource,
  contextForAI,
  formatForChat,
  formatDocuments,
};
