const fs = require("node:fs");
const path = require("node:path");
const { execFile } = require("node:child_process");
const officeAgent = require("./office-agent");

const MAX_REPLACEMENTS = 200;
const MAX_REWRITE_CHARS = 100_000;
const OFFICE_EXTENSIONS = new Set([".docx", ".xlsx", ".pptx"]);
const TEXT_EXTENSIONS = new Set([".txt", ".md", ".csv", ".json", ".log"]);

function scriptPath() {
  const candidates = [
    path.join(__dirname, "smart-office", "edit_document.py"),
    process.resourcesPath ? path.join(process.resourcesPath, "smart-office", "edit_document.py") : "",
  ].filter(Boolean);
  const found = candidates.find((candidate) => fs.existsSync(candidate));
  if (!found) throw new Error("Hujjat tahrirlovchi skripti topilmadi.");
  return found;
}

function normalizeReplacements(value) {
  if (!Array.isArray(value)) return [];
  return value.slice(0, MAX_REPLACEMENTS).flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const oldText = typeof item.old === "string" ? item.old.replace(/\0/g, "") : "";
    const newText = typeof item.new === "string" ? item.new.replace(/\0/g, "") : "";
    if (!oldText || oldText.length > 8000 || newText.length > 8000 || oldText === newText) return [];
    return [{
      old: oldText,
      new: newText,
      reason: typeof item.reason === "string" ? item.reason.slice(0, 500) : "",
    }];
  });
}

function normalizeRewriteContent(value) {
  if (typeof value !== "string") return null;
  const content = value.replace(/\0/g, "");
  return content.length <= MAX_REWRITE_CHARS ? content : null;
}

function createBackup(filePath) {
  const timestamp = Date.now();
  for (let index = 0; ; index += 1) {
    const backupPath = index === 0 ? `${filePath}.bak` : `${filePath}.${timestamp}.${index}.bak`;
    try {
      fs.copyFileSync(filePath, backupPath, fs.constants.COPYFILE_EXCL);
      return backupPath;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
  }
}

function applyTextReplacements(filePath, replacements) {
  const original = fs.readFileSync(filePath, "utf8");
  let updated = original;
  const applied = [];
  const warnings = [];
  for (const replacement of replacements) {
    if (!updated.includes(replacement.old)) {
      warnings.push(`Topilmadi: ${replacement.old.slice(0, 80)}`);
      continue;
    }
    const count = updated.split(replacement.old).length - 1;
    updated = updated.split(replacement.old).join(replacement.new);
    applied.push({ ...replacement, count });
  }
  if (updated !== original) fs.writeFileSync(filePath, updated, "utf8");
  return { changed: updated !== original, applied, warnings };
}

function applyTextRewrite(filePath, content) {
  const original = fs.readFileSync(filePath, "utf8");
  if (original === content) return { changed: false, applied: [], warnings: [] };
  fs.writeFileSync(filePath, content, "utf8");
  return { changed: true, applied: [{ old: "Butun matn", new: content.slice(0, 100), count: 1 }], warnings: [] };
}

function applyOfficeReplacements(filePath, replacements, content = "", rewrite = false) {
  const python = officeAgent.pythonCommand();
  return new Promise((resolve, reject) => {
    const child = execFile(python.command, [...python.prefixArgs, scriptPath()], {
      windowsHide: true,
      timeout: 180_000,
      maxBuffer: 64 * 1024 * 1024,
      env: { ...process.env, PYTHONUTF8: "1", PYTHONIOENCODING: "utf-8" },
    }, (error, stdout, stderr) => {
      if (error) {
        reject(new Error(String(stderr || error.message || "Hujjatni tahrirlab bo'lmadi.").split(/\r?\n/)[0].slice(0, 500)));
        return;
      }
      let result;
      try {
        result = JSON.parse(String(stdout).trim());
      } catch {
        reject(new Error("Hujjat tahrirlovchisi yaroqli javob qaytarmadi."));
        return;
      }
      if (!result || result.ok !== true) {
        reject(new Error(String(result?.error || "Hujjatni tahrirlab bo'lmadi.").slice(0, 500)));
        return;
      }
      resolve({
        changed: result.changed === true,
        applied: Array.isArray(result.applied) ? result.applied : [],
        warnings: Array.isArray(result.warnings) ? result.warnings.map((item) => String(item).slice(0, 500)) : [],
      });
    });
    child.stdin.on("error", () => {});
    child.stdin.end(JSON.stringify({ path: filePath, replacements, content, rewrite }));
  });
}

async function applyDocumentEdits(filePath, replacements, options = {}) {
  const resolved = path.resolve(String(filePath || ""));
  if (/^(?:\\\\|\/\/)/.test(resolved)) throw new Error("Tarmoq (UNC) yo'llari xavfsizlik uchun tahrirlanmaydi.");
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) throw new Error("Tahrirlanadigan fayl topilmadi.");
  if (fs.statSync(resolved).size > 100 * 1024 * 1024) throw new Error("Hujjat juda katta: maksimal tahrir hajmi 100 MB.");
  const extension = path.extname(resolved).toLowerCase();
  if (!OFFICE_EXTENSIONS.has(extension) && !TEXT_EXTENSIONS.has(extension)) {
    throw new Error(extension === ".pdf"
      ? "PDF faylni tahrirlash hozircha qo'llab-quvvatlanmaydi; Word yoki matn formatiga o'tkazish mumkin."
      : `Bu fayl turi tahrirlanmaydi: ${extension || "kengaytmasiz"}`);
  }
  const rewrite = options?.rewrite === true;
  const content = rewrite ? normalizeRewriteContent(options.content) : null;
  if (rewrite && content === null) throw new Error("Qayta yozish uchun yaroqli yangi matn kerak.");
  const normalized = rewrite ? [] : normalizeReplacements(replacements);
  if (!rewrite && !normalized.length) throw new Error("Tuzatish uchun kamida bitta aniq matn almashtirish kerak.");

  const backupPath = createBackup(resolved);
  let result;
  try {
    result = rewrite
      ? OFFICE_EXTENSIONS.has(extension)
        ? await applyOfficeReplacements(resolved, [], content, true)
        : applyTextRewrite(resolved, content)
      : OFFICE_EXTENSIONS.has(extension)
        ? await applyOfficeReplacements(resolved, normalized)
        : applyTextReplacements(resolved, normalized);
  } catch (error) {
    fs.copyFileSync(backupPath, resolved);
    fs.rmSync(backupPath, { force: true });
    throw error;
  }
  if (!result.changed) {
    fs.rmSync(backupPath, { force: true });
    return { path: resolved, backupPath: null, changed: false, applied: [], warnings: result.warnings || [] };
  }
  return {
    path: resolved,
    backupPath,
    changed: true,
    applied: result.applied || [],
    warnings: result.warnings || [],
  };
}

module.exports = {
  MAX_REPLACEMENTS,
  MAX_REWRITE_CHARS,
  normalizeReplacements,
  normalizeRewriteContent,
  applyDocumentEdits,
};
