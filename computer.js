const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFile } = require("node:child_process");
const appsApi = require("./apps");
const browserApi = require("./browser");
const officeFilesApi = require("./office-files");
const officeAgentApi = require("./office-agent");
const documentReader = require("./document-reader");

const APP_CACHE_TTL_MS = 10 * 60 * 1000;
const MAX_APP_ENTRIES = 18_000;
const MAX_SCAN_ENTRIES = 150_000;
const MAX_SCAN_MS = 8_000;
const MAX_FILE_RESULTS = 30;
const MAX_READ_BYTES = 512 * 1024;
const MAX_OUTPUT_CHARS = 120_000;
const FILE_OR_FOLDER_NOT_FOUND = "Bunday nomdagi papka yoki fayl kompyuterdan topilmadi";
const BLOCKED_EXECUTABLES = new Set([
  "cmd.exe", "cmd", "powershell.exe", "powershell", "pwsh.exe", "pwsh", "wscript.exe", "wscript",
  "cscript.exe", "cscript", "mshta.exe", "mshta", "reg.exe", "reg", "regedit.exe", "regedit",
  "taskkill.exe", "taskkill", "shutdown.exe", "shutdown",
]);
const TEXT_EXTENSIONS = new Set([
  ".txt", ".md", ".json", ".jsonc", ".js", ".mjs", ".cjs", ".ts", ".tsx", ".jsx",
  ".css", ".scss", ".html", ".htm", ".xml", ".csv", ".log", ".ini", ".yaml", ".yml",
  ".py", ".java", ".c", ".cpp", ".h", ".cs", ".php", ".rb", ".go", ".rs", ".sql",
]);

let applicationCatalog = [];
let applicationCatalogAt = 0;
let applicationCatalogPromise = null;

function cleanText(value, maxLength = 500) {
  const text = String(value || "").trim();
  if (!text || text.length > maxLength || /[\r\n\0]/.test(text)) {
    throw new Error("Noto'g'ri yoki juda uzun buyruq maydoni.");
  }
  return text;
}

function assertSafePath(value) {
  const expanded = appsApi.expandPath(value);
  if (/^(?:\\\\|\/\/)/.test(expanded)) {
    throw new Error("Tarmoq (UNC) yo'llari xavfsizlik uchun ochilmaydi.");
  }
  return expanded;
}

function assertSafeExecutable(executable) {
  if (BLOCKED_EXECUTABLES.has(path.basename(executable).toLowerCase())) {
    throw new Error("Shell yoki tizim boshqaruvi dasturlari bevosita ishga tushirilmaydi.");
  }
}

function fileOrFolderNotFound() {
  const error = new Error(FILE_OR_FOLDER_NOT_FOUND);
  error.code = "FILE_OR_FOLDER_NOT_FOUND";
  return error;
}

function normalizeSearch(value) {
  return String(value || "")
    .toLocaleLowerCase("uz")
    .replace(/[‘’ʻʼ`']/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function excludedApplication(name, filePath = "") {
  return /(?:visual\s*c\+\+|redistributable|uninstall|installer|usersetup|aimpac|aimpate|pwa\s+launcher|(?:^|[\s_-])(?:setup|install|update|updater|proxy|helper|crashpad|crashreporter)(?:$|[\s_-])|driver\s+utility|windows\s+sdk)/i.test(`${name} ${filePath}`);
}

function applicationRoots() {
  const home = os.homedir();
  const localAppData = process.env.LOCALAPPDATA;
  const appData = process.env.APPDATA;
  const programData = process.env.PROGRAMDATA;
  return [
    appData && path.join(appData, "Microsoft", "Windows", "Start Menu", "Programs"),
    programData && path.join(programData, "Microsoft", "Windows", "Start Menu", "Programs"),
    localAppData && path.join(localAppData, "Programs"),
    process.env.ProgramFiles || "C:\\Program Files",
    process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)",
    path.join(home, "Desktop"),
    path.join(home, "Downloads"),
  ].filter(Boolean).filter((root) => fs.existsSync(root));
}

async function collectShortcuts(directory, budget, depth = 0) {
  if (depth > 8 || budget.entries <= 0 || Date.now() > budget.deadline) return;
  let entries;
  try {
    entries = await fs.promises.readdir(directory, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (budget.entries <= 0 || Date.now() > budget.deadline) return;
    budget.entries -= 1;
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      await collectShortcuts(fullPath, budget, depth + 1);
    } else if (entry.isFile() && path.extname(entry.name).toLowerCase() === ".lnk") {
      const name = path.basename(entry.name, ".lnk");
      if (!excludedApplication(name, fullPath)) {
        applicationCatalog.push({ name, executable: fullPath, appId: null, source: "Start Menu", kind: "shortcut" });
      }
    }
  }
}

const EXECUTABLE_SKIP_DIRECTORIES = new Set([
  "windows", "installer", "winsxs", "windowsapps", "node_modules", ".git", "$recycle.bin",
  "system volume information", "recovery", "perflogs",
]);

async function collectExecutables(directory, budget, depth = 0) {
  if (depth > 4 || budget.entries <= 0 || Date.now() > budget.deadline) return;
  let entries;
  try {
    entries = await fs.promises.readdir(directory, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (budget.entries <= 0 || Date.now() > budget.deadline) return;
    budget.entries -= 1;
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      if (!EXECUTABLE_SKIP_DIRECTORIES.has(entry.name.toLowerCase())) {
        await collectExecutables(fullPath, budget, depth + 1);
      }
    } else if (entry.isFile() && path.extname(entry.name).toLowerCase() === ".exe") {
      const name = path.basename(entry.name, ".exe").replace(/_/g, " ");
      if (!excludedApplication(name, fullPath)) {
        applicationCatalog.push({ name, executable: fullPath, appId: null, source: "Installed files", kind: "exe" });
      }
    }
  }
}

function runJsonCommand(file, args, timeout = 8_000) {
  return new Promise((resolve) => {
    execFile(file, args, { windowsHide: true, timeout, encoding: "utf8", maxBuffer: 4 * 1024 * 1024 }, (error, stdout) => {
      if (error) {
        resolve([]);
        return;
      }
      try {
        const parsed = JSON.parse(stdout || "[]");
        resolve(Array.isArray(parsed) ? parsed : [parsed]);
      } catch {
        resolve([]);
      }
    });
  });
}

async function buildApplicationCatalog() {
  const budget = { entries: MAX_APP_ENTRIES, deadline: Date.now() + 6_000 };
  for (const root of applicationRoots()) {
    if (Date.now() > budget.deadline || budget.entries <= 0) break;
    if (/Start Menu[\\/]Programs$/i.test(root)) {
      await collectShortcuts(root, budget);
    } else {
      await collectExecutables(root, budget);
    }
  }

  if (process.platform === "win32" && Date.now() <= budget.deadline) {
    const startApps = await runJsonCommand("powershell.exe", [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      "Get-StartApps | Select-Object Name,AppID | ConvertTo-Json -Compress",
    ]);
    for (const app of startApps) {
      const name = String(app?.Name || "").trim();
      const appId = String(app?.AppID || "").trim();
      if (name && appId && !excludedApplication(name)) {
        applicationCatalog.push({ name, executable: null, appId, source: "Windows", kind: "uwp" });
      }
    }
  }

  const unique = new Map();
  for (const app of applicationCatalog) {
    const key = `${app.kind}:${app.name}:${app.executable || app.appId}`.toLowerCase();
    unique.set(key, app);
  }
  applicationCatalog = [...unique.values()];
  applicationCatalogAt = Date.now();
  return applicationCatalog;
}

async function getApplicationCatalog() {
  if (applicationCatalog.length && Date.now() - applicationCatalogAt < APP_CACHE_TTL_MS) {
    return applicationCatalog;
  }
  if (!applicationCatalogPromise) {
    applicationCatalogPromise = buildApplicationCatalog().finally(() => {
      applicationCatalogPromise = null;
    });
  }
  return applicationCatalogPromise;
}

function deduplicateApplications(applications) {
  const sourcePriority = { "Start Menu": 3, Windows: 2, "Installed files": 1 };
  const unique = new Map();
  for (const app of applications) {
    const key = appsApi.resolveApplicationKey(app.name) || appsApi.normalizeAlias(app.name);
    const current = unique.get(key);
    if (!current || (sourcePriority[app.source] || 0) > (sourcePriority[current.source] || 0)) {
      unique.set(key, app);
    }
  }
  return [...unique.values()];
}

function applicationScore(query, app) {
  const normalizedQuery = appsApi.normalizeAlias(query).replace(/visualstudio/g, "vs");
  const normalizedName = appsApi.normalizeAlias(app.name).replace(/visualstudio/g, "vs");
  if (!normalizedQuery || !normalizedName) return 0;
  if (normalizedName === normalizedQuery) return 1_200;
  if (normalizedName.startsWith(normalizedQuery)) return 1_000;
  if (normalizedName.includes(normalizedQuery)) return 850;

  const queryWords = normalizeSearch(query).split(/\s+/).filter(Boolean);
  const nameWords = normalizeSearch(app.name).split(/\s+/).filter(Boolean);
  const matched = queryWords.filter((word) => nameWords.some((nameWord) => nameWord === word || nameWord.startsWith(word)));
  if (matched.length === queryWords.length && queryWords.length > 1) return 700 + matched.length;
  if (matched.length) return matched.length * 120;
  return 0;
}

async function searchApplications(query, limit = 8) {
  const cleaned = appsApi.cleanTarget(query);
  if (!cleaned) throw new Error("Dastur nomini yozing.");
  const catalog = deduplicateApplications(await getApplicationCatalog());
  return catalog
    .map((app) => ({ ...app, score: applicationScore(cleaned, app) }))
    .filter((app) => app.score > 0)
    .sort((left, right) => right.score - left.score
      || ({ "Start Menu": 3, Windows: 2, "Installed files": 1 }[right.source] || 0) - ({ "Start Menu": 3, Windows: 2, "Installed files": 1 }[left.source] || 0)
      || left.name.length - right.name.length
      || left.name.localeCompare(right.name))
    .slice(0, Math.min(Math.max(Number(limit) || 8, 1), 20));
}

async function resolveUniversalApplication(query) {
  const cleaned = appsApi.cleanTarget(query);
  const expanded = assertSafePath(cleaned);
  if (path.isAbsolute(expanded) && fs.existsSync(expanded) && [".exe", ".lnk"].includes(path.extname(expanded).toLowerCase())) {
    assertSafeExecutable(expanded);
    return { kind: "app", label: path.basename(expanded, path.extname(expanded)), executable: expanded, args: [], cwd: path.dirname(expanded) };
  }

  const [match] = await searchApplications(cleaned, 1);
  if (!match) return null;
  if (match.kind === "uwp") {
    return {
      kind: "app",
      label: match.name,
      executable: "explorer.exe",
      args: [`shell:AppsFolder\\${match.appId}`],
      cwd: undefined,
    };
  }
  if (match.kind === "shortcut") {
    const target = appsApi.resolveShortcut(match.executable);
    if (target) {
      return { kind: "app", label: match.name, executable: target, args: [], cwd: path.dirname(target) };
    }
    return { kind: "app", label: match.name, executable: "explorer.exe", args: [match.executable], cwd: undefined };
  }
  return { kind: "app", label: match.name, executable: match.executable, args: [], cwd: path.dirname(match.executable) };
}

function safeArgs(value) {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 12).map((item) => {
    const text = String(item || "").trim();
    if (!text || text.length > 1000 || /[\r\n\0]/.test(text)) {
      throw new Error("Dastur argumentlari noto'g'ri.");
    }
    return text;
  });
}

async function resolveExistingApplicationArgs(value) {
  const resolved = [];
  for (const argument of safeArgs(value)) {
    if (argument.startsWith("-") || /^[a-z][a-z0-9+.-]*:\/\//i.test(argument)) {
      resolved.push(argument);
      continue;
    }
    const cleaned = appsApi.cleanTarget(argument);
    const expanded = assertSafePath(cleaned);
    if (fs.existsSync(expanded)) {
      resolved.push(path.resolve(expanded));
      continue;
    }
    if (path.isAbsolute(expanded)) throw fileOrFolderNotFound();
    const directory = resolveDirectory(cleaned);
    if (directory) {
      resolved.push(directory);
      continue;
    }
    const existing = appsApi.findExistingPath(cleaned);
    if (existing) {
      resolved.push(path.resolve(existing));
      continue;
    }
    const [match] = await searchFiles({ query: cleaned, includeDirectories: true, limit: 1 });
    if (!match) throw fileOrFolderNotFound();
    resolved.push(match.path);
  }
  return resolved;
}

async function openApplication(name, options = {}) {
  const cleaned = appsApi.cleanTarget(name);
  if (!cleaned) throw new Error("Dastur nomini yozing.");
  if (BLOCKED_EXECUTABLES.has(path.basename(cleaned).toLowerCase())) {
    throw new Error("Shell yoki tizim boshqaruvi dasturlari bevosita ishga tushirilmaydi.");
  }
  const requestedArgs = safeArgs(options.args);
  const browserKey = browserApi.resolveBrowserKey(cleaned);
  if (browserKey) {
    return browserApi.openBrowser({
      browser: browserKey,
      profile: options.profile || null,
      url: options.url || null,
      query: options.query || null,
      action: options.action || "open",
    });
  }
  const args = await resolveExistingApplicationArgs(requestedArgs);

  const knownKey = appsApi.resolveApplicationKey(cleaned);
  if (knownKey) {
    if (knownKey === "telegram" && !args.length) return appsApi.openTarget(knownKey);
    const executable = appsApi.findApplication(knownKey);
    if (!executable) throw new Error(`${appsApi.APP_DEFINITIONS[knownKey].aliases[0]} topilmadi.`);
    assertSafeExecutable(executable);
    await appsApi.launch({
      kind: "app",
      label: appsApi.APP_DEFINITIONS[knownKey].aliases[0],
      executable,
      args,
      cwd: path.dirname(executable),
    });
    return `Ochildi: ${appsApi.APP_DEFINITIONS[knownKey].aliases[0]}`;
  }

  const resolved = await resolveUniversalApplication(cleaned);
  if (!resolved) throw new Error(`Dastur topilmadi: ${cleaned}`);
  assertSafeExecutable(resolved.executable);
  await appsApi.launch({ ...resolved, args: [...resolved.args, ...args] });
  return `Ochildi: ${resolved.label}`;
}

const KNOWN_DIRECTORY_PREFIXES = [
  ["Desktop", /^(?:desktop|ish\s*stoli|ish\s*stol|rabochiystol)(?:['’]?(?:dagi|d[ae])|dagi|ning)?(?=\s|[\\/]|$)/i],
  ["Documents", /^(?:documents|hujjatlar|dokumentlar)(?:['’]?(?:dagi|d[ae])|dagi|ning)?(?=\s|[\\/]|$)/i],
  ["Downloads", /^(?:downloads|yuklanmalar|zagruzki)(?:['’]?(?:dagi|d[ae])|dagi|ning)?(?=\s|[\\/]|$)/i],
  ["Pictures", /^(?:pictures|rasmlar|izobrazheniya)(?:['’]?(?:dagi|d[ae])|dagi|ning)?(?=\s|[\\/]|$)/i],
  ["Music", /^(?:music|musika|muzyka)(?:['’]?(?:dagi|d[ae])|dagi|ning)?(?=\s|[\\/]|$)/i],
  ["Videos", /^(?:videos|vidyo|video)(?:['’]?(?:dagi|d[ae])|dagi|ning)?(?=\s|[\\/]|$)/i],
];
const INVALID_DIRECTORY_SEGMENT = /[<>:"/\\|?*\u0000-\u001f]/;
const RESERVED_DIRECTORY_SEGMENT = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i;

function knownFolders() {
  const home = os.homedir();
  const oneDrive = process.env.OneDrive || process.env.OneDriveConsumer;
  const desktopCandidates = [path.join(home, "Desktop"), oneDrive && path.join(oneDrive, "Desktop")].filter(Boolean);
  const desktop = desktopCandidates.find((candidate) => fs.existsSync(candidate)) || desktopCandidates[0];
  return [
    ["Desktop", desktop],
    ["Documents", path.join(home, "Documents")],
    ["Downloads", path.join(home, "Downloads")],
    ["Pictures", path.join(home, "Pictures")],
    ["Music", path.join(home, "Music")],
    ["Videos", path.join(home, "Videos")],
  ].map(([label, folderPath]) => ({ label, path: folderPath })).filter((folder) => folder.path && fs.existsSync(folder.path));
}

function desktopRoot() {
  return knownFolders().find((folder) => folder.label === "Desktop")?.path || null;
}

function pathInside(root, candidate) {
  const relative = path.relative(path.resolve(root), path.resolve(candidate));
  return relative === "" || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function splitKnownDirectory(value) {
  const cleaned = appsApi.cleanTarget(value);
  for (const [label, pattern] of KNOWN_DIRECTORY_PREFIXES) {
    const match = cleaned.match(pattern);
    if (!match) continue;
    const relative = cleaned.slice(match[0].length).replace(/^(?:\s+|[\\/]+\s*)+/, "").trim();
    return { label, relative };
  }
  return null;
}

function safeDirectorySegments(relative) {
  const segments = String(relative || "").split(/[\\/]+/).filter(Boolean);
  for (const segment of segments) {
    if (segment === "." || segment === ".." || INVALID_DIRECTORY_SEGMENT.test(segment)
      || RESERVED_DIRECTORY_SEGMENT.test(segment) || /[. ]$/.test(segment)) {
      throw new Error("Papka nomi yoki yo'li xavfsiz emas.");
    }
  }
  return segments;
}

function ensureDirectoryInside(root, target) {
  const resolvedRoot = path.resolve(root);
  const resolvedTarget = path.resolve(target);
  if (!pathInside(resolvedRoot, resolvedTarget)) {
    throw new Error("Yangi papka faqat Desktop ichida yaratiladi.");
  }
  const segments = safeDirectorySegments(path.relative(resolvedRoot, resolvedTarget));
  let current = resolvedRoot;
  let created = false;
  for (const segment of segments) {
    current = path.join(current, segment);
    let stat = null;
    try {
      stat = fs.lstatSync(current);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    if (stat) {
      if (stat.isSymbolicLink()) throw new Error("Xavfsiz bo'lmagan papka havolasi ishlatilmaydi.");
      if (!stat.isDirectory()) throw new Error(`Bu nomdagi fayl allaqachon mavjud: ${current}`);
      continue;
    }
    try {
      fs.mkdirSync(current);
      created = true;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      const existing = fs.lstatSync(current);
      if (existing.isSymbolicLink() || !existing.isDirectory()) {
        throw new Error(`Bu nomdagi fayl allaqachon mavjud: ${current}`);
      }
    }
  }
  return { path: resolvedTarget, created };
}

function resolveDirectory(value, options = {}) {
  if (!value) return null;
  const create = options.create === true;
  const cleaned = appsApi.cleanTarget(value);
  assertSafePath(cleaned);
  const desktop = desktopRoot();
  const known = splitKnownDirectory(cleaned);
  const candidates = [];
  let creationRoot = null;

  if (known) {
    const base = knownFolders().find((folder) => folder.label === known.label)?.path;
    if (!base) return null;
    if (/(?:^|[\\/])\.\.(?:$|[\\/])/.test(known.relative)) {
      if (create) throw new Error("Papka yo'lida xavfsiz bo'lmagan o'tish belgisi bor.");
      return null;
    }
    const relative = known.relative.replace(/[\\/]+/g, path.sep);
    candidates.push(relative ? path.resolve(base, relative) : path.resolve(base));
    if (known.label === "Desktop") creationRoot = base;
  } else {
    const expanded = assertSafePath(cleaned);
    if (path.isAbsolute(expanded)) candidates.push(path.normalize(expanded));
    else candidates.push(path.join(os.homedir(), expanded), path.join(process.cwd(), expanded));
    creationRoot = desktop;
  }

  for (const candidate of candidates) {
    let stat = null;
    try {
      stat = fs.statSync(candidate);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    if (stat) {
      if (!stat.isDirectory()) continue;
      if (create && creationRoot && pathInside(creationRoot, candidate)) {
        return ensureDirectoryInside(creationRoot, candidate).path;
      }
      return candidate;
    }
  }

  if (!create || !creationRoot) return null;
  const creatable = candidates.find((candidate) => pathInside(creationRoot, candidate));
  return creatable ? ensureDirectoryInside(creationRoot, creatable).path : null;
}

function extractDesktopFolderRequest(text) {
  const raw = String(text || "");
  if (!/(?:desktop|ish\s*stoli|ish\s*stol|rabochiystol)/i.test(raw)) return null;
  if (!/\bpapka/iu.test(raw)) return null;
  const folderAction = /\bpapka(?:ni|sini)?[\s\S]{0,30}?\b(?:och\w*|yarat\w*|tuz\w*|hosil\s+qil\w*)/iu.test(raw);
  if (!folderAction) return null;
  const named = /\b(?:nomli|nomidagi|deb\s+nomlangan)\b/iu.test(raw);
  const newFolder = /\byangi\b[\s\S]{0,30}?\bpapka/iu.test(raw) || /\bpapka[\s\S]{0,15}?\byangi\b/iu.test(raw);
  const creates = /\bpapka(?:ni|sini)?[\s\S]{0,30}?\b(?:yarat\w*|tuz\w*|hosil\s+qil\w*)/iu.test(raw);
  if (!named && !newFolder && !creates) return null;

  const marker = raw.match(/\b(?:nomli|nomidagi|deb\s+nomlangan)\b/iu);
  const folderIndex = raw.search(/\bpapka/iu);
  const left = marker ? raw.slice(0, marker.index) : folderIndex > 0 ? raw.slice(0, folderIndex) : raw;
  const prefix = left.match(/(?:desktop|ish\s*stoli|ish\s*stol|rabochiystol)(?:['’]?(?:dagi|d[ae])|dagi|ning)?\s*(?:ichida\s*)?(?:[\\/]+\s*)?(.*)$/iu);
  if (!prefix) return null;

  let name = prefix[1]
    .replace(/^[\s"'“”«»]+|[\s"'“”«»,;.!?]+$/g, "")
    .replace(/^(?:yangi|yana\s+bir)\s+(?=\S)/u, "")
    .trim();
  if (!name || /^(?:papka|yangi)$/iu.test(name)) return null;
  try {
    safeDirectorySegments(name.replace(/[\\/]+/g, path.sep));
  } catch {
    return null;
  }
  return {
    name,
    directory: path.join("Desktop", name),
    open: /\bpapka(?:ni|sini)?\s+och/iu.test(raw),
  };
}

async function driveRoots() {
  const roots = [];
  for (const letter of "CDEFGHIJKLMNOPQRSTUVWXYZ") {
    const root = `${letter}:\\`;
    try {
      await fs.promises.access(root);
      roots.push(root);
    } catch {}
  }
  return roots;
}

const SEARCH_STOPWORDS = new Set([
  "fayl", "faylni", "fayllar", "fayllarni", "hujjat", "hujjatni", "hujjatlar", "word", "excel", "powerpoint",
  "pdf", "docx", "xlsx", "pptx", "top", "topib", "toping", "qidir", "qidirib", "och", "oqi", "oqing",
  "ichidagi", "ichidagilarni", "ichida", "mazmuni", "mazmunini", "tahlil", "tahlilini", "qil", "ber", "beri",
]);

function searchTokens(value) {
  return normalizeSearch(value).split(/\s+/).filter(Boolean);
}

function meaningfulSearchTokens(value) {
  const tokens = searchTokens(value).filter((token) => !SEARCH_STOPWORDS.has(token));
  return tokens.length ? tokens : searchTokens(value);
}

function compactSearchValue(value) {
  return normalizeSearch(value).replace(/\s+/g, "");
}

function levenshteinDistance(left, right, maxDistance) {
  if (Math.abs(left.length - right.length) > maxDistance) return maxDistance + 1;
  let previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let leftIndex = 1; leftIndex <= left.length; leftIndex += 1) {
    const current = [leftIndex];
    let rowMinimum = current[0];
    for (let rightIndex = 1; rightIndex <= right.length; rightIndex += 1) {
      const substitution = previous[rightIndex - 1] + (left[leftIndex - 1] === right[rightIndex - 1] ? 0 : 1);
      current[rightIndex] = Math.min(
        previous[rightIndex] + 1,
        current[rightIndex - 1] + 1,
        substitution,
      );
      rowMinimum = Math.min(rowMinimum, current[rightIndex]);
    }
    if (rowMinimum > maxDistance) return maxDistance + 1;
    previous = current;
  }
  return previous[right.length];
}

function isTokenSubsequence(queryTokens, nameTokens) {
  let index = 0;
  for (const token of nameTokens) {
    if (index < queryTokens.length && token.includes(queryTokens[index])) index += 1;
  }
  return index === queryTokens.length;
}

function nameMatchScore(query, fileName, relativePath) {
  const normalizedQuery = normalizeSearch(query);
  if (!normalizedQuery) return 0;
  const queryTokens = meaningfulSearchTokens(query);
  if (!queryTokens.length) return 0;

  const extension = path.extname(fileName).toLowerCase();
  const baseName = path.basename(fileName, extension);
  const normalizedName = normalizeSearch(baseName);
  const normalizedFullName = normalizeSearch(fileName);
  const nameTokens = searchTokens(baseName);
  const pathTokens = searchTokens(relativePath);
  const compactQuery = compactSearchValue(baseName ? queryTokens.join(" ") : query);
  const compactName = compactSearchValue(baseName);

  const queryNumbers = queryTokens.filter((token) => /^\d+$/.test(token));
  if (queryNumbers.length && !queryNumbers.some((number) => nameTokens.includes(number) || compactName.includes(number))) {
    return 0;
  }

  if (normalizedName === normalizedQuery || normalizedFullName === normalizedQuery) return 1000;
  if (compactName && compactName === compactQuery) return 980;
  if (compactQuery.length >= 3 && compactName.includes(compactQuery)) return 900;
  if (compactName.length >= 3 && compactQuery.includes(compactName)) return 860;
  if (queryTokens.every((token) => nameTokens.includes(token))) return 820;
  if (queryTokens.every((token) => nameTokens.some((nameToken) => (
    token.length >= 3 && nameToken.includes(token)
  ) || (nameToken.length >= 3 && token.includes(nameToken))))) return 760;
  if (queryTokens.every((token) => pathTokens.includes(token))) return 680;
  if (queryTokens.length > 1 && isTokenSubsequence(queryTokens, nameTokens)) return 640;

  const maxDistance = compactQuery.length >= 14 ? 2 : 1;
  if (compactName.length >= 5 && compactQuery.length >= 5) {
    const distance = levenshteinDistance(compactName, compactQuery, maxDistance);
    if (distance <= maxDistance) return 600 - distance * 20;
  }
  return 0;
}

function fileMatches(query, relativePath) {
  return nameMatchScore(query, path.basename(relativePath), relativePath) > 0;
}

function fileScore(query, relativePath, rootPriority) {
  const match = nameMatchScore(query, path.basename(relativePath), relativePath);
  if (!match) return 0;
  const depth = relativePath.split(/[\\/]/).length - 1;
  return match * 10 + rootPriority - depth * 5 - Math.min(relativePath.length, 200) / 20;
}

function shouldSkipScanDirectory(name, query, driveScan) {
  const normalized = name.toLowerCase();
  const queryNormalized = normalizeSearch(query);
  if (driveScan && EXECUTABLE_SKIP_DIRECTORIES.has(normalized)) return true;
  if (["appdata", "$recycle.bin", "system volume information"].includes(normalized)) return true;
  if (["node_modules", ".git"].includes(normalized) && !queryNormalized.includes(normalized.replace(/[._]/g, ""))) return true;
  return false;
}

async function scanRoot(root, options, budget, visited, matches) {
  const stack = [{ directory: root, depth: 0 }];
  while (stack.length && budget.entries > 0 && Date.now() < budget.deadline) {
    const current = stack.pop();
    const directoryKey = path.resolve(current.directory).toLowerCase();
    if (visited.has(directoryKey)) continue;
    visited.add(directoryKey);

    let entries;
    try {
      entries = await fs.promises.readdir(current.directory, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      if (budget.entries <= 0 || Date.now() >= budget.deadline) break;
      budget.entries -= 1;
      const fullPath = path.join(current.directory, entry.name);
      const relativePath = path.relative(root, fullPath);
      if (entry.isDirectory()) {
        if (options.includeDirectories) {
          const score = fileScore(options.query, relativePath, options.rootPriority);
          if (score > 0) {
            matches.push({ path: fullPath, name: entry.name, type: "folder", score });
          }
        }
        if (current.depth < options.maxDepth && !shouldSkipScanDirectory(entry.name, options.query, options.driveScan)) {
          stack.push({ directory: fullPath, depth: current.depth + 1 });
        }
      } else if (entry.isFile()) {
        const extension = path.extname(entry.name).toLowerCase();
        if (options.extensions.length && !options.extensions.includes(extension)) continue;
        const score = fileScore(options.query, relativePath, options.rootPriority);
        if (score > 0) {
          matches.push({ path: fullPath, name: entry.name, type: "file", extension, score });
        }
      }
    }
  }
}

async function searchFiles(options = {}) {
  const query = cleanText(options.query, 300);
  const limit = Math.min(Math.max(Number(options.limit) || 10, 1), MAX_FILE_RESULTS);
  const extensions = Array.isArray(options.extensions)
    ? [...new Set(options.extensions.map((item) => {
      const extension = String(item || "").trim().toLowerCase();
      if (!/^\.[a-z0-9]{1,10}$/.test(extension)) throw new Error("Fayl kengaytmasi noto'g'ri.");
      return extension;
    }))]
    : [];
  const explicitDirectory = options.directory ? resolveDirectory(options.directory) : null;
  if (options.directory && !explicitDirectory) {
    throw fileOrFolderNotFound();
  }

  const roots = explicitDirectory
    ? [{ path: explicitDirectory, priority: 500 }]
    : Array.isArray(options.roots)
      ? options.roots.map((root, index) => ({ path: assertSafePath(path.resolve(root)), priority: 500 - index }))
      : knownFolders().map((folder, index) => ({ path: folder.path, priority: 400 - index * 10 }));
  const budget = { entries: MAX_SCAN_ENTRIES, deadline: Date.now() + MAX_SCAN_MS };
  const visited = new Set();
  const matches = [];

  for (const root of roots) {
    await scanRoot(root.path, {
      ...options,
      extensions,
      rootPriority: root.priority,
      maxDepth: Math.min(Math.max(Number(options.maxDepth) || 10, 1), 20),
      driveScan: false,
    }, budget, visited, matches);
    if (matches.some((match) => match.score >= 9_800) || Date.now() >= budget.deadline) break;
  }

  if (!matches.length && !explicitDirectory && !Array.isArray(options.roots) && options.includeDrives !== false) {
    const drives = await driveRoots();
    for (const drive of drives) {
      await scanRoot(drive, {
        ...options,
        extensions,
        rootPriority: 0,
        maxDepth: Math.min(Math.max(Number(options.maxDepth) || 10, 1), 20),
        driveScan: true,
      }, budget, visited, matches);
      if (matches.some((match) => match.score >= 9_800) || Date.now() >= budget.deadline) break;
    }
  }

  const unique = new Map();
  for (const match of matches) unique.set(path.resolve(match.path).toLowerCase(), match);
  const results = [...unique.values()]
    .sort((left, right) => right.score - left.score || left.path.length - right.path.length || left.path.localeCompare(right.path))
    .slice(0, limit);
  for (const result of results) {
    try {
      const stat = await fs.promises.stat(result.path);
      result.size = stat.size;
      result.modified = stat.mtime.toISOString();
    } catch {}
  }
  return results;
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes)) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatFiles(files) {
  if (!files.length) return FILE_OR_FOLDER_NOT_FOUND;
  return files.map((file, index) => (
    `${index + 1}. ${file.name} — ${file.path}${file.type === "file" ? ` (${formatBytes(file.size)})` : " (papka)"}`
  )).join("\n");
}

async function resolveFilePath(query, directory = null) {
  const cleaned = cleanText(query, 500);
  const expanded = assertSafePath(cleaned);
  if (path.isAbsolute(expanded) && fs.existsSync(expanded) && fs.statSync(expanded).isFile()) {
    return expanded;
  }
  if (path.isAbsolute(expanded)) throw fileOrFolderNotFound();
  if (directory) {
    const scopedDirectory = resolveDirectory(directory);
    if (!scopedDirectory) throw fileOrFolderNotFound();
    const scopedPath = path.resolve(scopedDirectory, expanded);
    if (fs.existsSync(scopedPath) && fs.statSync(scopedPath).isFile()) return scopedPath;
  } else {
    const existing = appsApi.findExistingPath(cleaned);
    if (existing && fs.statSync(existing).isFile()) return existing;
  }
  const [match] = await searchFiles({ query: cleaned, directory, limit: 1 });
  if (!match || match.type !== "file") throw fileOrFolderNotFound();
  return match.path;
}

async function resolveFolderPath(query, directory = null) {
  const cleaned = cleanText(query, 500);
  const expanded = assertSafePath(cleaned);
  if (!directory) {
    const directoryMatch = resolveDirectory(cleaned);
    if (directoryMatch) return directoryMatch;
  }
  if (path.isAbsolute(expanded) && fs.existsSync(expanded) && fs.statSync(expanded).isDirectory()) {
    return expanded;
  }
  if (path.isAbsolute(expanded)) throw fileOrFolderNotFound();
  if (directory) {
    const scopedDirectory = resolveDirectory(directory);
    if (!scopedDirectory) throw fileOrFolderNotFound();
    const scopedPath = path.resolve(scopedDirectory, expanded);
    if (fs.existsSync(scopedPath) && fs.statSync(scopedPath).isDirectory()) return scopedPath;
  } else {
    const existing = appsApi.findExistingPath(cleaned);
    if (existing && fs.statSync(existing).isDirectory()) return existing;
  }
  const [match] = await searchFiles({ query: cleaned, directory, includeDirectories: true, limit: 1 });
  if (!match || match.type !== "folder") throw fileOrFolderNotFound();
  return match.path;
}

async function readDocument(query, directory = null, mode = "text") {
  const filePath = await resolveFilePath(query, directory);
  return documentReader.extractDocument(filePath, { mode });
}

async function readFile(query, directory = null) {
  const filePath = await resolveFilePath(query, directory);
  const stat = await fs.promises.stat(filePath);
  if (!stat.isFile()) throw new Error("Bu fayl emas.");
  const extension = path.extname(filePath).toLowerCase();
  if (documentReader.isOfficeDocumentExtension(extension)) {
    const document = await readDocument(filePath, null, "text");
    return documentReader.formatForChat(document);
  }
  if (stat.size > MAX_READ_BYTES) {
    throw new Error(`Fayl juda katta (${formatBytes(stat.size)}). Maksimal o'qish hajmi 512 KB.`);
  }
  const buffer = await fs.promises.readFile(filePath);
  if (buffer.subarray(0, 4096).includes(0)) {
    throw new Error("Bu fayl matn ko'rinishida o'qilmaydi.");
  }
  let content = buffer.toString("utf8");
  if (!TEXT_EXTENSIONS.has(extension) && extension !== "") {
    throw new Error(`Bu fayl turi matn sifatida qo'llab-quvvatlanmaydi: ${extension}`);
  }
  if (extension === ".json" || extension === ".jsonc") {
    try {
      content = JSON.stringify(JSON.parse(content), null, 2);
    } catch {}
  }
  let truncated = false;
  if (content.length > MAX_OUTPUT_CHARS) {
    content = content.slice(0, MAX_OUTPUT_CHARS);
    truncated = true;
  }
  const fenceLength = Math.max(3, ...(content.match(/`+/g) || []).map((run) => run.length + 1));
  const fence = "`".repeat(fenceLength);
  const language = extension.slice(1) || "text";
  return `Fayl: ${filePath}\n\n${fence}${language}\n${content}\n${fence}${truncated ? "\n\nMatnning davomi qisqartirildi." : ""}`;
}

async function openFile(query, directory = null, app = null) {
  const filePath = await resolveFilePath(query, directory);
  if (app) {
    return openApplication(app, { args: [filePath] });
  }
  if (path.extname(filePath).toLowerCase() === ".exe") {
    return runFile(filePath);
  }
  await appsApi.launch({ kind: "file", label: filePath, executable: "rundll32.exe", args: ["url.dll,FileProtocolHandler", filePath] });
  return `Ochildi: ${filePath}`;
}

async function openFolder(query, directory = null, app = null) {
  const folderPath = await resolveFolderPath(query, directory);
  if (app) {
    return openApplication(app, { args: [folderPath] });
  }
  await appsApi.launch({ kind: "folder", label: folderPath, executable: "explorer.exe", args: [folderPath] });
  return `Ochildi: ${folderPath}`;
}

async function createFolder(query, directory = "Desktop", app = null, open = true) {
  const cleaned = cleanText(query, 500);
  assertSafePath(cleaned);
  const desktop = desktopRoot();
  if (!desktop) throw new Error("Desktop papkasi topilmadi.");
  const base = resolveDirectory(directory || "Desktop");
  if (!base) throw new Error("Papka saqlanadigan mavjud papkani ko'rsating.");
  if (!pathInside(desktop, base)) throw new Error("Yangi papka faqat Desktop ichida yaratiladi.");

  let target;
  const known = splitKnownDirectory(cleaned);
  if (known) {
    if (known.label !== "Desktop") throw new Error("Yangi papka faqat Desktop ichida yaratiladi.");
    target = known.relative ? path.resolve(desktop, known.relative.replace(/[\\/]+/g, path.sep)) : path.resolve(desktop);
  } else if (path.isAbsolute(cleaned)) {
    target = path.normalize(cleaned);
  } else {
    target = path.resolve(base, cleaned);
  }

  const result = ensureDirectoryInside(desktop, target);
  if (open) {
    if (app) await openApplication(app, { args: [result.path] });
    else await appsApi.launch({ kind: "folder", label: result.path, executable: "explorer.exe", args: [result.path] });
  }
  return result.created
    ? `Papka yaratildi${open ? " va ochildi" : ""}: ${result.path}`
    : `Papka mavjud${open ? " va ochildi" : ""}: ${result.path}`;
}

async function createFile(name, directory = "Desktop", app = null, extension = "", open = true, data = null) {
  const cleanedName = cleanText(name, 200);
  const targetDirectory = resolveDirectory(directory || "Desktop", { create: true });
  if (!targetDirectory) throw new Error("Fayl saqlanadigan mavjud papkani ko'rsating.");
  const operation = {
    type: "create_file",
    query: cleanedName,
    directory: targetDirectory,
    app: app || "",
    extension,
    data,
  };
  const validation = officeAgentApi.validateOfficeRequest(operation);
  if (validation && !validation.complete) throw new Error(validation.question);
  const filePath = validation
    ? await officeAgentApi.createSmartOfficeFile(operation)
    : await officeFilesApi.createOfficeFile({
        name: cleanedName,
        directory: targetDirectory,
        app: app || "",
        extension,
      });
  if (open === false) return `Yaratildi: ${filePath}`;
  if (app) await openApplication(app, { args: [filePath] });
  else await openFile(filePath);
  return `Yaratildi va ochildi: ${filePath}`;
}

async function runFile(query, directory = null, args = []) {
  const filePath = await resolveFilePath(query, directory);
  if (path.extname(filePath).toLowerCase() !== ".exe") {
    throw new Error("Ijro etish faqat mavjud .exe fayllari uchun qo'llanadi.");
  }
  assertSafeExecutable(filePath);
  const resolved = {
    kind: "app",
    label: filePath,
    executable: filePath,
    args: safeArgs(args),
    cwd: path.dirname(filePath),
  };
  await appsApi.launch(resolved);
  return `Ijro etildi: ${filePath}`;
}

async function openPath(value) {
  const cleaned = appsApi.cleanTarget(value);
  if (!cleaned) throw new Error("Ochiladigan fayl yoki papkani ko'rsating.");
  assertSafePath(cleaned);
  const directory = resolveDirectory(cleaned);
  if (directory) return openFolder(directory);
  const expanded = appsApi.expandPath(cleaned);
  if (path.isAbsolute(expanded) && fs.existsSync(expanded)) {
    return fs.statSync(expanded).isDirectory() ? openFolder(expanded) : openFile(expanded);
  }
  if (path.isAbsolute(expanded)) throw fileOrFolderNotFound();
  const [match] = await searchFiles({ query: cleaned, includeDirectories: true, limit: 1 });
  if (!match) throw fileOrFolderNotFound();
  return match.type === "folder" ? openFolder(match.path) : openFile(match.path);
}

async function openTarget(value) {
  const cleaned = appsApi.cleanTarget(value);
  if (!cleaned) throw new Error("Ochiladigan dastur yoki faylni ko'rsating.");
  if (browserApi.resolveBrowserKey(cleaned) || appsApi.resolveApplicationKey(cleaned)) {
    return openApplication(cleaned);
  }
  const directory = resolveDirectory(cleaned);
  if (directory) return openPath(directory);
  const expanded = assertSafePath(cleaned);
  if (path.isAbsolute(expanded) && fs.existsSync(expanded)) return openPath(expanded);
  const existingPath = appsApi.findExistingPath(cleaned);
  if (existingPath) return openPath(existingPath);
  if (/[\\/]/.test(cleaned) || (!/\s/.test(cleaned) && /\.[a-z0-9]{1,10}$/i.test(cleaned))) return openPath(cleaned);
  const application = await resolveUniversalApplication(cleaned);
  if (application) return openApplication(cleaned);
  return openPath(cleaned);
}

async function listApplications(query = "", limit = 15) {
  const matches = query
    ? await searchApplications(query, limit)
    : deduplicateApplications(await getApplicationCatalog()).slice(0, limit);
  if (!matches.length) return "Mos dastur topilmadi.";
  return matches.map((app, index) => `${index + 1}. ${app.name}`).join("\n");
}

async function executeOperation(operation) {
  if (!operation || typeof operation !== "object") throw new Error("Amal tavsifi noto'g'ri.");
  const type = String(operation.type || "").trim().toLowerCase();
  if (type === "open_app") {
    return openApplication(cleanText(operation.app), {
      args: operation.args,
      profile: operation.profile || null,
      url: operation.url || null,
      query: operation.query || null,
      action: operation.action || "open",
    });
  }
  if (type === "open_file") {
    return openFile(cleanText(operation.query), operation.directory || null, operation.app || null);
  }
  if (type === "open_folder") {
    return openFolder(cleanText(operation.query), operation.directory || null, operation.app || null);
  }
  if (type === "create_folder") {
    return createFolder(
      cleanText(operation.query || operation.name),
      operation.directory || "Desktop",
      operation.app || null,
      operation.open !== false,
    );
  }
  if (type === "create_file") {
    return createFile(
      cleanText(operation.query || operation.name),
      operation.directory || "Desktop",
      operation.app || null,
      operation.extension || operation.format || "",
      operation.open !== false,
      operation.data || null,
    );
  }
  if (type === "find_files") {
    const files = await searchFiles(operation);
    return formatFiles(files);
  }
  if (type === "read_file") {
    return readFile(cleanText(operation.query), operation.directory || null);
  }
  if (type === "run_file") {
    return runFile(cleanText(operation.query), operation.directory || null, operation.args);
  }
  if (type === "open_path") {
    return openPath(cleanText(operation.query || operation.directory));
  }
  if (type === "open_url") {
    return browserApi.openBrowser({ browser: operation.browser || "chrome", profile: operation.profile || null, url: cleanText(operation.url, 2000) });
  }
  if (type === "browser") {
    return browserApi.openBrowser({
      browser: operation.browser || "chrome",
      profile: operation.profile || null,
      action: operation.action || "open",
      site: operation.site || null,
      query: operation.query || null,
      url: operation.url || null,
    });
  }
  if (type === "list_apps") {
    return listApplications(operation.query || "", operation.limit || 15);
  }
  throw new Error(`Qo'llab-quvvatlanmaydigan amal: ${type || "ko'rsatilmagan"}`);
}

async function executeOperations(operations) {
  if (!Array.isArray(operations) || !operations.length) {
    throw new Error("Bajarish uchun hech qanday amal berilmadi.");
  }
  const results = [];
  for (const operation of operations.slice(0, 8)) {
    try {
      results.push(await executeOperation(operation));
    } catch (error) {
      results.push(error.code === "FILE_OR_FOLDER_NOT_FOUND" ? FILE_OR_FOLDER_NOT_FOUND : `Xato: ${error.message || "Amal bajarilmadi."}`);
    }
  }
  return results.join("\n\n");
}

module.exports = {
  knownFolders,
  resolveDirectory,
  extractDesktopFolderRequest,
  searchApplications,
  resolveUniversalApplication,
  openApplication,
  searchFiles,
  resolveFilePath,
  resolveFolderPath,
  readDocument,
  readFile,
  openFile,
  openFolder,
  createFolder,
  createFile,
  runFile,
  openPath,
  openTarget,
  listApplications,
  executeOperation,
  executeOperations,
};
