const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const IGNORED_DIRECTORIES = new Set([
  "node_modules", ".git", ".svn", ".hg", "dist", "build", "out", "coverage", ".next", ".nuxt",
  ".cache", ".turbo", ".parcel-cache", ".venv", "venv", "__pycache__", ".pytest_cache", ".mypy_cache",
  "target", "bin", "obj", ".idea", ".vscode-test",
]);
const SOURCE_EXTENSIONS = new Set([
  ".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs", ".mts", ".cts", ".html", ".htm", ".css", ".scss",
  ".sass", ".less", ".py", ".json", ".jsonc", ".md", ".txt", ".xml", ".yaml", ".yml", ".toml", ".ini", ".cfg",
  ".java", ".cs", ".cpp", ".c", ".h", ".php", ".rb", ".go", ".rs", ".sql", ".vue", ".svelte", ".svg", ".astro",
  ".kt", ".kts", ".swift", ".dart", ".r", ".scala", ".ex", ".exs", ".erl", ".hrl", ".clj", ".cljs",
  ".hs", ".lua", ".pl", ".sh", ".bash", ".bat", ".cmd", ".ps1", ".gradle", ".csv", ".tsv",
  ".graphql", ".gql", ".proto", ".properties",
]);
const ALLOWED_DOT_FILES = new Set([".gitignore", ".gitattributes", ".editorconfig", ".npmrc", ".prettierrc"]);
const ALLOWED_NAMED_FILES = new Set(["dockerfile", "makefile", "procfile", "gemfile", "rakefile", "jenkinsfile", "license", "notice"]);
const MAX_PROJECT_CHANGES = 50;
const KEY_FILES = new Set([
  "package.json", "tsconfig.json", "vite.config.js", "vite.config.ts", "next.config.js", "next.config.mjs",
  "angular.json", "svelte.config.js", "requirements.txt", "pyproject.toml", "setup.py", "manage.py",
  "index.html", "README.md", "tailwind.config.js", "tailwind.config.ts",
]);
const RESERVED_NAMES = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

function posixPath(value) {
  return String(value || "").split(path.sep).join("/");
}

function safeProjectRelative(value, folder = false) {
  let relative = String(value || "").trim().replace(/\\/g, "/");
  if (!relative || relative.length > 240 || /[\0<>:"|?*]/.test(relative)) {
    throw new Error("Loyiha ichidagi fayl yo'li noto'g'ri.");
  }
  if (relative.startsWith("/") || path.win32.isAbsolute(relative) || /^[a-z]:/i.test(relative)) {
    throw new Error("Loyiha fayli faqat loyiha ichidagi nisbiy yo'l bo'lishi kerak.");
  }
  relative = path.posix.normalize(relative).replace(/^\.\//, "").replace(/\/$/, "");
  const segments = relative.split("/");
  if (!relative || relative === "." || segments.some((segment) => !segment || segment === "." || segment === "..")) {
    throw new Error("Loyiha tashqarisiga chiqish taqiqlangan.");
  }
  for (const segment of segments) {
    if (RESERVED_NAMES.test(segment.split(".")[0]) || /[. ]$/.test(segment)) {
      throw new Error("Windows uchun noto'g'ri fayl yoki papka nomi.");
    }
  }
  if (segments.some((segment) => IGNORED_DIRECTORIES.has(segment.toLowerCase()) || segment === ".git")) {
    throw new Error("node_modules, .git va build papkalariga fayl yaratilmaydi.");
  }
  if (segments.some((segment) => /^\.env(?:\.|$)/i.test(segment))) {
    throw new Error("Maxfiy .env fayllarini yaratish yoki o'zgartirish taqiqlangan.");
  }
  const baseName = path.posix.basename(relative).toLowerCase();
  if (!folder && !SOURCE_EXTENSIONS.has(path.posix.extname(relative).toLowerCase()) && !ALLOWED_DOT_FILES.has(baseName) && !ALLOWED_NAMED_FILES.has(baseName)) {
    throw new Error(`Qo'llab-quvvatlanmaydigan fayl kengaytmasi: ${path.posix.extname(relative) || "ko'rsatilmagan"}`);
  }
  return relative;
}

function assertSafeProjectRoot(root) {
  if (path.parse(root).root === root) {
    throw new Error("Disk ildiz papkasi loyiha papkasi sifatida tanlanmaydi.");
  }
  const protectedRoots = [process.env.SystemRoot || "C:\\Windows", process.env.ProgramFiles, process.env["ProgramFiles(x86)"], process.env.ProgramW6432]
    .filter(Boolean)
    .map((value) => path.resolve(value));
  for (const protectedRoot of protectedRoots) {
    const relative = path.relative(protectedRoot, root);
    if (!relative || (!relative.startsWith("..") && !path.isAbsolute(relative))) {
      throw new Error("Tizim papkalariga loyiha yozish taqiqlangan.");
    }
  }
}

function resolveProjectDirectory(value) {
  const input = String(value || "").trim();
  if (!input || input.length > 1000 || /[\0\r\n]/.test(input)) {
    throw new Error("Loyiha papkasining manzilini ko'rsating.");
  }
  if (/^(?:\\\\|\/\/)/.test(input)) {
    throw new Error("Tarmoq (UNC) yo'li orqali loyiha yaratilmaydi.");
  }
  const desktop = path.join(os.homedir(), "Desktop");
  const normalized = input.replace(/[\\/]+$/, "");
  const aliases = { desktop, "ish stoli": desktop, ishstoli: desktop, "рабочий стол": desktop };
  if (aliases[normalized.toLocaleLowerCase("uz")]) return path.resolve(aliases[normalized.toLocaleLowerCase("uz")]);
  const expanded = normalized === "~" ? os.homedir() : normalized.startsWith("~/") || normalized.startsWith("~\\")
    ? path.join(os.homedir(), normalized.slice(2))
    : normalized;
  const rooted = path.isAbsolute(expanded) || /^[a-z]:/i.test(expanded) || expanded.startsWith("\\")
    ? expanded
    : /^(?:Desktop|Ish stoli)[\\/]/i.test(expanded)
      ? path.join(desktop, expanded.replace(/^[^\\/]+[\\/]/, ""))
      : path.join(desktop, expanded);
  const resolved = path.resolve(rooted);
  assertSafeProjectRoot(resolved);
  if (/[<>:"|?*]/.test(path.basename(resolved))) {
    throw new Error("Loyiha papkasi nomida taqiqlangan belgilar bor.");
  }
  return resolved;
}

async function readJson(filePath) {
  try {
    const stat = await fs.promises.stat(filePath);
    if (!stat.isFile() || stat.size > 1024 * 1024) return null;
    return JSON.parse(await fs.promises.readFile(filePath, "utf8"));
  } catch {
    return null;
  }
}

function detectStack(packageJson, files, extensionCounts) {
  const dependencies = { ...(packageJson?.dependencies || {}), ...(packageJson?.devDependencies || {}) };
  let stack = "Universal loyiha";
  if (dependencies.next) stack = "Next.js";
  else if (dependencies.react) stack = "React";
  else if (dependencies["@angular/core"]) stack = "Angular";
  else if (dependencies.vue) stack = "Vue";
  else if (dependencies.svelte) stack = "Svelte";
  else if (files.includes("manage.py")) stack = "Django";
  else if (dependencies.flask || files.includes("app.py")) stack = "Python";
  else if (files.includes("pyproject.toml") || files.includes("requirements.txt")) stack = "Python";
  else if (files.includes("index.html")) stack = "Vanilla JS / HTML / CSS";
  else if (packageJson) stack = "Node.js";
  const typescript = Boolean(dependencies.typescript || files.includes("tsconfig.json") || extensionCounts[".ts"] || extensionCounts[".tsx"]);
  return { stack, typescript, dependencies };
}

function chooseConventions(stack, typescript, directories, files) {
  const directorySet = new Set(directories);
  const fileSet = new Set(files);
  const has = (value) => directorySet.has(value);
  const firstExisting = (values) => values.find(has) || "";
  const isFrontend = /React|Next\.js|Angular|Vue|Svelte|Vanilla|Node\.js/.test(stack);
  const sourceDirectory = firstExisting(["src", "app", "lib"]);
  const componentDirectory = isFrontend
    ? firstExisting(["src/components", "components", "src/component", "src/widgets"]) || (has("src") ? "src/components" : "components")
    : sourceDirectory;
  const styleDirectory = firstExisting(["src/styles", "styles", "src/css", "css", "src/assets/styles"]);
  const publicDirectory = firstExisting(["public", "static"]) || (isFrontend ? "public" : "");
  const testDirectory = firstExisting(["src/__tests__", "__tests__", "tests", "src/tests"]) || "tests";
  const pythonPackage = files
    .filter((file) => file.endsWith("/__init__.py"))
    .map((file) => path.posix.dirname(file))
    .sort((left, right) => left.length - right.length)[0] || "";
  const componentExtension = typescript ? ".tsx" : ".jsx";
  return {
    sourceDirectory: pythonPackage || sourceDirectory,
    componentDirectory,
    styleDirectory,
    publicDirectory,
    testDirectory,
    componentExtension,
    cssModules: [...fileSet].some((file) => file.endsWith(".module.css")),
  };
}

async function scanProject(directory) {
  const root = await fs.promises.realpath(directory);
  assertSafeProjectRoot(root);
  const stat = await fs.promises.stat(root);
  if (!stat.isDirectory()) throw new Error("Tahlil qilish uchun mavjud loyiha papkasini ko'rsating.");
  const directories = [];
  const files = [];
  const extensionCounts = {};
  const state = { entries: 0, truncated: false, nodeModulesPresent: false };

  async function walk(current, depth) {
    if (depth > 5 || state.entries >= 8000) {
      state.truncated = true;
      return;
    }
    let entries;
    try {
      entries = await fs.promises.readdir(current, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((left, right) => left.name.localeCompare(right.name));
    for (const entry of entries) {
      if (state.entries >= 8000) {
        state.truncated = true;
        return;
      }
      state.entries += 1;
      if (entry.isSymbolicLink()) continue;
      const fullPath = path.join(current, entry.name);
      const relative = posixPath(path.relative(root, fullPath));
      if (entry.isDirectory()) {
        if (IGNORED_DIRECTORIES.has(entry.name.toLowerCase())) {
          if (entry.name.toLowerCase() === "node_modules") state.nodeModulesPresent = true;
          continue;
        }
        if (directories.length < 250) directories.push(relative);
        await walk(fullPath, depth + 1);
      } else if (entry.isFile()) {
        if (files.length < 500) files.push(relative);
        const extension = path.extname(entry.name).toLowerCase() || "<none>";
        extensionCounts[extension] = (extensionCounts[extension] || 0) + 1;
      }
    }
  }

  await walk(root, 0);
  const packageJson = await readJson(path.join(root, "package.json"));
  const detected = detectStack(packageJson, files, extensionCounts);
  const keyFiles = files.filter((file) => KEY_FILES.has(path.posix.basename(file))).slice(0, 30);
  const sortedExtensions = Object.fromEntries(Object.entries(extensionCounts)
    .sort((left, right) => right[1] - left[1])
    .slice(0, 20));
  return {
    root,
    name: path.basename(root),
    exists: true,
    stack: detected.stack,
    stackLabel: `${detected.stack}${detected.typescript && !/Angular/.test(detected.stack) ? " + TypeScript" : ""}`,
    typescript: detected.typescript,
    packageManager: fs.existsSync(path.join(root, "pnpm-lock.yaml")) ? "pnpm" : fs.existsSync(path.join(root, "yarn.lock")) ? "yarn" : packageJson ? "npm" : null,
    dependencies: Object.keys(detected.dependencies).slice(0, 80),
    directories,
    files,
    keyFiles,
    extensionCounts: sortedExtensions,
    nodeModulesPresent: state.nodeModulesPresent,
    truncated: state.truncated,
    conventions: chooseConventions(detected.stack, detected.typescript, directories, files),
  };
}

async function analyzeProjectTarget(value, requestedStack = "") {
  const resolved = resolveProjectDirectory(value);
  try {
    const stat = await fs.promises.stat(resolved);
    if (!stat.isDirectory()) throw new Error("Ko'rsatilgan manzil papka emas.");
    return scanProject(resolved);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }

  const name = safeProjectRelative(path.basename(resolved), true);
  const parentPath = path.dirname(resolved);
  const parent = await fs.promises.realpath(parentPath);
  const parentStat = await fs.promises.stat(parent);
  if (!parentStat.isDirectory()) throw new Error("Yangi loyiha uchun tegishli papka mavjud bo'lishi kerak.");
  const requested = String(requestedStack || "").trim().slice(0, 200);
  const stack = requested || "AI tanlaydigan texnologiya";
  const typescript = /\btypescript\b/i.test(requested);
  const root = path.join(parent, name);
  assertSafeProjectRoot(root);
  return {
    root,
    name,
    exists: false,
    stack,
    stackLabel: `${stack}${typescript && !/typescript/i.test(stack) ? " + TypeScript" : ""}`,
    typescript,
    packageManager: null,
    dependencies: [],
    directories: [],
    files: [],
    keyFiles: [],
    extensionCounts: {},
    nodeModulesPresent: false,
    truncated: false,
    conventions: {
      sourceDirectory: "",
      componentDirectory: "",
      styleDirectory: "",
      publicDirectory: "",
      testDirectory: "",
      componentExtension: typescript ? ".tsx" : ".jsx",
      cssModules: false,
    },
  };
}

function inferChangeKind(change) {
  if (change.kind) return String(change.kind).toLowerCase();
  const relative = String(change.path || "").replace(/\\/g, "/").toLowerCase();
  const extension = path.posix.extname(relative);
  if (/(?:^|\/)(?:__tests__|tests?|spec)(?:\/|$)|\.(?:test|spec)\.[a-z0-9]+$/.test(relative)) return "test";
  if ([".css", ".scss", ".sass", ".less"].includes(extension)) return "style";
  if ([".jsx", ".tsx"].includes(extension)) return /(?:^|\/)(?:pages?|app|views?)(?:\/|$)/.test(relative) ? "page" : "component";
  if ([".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".ico"].includes(extension)) return "asset";
  if (extension === ".py") return "python";
  if ([".html", ".htm"].includes(extension)) return "page";
  return "source";
}

function normalizeProjectPlan(analysis, changes) {
  if (!Array.isArray(changes) || !changes.length || changes.length > MAX_PROJECT_CHANGES) {
    throw new Error(`Loyiha uchun 1 tadan ${MAX_PROJECT_CHANGES} tagacha fayl yoki papka rejasini tayyorlang.`);
  }
  const seen = new Set();
  return changes.map((change) => {
    if (!change || typeof change !== "object") throw new Error("Loyiha o'zgarishi noto'g'ri.");
    const type = change.type === "folder" ? "folder" : "file";
    if (type === "folder") {
      const relative = safeProjectRelative(change.path, true);
      if (seen.has(relative.toLowerCase())) throw new Error(`Takroriy reja yo'li: ${relative}`);
      seen.add(relative.toLowerCase());
      return { type, path: relative };
    }
    if (typeof change.content !== "string" || !change.content.trim() || change.content.length > 200_000 || change.content.includes("\0")) {
      throw new Error("Har bir fayl uchun AI tomonidan tayyorlangan, 200 KB dan kichik bo'sh bo'lmagan matn kerak.");
    }
    const relative = safeProjectRelative(change.path);
    if (seen.has(relative.toLowerCase())) throw new Error(`Takroriy reja yo'li: ${relative}`);
    seen.add(relative.toLowerCase());
    return { type, path: relative, content: change.content, kind: inferChangeKind(change) };
  });
}

function formatAnalysis(analysis) {
  const directories = analysis.directories.slice(0, 12).join(", ") || "ildiz papka";
  const extensions = Object.entries(analysis.extensionCounts).slice(0, 8).map(([extension, count]) => `${extension}: ${count}`).join(", ");
  return [
    `Loyiha: ${analysis.name}`,
    `Stack: ${analysis.stackLabel}`,
    `Papkalar: ${analysis.exists === false ? "AI rejalashtiradi" : directories}`,
    `Fayl turlari: ${extensions || "aniqlanmadi"}`,
    `node_modules: ${analysis.nodeModulesPresent ? "mavjud, tahlildan chiqarildi" : "topilmadi"}`,
    `Komponent joylashuvi: ${analysis.conventions.componentDirectory || "loyiha ildizi"}`,
    `Stil joylashuvi: ${analysis.conventions.styleDirectory || analysis.conventions.componentDirectory || "loyiha ildizi"}`,
  ].join("\n");
}

function formatPlanConfirmation(analysis, changes, draft = {}) {
  const list = changes.map((change, index) => `${index + 1}. ${change.path}${change.type === "folder" ? " (papka)" : ""}`).join("\n");
  const summary = String(draft.summary || "").trim().slice(0, 1500);
  const target = analysis.exists === false
    ? `Yangi loyiha: ${analysis.name}\nStack: ${draft.stack || analysis.stackLabel}\nPapka: ${analysis.root}`
    : `Mavjud loyiha: ${analysis.name}\nStack: ${analysis.stackLabel}\nPapka: ${analysis.root}`;
  return [target, summary, list, "Mana shu loyiha uchun quyidagi arxitekturani rejalashtirdim, yaratishga rozimisiz?"]
    .filter(Boolean)
    .join("\n");
}

function formatCreatedReport(root, changes) {
  const files = changes.filter((change) => change.type === "file");
  const list = files.map((change) => `- ${path.join(root, ...change.path.split("/"))}`).join("\n");
  return `Bajarildi. ${files.length} ta fayl diskda yaratildi.\nPapka: ${root}\n${list}`;
}

function assertInside(root, target) {
  const relative = path.relative(root, target);
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error("Loyiha tashqarisiga yozish taqiqlangan.");
  }
}

function ensureProjectDirectory(root, relative, createdDirectories) {
  let current = root;
  for (const segment of relative.replace(/\\/g, "/").split("/").filter(Boolean)) {
    current = path.join(current, segment);
    assertInside(root, current);
    try {
      const stat = fs.lstatSync(current);
      if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error("Loyiha ichidagi xavfsiz papka yo'li buzilgan.");
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      fs.mkdirSync(current);
      createdDirectories.push(current);
    }
  }
}

function prepareProjectRoot(directory, createdDirectories) {
  let root = resolveProjectDirectory(directory);
  try {
    fs.lstatSync(root);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    const parent = fs.realpathSync(path.dirname(root));
    if (!fs.statSync(parent).isDirectory()) throw new Error("Yangi loyiha uchun tegishli papka mavjud bo'lishi kerak.");
    root = path.join(parent, path.basename(root));
    assertSafeProjectRoot(root);
    safeProjectRelative(path.basename(root), true);
    try {
      fs.mkdirSync(root);
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      root = fs.realpathSync(root);
      assertSafeProjectRoot(root);
      if (!fs.statSync(root).isDirectory()) throw new Error("Ko'rsatilgan manzil papka emas.");
      return root;
    }
    createdDirectories.push(root);
    return root;
  }
  root = fs.realpathSync(root);
  assertSafeProjectRoot(root);
  if (!fs.statSync(root).isDirectory()) throw new Error("Ko'rsatilgan manzil papka emas.");
  return root;
}

async function applyProjectPlan(project) {
  const changes = normalizeProjectPlan(project.analysis, project.changes);
  const createdFiles = [];
  const createdDirectories = [];
  try {
    const root = prepareProjectRoot(project.directory, createdDirectories);
    for (const change of changes) {
      const target = path.resolve(root, ...change.path.split("/"));
      assertInside(root, target);
      const parent = path.dirname(target);
      const parentRelative = path.relative(root, parent);
      if (parentRelative) ensureProjectDirectory(root, parentRelative, createdDirectories);
      if (change.type === "folder") {
        ensureProjectDirectory(root, change.path, createdDirectories);
        continue;
      }
      try {
        const descriptor = fs.openSync(target, "wx");
        createdFiles.push(target);
        try {
          fs.writeFileSync(descriptor, change.content, "utf8");
        } finally {
          fs.closeSync(descriptor);
        }
      } catch (error) {
        if (error.code === "EEXIST") throw new Error(`Fayl allaqachon mavjud, ustidan yozilmadi: ${change.path}`);
        throw error;
      }
    }
    return changes;
  } catch (error) {
    for (const target of createdFiles.reverse()) {
      fs.rmSync(target, { force: true });
    }
    for (const target of createdDirectories.reverse()) {
      fs.rmdirSync(target);
    }
    throw error;
  }
}

module.exports = {
  SOURCE_EXTENSIONS,
  safeProjectRelative,
  resolveProjectDirectory,
  scanProject,
  analyzeProjectTarget,
  inferChangeKind,
  normalizeProjectPlan,
  formatAnalysis,
  formatPlanConfirmation,
  formatCreatedReport,
  applyProjectPlan,
};
