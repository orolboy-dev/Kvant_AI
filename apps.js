const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");

const CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_SHORTCUT_ENTRIES = 2000;

function normalizeAlias(value) {
  return String(value || "")
    .toLocaleLowerCase("uz")
    .replace(/[‘’ʻʼ`']/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, "")
    .trim();
}

function normalizeWords(value) {
  return String(value || "")
    .toLocaleLowerCase("uz")
    .replace(/[‘’ʻʼ`']/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

const APP_DEFINITIONS = {
  vscode: {
    aliases: ["vs code", "vscode", "visual studio code", "vs kod", "vskod", "code", "вс код", "вскод", "код вс"],
    executables: ["code.exe", "Code.exe"],
    directories: [
      "{localPrograms}/Microsoft VS Code",
      "{programFiles}/Microsoft VS Code",
      "{programFilesX86}/Microsoft VS Code",
    ],
  },
  qoder: {
    aliases: ["qoder", "qoder desktop", "кодер", "кодер десктоп", "kouder"],
    executables: ["Qoder.exe", "qoder.exe"],
    directories: [
      "{localPrograms}/Qoder",
      "{localAppData}/Qoder",
      "{programFiles}/Qoder",
      "{programFilesX86}/Qoder",
    ],
  },
  chrome: {
    aliases: ["chrome", "google chrome", "xrom", "хром", "гугл хром", "гуглхром"],
    executables: ["chrome.exe"],
    directories: [
      "{programFiles}/Google/Chrome/Application",
      "{programFilesX86}/Google/Chrome/Application",
      "{localAppData}/Google/Chrome/Application",
    ],
  },
  opera: {
    aliases: ["opera", "opera browser", "опера", "опера браузер"],
    executables: ["opera.exe", "launcher.exe"],
    directories: [
      "{localPrograms}/Opera",
      "{programFiles}/Operesoftware/Opera",
      "{programFiles}/Opera",
      "{programFilesX86}/Opera",
    ],
  },
  firefox: {
    aliases: ["firefox", "mozilla firefox", "фаерфокс", "мозилла фаерфокс", "фф"],
    executables: ["firefox.exe"],
    directories: [
      "{programFiles}/Mozilla Firefox",
      "{programFilesX86}/Mozilla Firefox",
    ],
  },
  edge: {
    aliases: ["edge", "microsoft edge", "майкрософт эдж", "эдж"],
    executables: ["msedge.exe"],
    directories: [
      "{programFiles}/Microsoft/Edge/Application",
      "{programFilesX86}/Microsoft/Edge/Application",
      "{localAppData}/Microsoft/Edge/Application",
    ],
  },
  brave: {
    aliases: ["brave", "brave browser", "брейв"],
    executables: ["brave.exe"],
    directories: [
      "{programFiles}/BraveSoftware/Brave-Browser/Application",
      "{programFilesX86}/BraveSoftware/Brave-Browser/Application",
      "{localAppData}/BraveSoftware/Brave-Browser/Application",
    ],
  },
  vivaldi: {
    aliases: ["vivaldi", "вивальди"],
    executables: ["vivaldi.exe"],
    directories: [
      "{localAppData}/Vivaldi/Application",
      "{programFiles}/Vivaldi/Application",
      "{programFilesX86}/Vivaldi/Application",
    ],
  },
  telegram: {
    aliases: ["telegram", "telegram desktop", "телеграм", "телеграм десктоп", "тг"],
    executables: ["Telegram.exe", "telegram.exe"],
    directories: [
      "{appData}/Telegram Desktop",
      "{programFiles}/Telegram Desktop",
      "{programFilesX86}/Telegram Desktop",
      "{localAppData}/Telegram Desktop",
    ],
  },
  word: {
    aliases: ["word", "microsoft word", "ворд", "майкрософт ворд", "мс ворд"],
    executables: ["WINWORD.EXE", "winword.exe"],
    directories: [
      "{programFiles}/Microsoft Office/root/Office16",
      "{programFiles}/Microsoft Office/root/Office15",
      "{programFiles}/Microsoft Office/Office16",
      "{programFiles}/Microsoft Office/Office15",
      "{programFilesX86}/Microsoft Office/root/Office16",
      "{programFilesX86}/Microsoft Office/root/Office15",
      "{programFilesX86}/Microsoft Office/Office16",
      "{programFilesX86}/Microsoft Office/Office15",
    ],
  },
  excel: {
    aliases: ["excel", "microsoft excel", "эксель", "экссель", "майкрософт эксель", "мс эксель"],
    executables: ["EXCEL.EXE", "excel.exe"],
    directories: [
      "{programFiles}/Microsoft Office/root/Office16",
      "{programFiles}/Microsoft Office/root/Office15",
      "{programFiles}/Microsoft Office/Office16",
      "{programFiles}/Microsoft Office/Office15",
      "{programFilesX86}/Microsoft Office/root/Office16",
      "{programFilesX86}/Microsoft Office/root/Office15",
      "{programFilesX86}/Microsoft Office/Office16",
      "{programFilesX86}/Microsoft Office/Office15",
    ],
  },
  powerpoint: {
    aliases: ["powerpoint", "power point", "microsoft powerpoint", "пауэрпоинт", "паверпоинт", "майкрософт пауэрпоинт", "пп"],
    executables: ["POWERPNT.EXE", "powerpnt.exe"],
    directories: [
      "{programFiles}/Microsoft Office/root/Office16",
      "{programFiles}/Microsoft Office/root/Office15",
      "{programFiles}/Microsoft Office/Office16",
      "{programFiles}/Microsoft Office/Office15",
      "{programFilesX86}/Microsoft Office/root/Office16",
      "{programFilesX86}/Microsoft Office/root/Office15",
      "{programFilesX86}/Microsoft Office/Office16",
      "{programFilesX86}/Microsoft Office/Office15",
    ],
  },
  publisher: {
    aliases: ["publisher", "microsoft publisher", "mspub", "паблишер", "майкрософт паблишер", "мс паблишер"],
    executables: ["MSPUB.EXE", "mspub.exe"],
    directories: [
      "{programFiles}/Microsoft Office/root/Office16",
      "{programFiles}/Microsoft Office/root/Office15",
      "{programFiles}/Microsoft Office/Office16",
      "{programFiles}/Microsoft Office/Office15",
      "{programFilesX86}/Microsoft Office/root/Office16",
      "{programFilesX86}/Microsoft Office/root/Office15",
      "{programFilesX86}/Microsoft Office/Office16",
      "{programFilesX86}/Microsoft Office/Office15",
    ],
  },
  acrobat: {
    aliases: ["adobe acrobat reader", "adobe acrobat", "acrobat reader", "acrobat", "pdf", "адобе акробат ридер", "адобе акробат", "акробат ридер", "акробат"],
    executables: ["AcroRd32.exe", "Acrobat.exe", "AcroRd.exe"],
    directories: [
      "{programFiles}/Adobe/Acrobat DC/Acrobat",
      "{programFiles}/Adobe/Acrobat Reader DC/Reader",
      "{programFiles}/Adobe/Reader DC/Reader",
      "{programFilesX86}/Adobe/Acrobat DC/Acrobat",
      "{programFilesX86}/Adobe/Acrobat Reader DC/Reader",
      "{programFilesX86}/Adobe/Reader DC/Reader",
      "{programFiles}/Adobe/Reader 11/Reader",
      "{programFilesX86}/Adobe/Reader 11/Reader",
    ],
  },
  abbyy: {
    aliases: ["abbyy finereader 12", "abbyy finereader", "finereader 12", "finereader", "abbyy", "абби финридер 12", "абби финридер", "финридер", "абби"],
    executables: ["FineReader.exe", "FineReader12.exe", "ABBYY FineReader.exe"],
    directories: [
      "{programFiles}/ABBYY FineReader 12",
      "{programFilesX86}/ABBYY FineReader 12",
      "{programFiles}/ABBYY FineReader",
      "{programFilesX86}/ABBYY FineReader",
    ],
  },
  postman: {
    aliases: ["postman", "постман"],
    executables: ["Postman.exe"],
    directories: [
      "{localAppData}/Postman",
      "{localPrograms}/Postman",
      "{programFiles}/Postman",
      "{programFilesX86}/Postman",
    ],
  },
  aimp: {
    aliases: ["aimp", "aimp3", "аимп", "аимп3"],
    executables: ["AIMP.exe", "AIMP3.exe"],
    directories: [
      "{programFiles}/AIMP",
      "{programFilesX86}/AIMP",
      "{localPrograms}/AIMP",
    ],
  },
  potplayer: {
    aliases: ["potplayer", "pot player", "потплеер", "потплейер", "пот плеер"],
    executables: ["PotPlayer.exe", "PotPlayerMini.exe", "PotPlayerMini64.exe"],
    directories: [
      "{programFiles}/DAUM Communications/PotPlayer",
      "{programFilesX86}/DAUM Communications/PotPlayer",
      "{programFiles}/PotPlayer",
      "{programFilesX86}/PotPlayer",
    ],
  },
  legacylauncher: {
    aliases: ["legacy launcher", "legacy minecraft launcher", "minecraft", "minecraft launcher", "legacy", "легаси лаунчер", "легаси майнкрафт лаунчер", "майнкрафт", "майнкрафт лаунчер", "легаси"],
    executables: ["Legacy Launcher.exe", "LegacyLauncher.exe", "LL.exe"],
    directories: [
      "{appData}/.minecraft/Legacy Launcher",
      "{appData}/.tlauncher/legacy/Minecraft",
      "{appData}/.tlauncher/legacy",
      "{localPrograms}/Legacy Launcher",
      "{programFiles}/Legacy Launcher",
      "{programFilesX86}/Legacy Launcher",
      "{appData}/Legacy Launcher",
      "{userProfile}/Legacy Launcher",
    ],
  },
  totalcommander: {
    aliases: ["total commander", "total cmd", "totalcommand", "tc", "тотал коммандер", "тотал команд", "тотальный командир", "тк"],
    executables: ["TOTALCMD.EXE", "TOTALCMD64.EXE", "Total Commander.exe"],
    directories: [
      "{programFiles}/Total Commander",
      "{programFilesX86}/Total Commander",
      "{programFiles}/TotalCmd",
      "{localPrograms}/Total Commander",
    ],
  },
  calculator: {
    aliases: ["calculator", "calc", "kalkulyator", "old calculator", "old calculator for windows 10", "windows calculator", "калькулятор", "стандартный калькулятор"],
    executables: ["calc.exe", "Calculator.exe"],
    directories: [
      "{windows}/System32",
      "{windows}/SysWOW64",
      "{localAppData}/Microsoft/WindowsApps",
    ],
  },
  youcam: {
    aliases: ["cyberlink youcam 5", "cyberlink youcam", "youcam 5", "youcam", "киберлинк юкам 5", "киберлинк юкам", "юкам"],
    executables: ["YouCam.exe", "YouCam5.exe", "CyberLink YouCam.exe"],
    directories: [
      "{programFiles}/CyberLink/YouCam5",
      "{programFilesX86}/CyberLink/YouCam5",
      "{programFiles}/CyberLink/YouCam 5",
      "{programFilesX86}/CyberLink/YouCam 5",
      "{programFiles}/CyberLink/YouCam",
      "{programFilesX86}/CyberLink/YouCam",
    ],
  },
  sevenzip: {
    aliases: ["7-zip", "7 zip", "seven zip", "7z", "7зип", "семь зип"],
    executables: ["7zFM.exe", "7z.exe", "7zg.exe"],
    directories: [
      "{programFiles}/7-Zip",
      "{programFilesX86}/7-Zip",
    ],
  },
  winrar: {
    aliases: ["winrar", "win rar", "rar", "винрар", "вин рар"],
    executables: ["WinRAR.exe", "Rar.exe"],
    directories: [
      "{programFiles}/WinRAR",
      "{programFilesX86}/WinRAR",
      "{localPrograms}/WinRAR",
    ],
  },
};

const localAppData = process.env.LOCALAPPDATA || "";
const appData = process.env.APPDATA || "";
const DIRECTORY_VALUES = {
  programFiles: process.env.ProgramFiles || "C:\\Program Files",
  programFilesX86: process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)",
  localAppData,
  appData,
  programData: process.env.PROGRAMDATA || "C:\\ProgramData",
  localPrograms: localAppData ? path.join(localAppData, "Programs") : "",
  windows: process.env.WINDIR || "C:\\Windows",
  userProfile: os.homedir(),
};

const APP_ALIASES = {};
for (const [key, definition] of Object.entries(APP_DEFINITIONS)) {
  const names = [
    key,
    ...definition.aliases,
    ...definition.executables,
    ...definition.executables.map((executable) => path.basename(executable, path.extname(executable))),
  ];
  for (const name of names) {
    APP_ALIASES[normalizeAlias(name)] = key;
  }
}

const DESKTOP_ALIASES = new Set([
  "desktop",
  "ish stoli",
  "ish stol",
  "rabochiy stol",
  "рабочий стол",
  "раб стол",
].map(normalizeAlias));

const applicationCache = new Map();

function resolveApplicationKey(value) {
  const normalized = normalizeAlias(value);
  const withoutSuffix = normalized.replace(/(?:ni|yi)$/u, "");
  return APP_ALIASES[normalized]
    || (withoutSuffix !== normalized ? APP_ALIASES[withoutSuffix] : null)
    || null;
}

function isDesktopAlias(value) {
  return DESKTOP_ALIASES.has(normalizeAlias(cleanTarget(value)));
}

function cleanTarget(value) {
  return String(value || "")
    .trim()
    .replace(/^['"]|['"]$/g, "")
    .replace(/\s+(?:faylini|papkasini|papkani|dasturini|ilovani|programmini|файл|папку|папка|программу|приложение|file|folder|app|application)$/iu, "")
    .replace(/['’ʼ](?:ni|yi)$/iu, "")
    .replace(/[.!?]+$/g, "")
    .trim();
}

function parseOpenRequest(text) {
  const cleaned = String(text || "").trim().replace(/[.!?]+$/g, "");
  const suffixMatch = cleaned.match(/^(.*?)\s+(?:och(?:ib\s+(?:ber|yubor))?|ishga\s+tushir(?:ib\s+(?:ber|yubor))?|start\s+qil)\s*$/iu);
  const prefixMatch = cleaned.match(/^(?:открой|открыть|запусти|запустить|open|launch|run|start)\s+(.+)$/iu);
  const target = cleanTarget(suffixMatch?.[1] || prefixMatch?.[1] || "");
  if (target) {
    return target;
  }

  const bareTarget = cleanTarget(cleaned);
  return resolveApplicationKey(bareTarget) || isDesktopAlias(bareTarget) ? bareTarget : null;
}

function expandPath(value) {
  let expanded = String(value || "").trim().replace(/^['"]|['"]$/g, "");
  expanded = expanded.replace(/%([^%]+)%/g, (match, name) => process.env[name] || match);
  if (expanded === "~") {
    expanded = os.homedir();
  } else if (/^~[\\/]/.test(expanded)) {
    expanded = path.join(os.homedir(), expanded.slice(2));
  }
  return path.normalize(expanded);
}

function pathCandidates(value) {
  const expanded = expandPath(value);
  if (path.isAbsolute(expanded)) {
    return [expanded];
  }

  const desktopRelative = expanded.replace(/^(?:desktop|ish\s*stoli(?:dagi)?|ish\s*stol|рабочий\s*стол)(?:\s+|[\\/])+/iu, "");
  return [...new Set([
    path.join(os.homedir(), expanded),
    path.join(os.homedir(), "Desktop", expanded),
    path.join(os.homedir(), "Desktop", desktopRelative),
    path.join(process.cwd(), expanded),
  ])];
}

function findExistingPath(value) {
  return pathCandidates(value).find((candidate) => fs.existsSync(candidate)) || null;
}

function findOnPath(executable) {
  if (!/^[a-z0-9._+-]+$/i.test(executable)) {
    return null;
  }

  const result = spawnSync("where.exe", [executable], {
    encoding: "utf8",
    windowsHide: true,
    timeout: 5000,
  });
  if (result.status !== 0 || typeof result.stdout !== "string") {
    return null;
  }

  return result.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line && fs.existsSync(line)) || null;
}

function applicationDirectories(key) {
  const definition = APP_DEFINITIONS[key];
  if (!definition) {
    return [];
  }

  return definition.directories.map((template) => {
    let expanded = template;
    for (const [name, value] of Object.entries(DIRECTORY_VALUES)) {
      if (expanded.includes(`{${name}}`) && !value) {
        return null;
      }
      expanded = expanded.split(`{${name}}`).join(value);
    }
    return path.normalize(expanded);
  }).filter(Boolean);
}

function shortcutMatches(filename, aliases) {
  const words = normalizeWords(path.basename(filename, path.extname(filename)));
  return aliases.some((alias) => {
    const phrase = normalizeWords(alias);
    if (!phrase) {
      return false;
    }
    return words === phrase
      || words.startsWith(`${phrase} `)
      || words.endsWith(` ${phrase}`)
      || words.includes(` ${phrase} `);
  });
}

function collectShortcuts(directory, aliases, matches, budget) {
  if (!directory || budget.remaining <= 0) {
    return;
  }

  let entries;
  try {
    entries = fs.readdirSync(directory, { withFileTypes: true });
  } catch {
    return;
  }

  for (const entry of entries) {
    if (budget.remaining <= 0) {
      return;
    }
    budget.remaining -= 1;
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      collectShortcuts(fullPath, aliases, matches, budget);
    } else if (entry.isFile() && path.extname(entry.name).toLowerCase() === ".lnk" && shortcutMatches(entry.name, aliases)) {
      matches.push(fullPath);
    }
  }
}

function resolveShortcut(shortcut) {
  if (process.platform !== "win32") {
    return null;
  }

  const script = "$shortcut = (New-Object -ComObject WScript.Shell).CreateShortcut($env:KVANT_SHORTCUT); [Console]::OutputEncoding = [System.Text.Encoding]::UTF8; [Console]::Write($shortcut.TargetPath)";
  const result = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
    env: { ...process.env, KVANT_SHORTCUT: shortcut },
    encoding: "utf8",
    windowsHide: true,
    timeout: 5000,
  });
  if (result.status !== 0 || typeof result.stdout !== "string") {
    return null;
  }

  const target = result.stdout.trim().replace(/^['"]|['"]$/g, "");
  if (!target || path.extname(target).toLowerCase() !== ".exe" || !fs.existsSync(target)) {
    return null;
  }

  const normalizedTarget = path.normalize(target).toLowerCase();
  const installerDirectory = path.join(DIRECTORY_VALUES.windows, "Installer").toLowerCase() + path.sep;
  return normalizedTarget.startsWith(installerDirectory) ? null : target;
}

function findApplicationShortcut(key) {
  const definition = APP_DEFINITIONS[key];
  const aliases = [
    ...definition.aliases,
    ...definition.executables.map((executable) => path.basename(executable, path.extname(executable))),
  ];
  const roots = [
    appData ? path.join(appData, "Microsoft", "Windows", "Start Menu", "Programs") : null,
    process.env.PROGRAMDATA ? path.join(process.env.PROGRAMDATA, "Microsoft", "Windows", "Start Menu", "Programs") : null,
    path.join(os.homedir(), "Desktop"),
  ].filter(Boolean);
  const matches = [];
  const budget = { remaining: MAX_SHORTCUT_ENTRIES };
  for (const root of roots) {
    collectShortcuts(root, aliases, matches, budget);
  }

  for (const shortcut of matches) {
    const target = resolveShortcut(shortcut);
    if (target) {
      return target;
    }
  }
  return null;
}

function findApplication(alias) {
  const key = resolveApplicationKey(alias);
  if (!key) {
    return null;
  }

  const cached = applicationCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }

  const definition = APP_DEFINITIONS[key];
  const directories = applicationDirectories(key);
  let found = null;

  for (const executable of definition.executables) {
    for (const directory of directories) {
      const candidate = path.join(directory, executable);
      if (fs.existsSync(candidate)) {
        found = candidate;
        break;
      }
    }
    if (!found) {
      found = findOnPath(executable);
    }
    if (found) {
      break;
    }
  }

  if (!found) {
    found = findApplicationShortcut(key);
  }

  applicationCache.set(key, { value: found, expiresAt: Date.now() + CACHE_TTL_MS });
  return found;
}

function isSafeCommandTarget(value) {
  return value.length <= 120
    && /^[a-z0-9][a-z0-9 ._+()-]*$/i.test(value)
    && !/[&|<>^%!"`\r\n]/.test(value);
}

function desktopPath() {
  const desktop = path.join(os.homedir(), "Desktop");
  return fs.existsSync(desktop) ? desktop : null;
}

function resolveTarget(value) {
  const target = cleanTarget(value);
  if (!target) {
    throw new Error("Ochiladigan dastur yoki fayl yo'lini ko'rsating.");
  }
  if (/[\r\n]/.test(target)) {
    throw new Error("Noto'g'ri ochish buyrug'i.");
  }
  if (/^(?:\\\\|\/\/)/.test(target) || /^(?:\\\\|\/\/)/.test(expandPath(target))) {
    throw new Error("Tarmoq (UNC) yo'llari xavfsizlik uchun ochilmaydi.");
  }

  const applicationKey = resolveApplicationKey(target);
  const applicationLabel = applicationKey ? APP_DEFINITIONS[applicationKey].aliases[0] : target;
  if (applicationKey === "telegram") {
    const appDataExecutable = process.env.APPDATA
      ? path.join(process.env.APPDATA, "Telegram Desktop", "Telegram.exe")
      : null;
    const telegramExecutable = appDataExecutable && fs.existsSync(appDataExecutable)
      ? appDataExecutable
      : findApplication(target);
    if (!telegramExecutable) {
      throw new Error("Telegram.exe topilmadi");
    }
    return {
      kind: "app",
      label: "Telegram Desktop",
      executable: telegramExecutable,
      args: [],
      cwd: path.dirname(telegramExecutable),
    };
  }

  const executable = findApplication(target);
  if (executable) {
    return { kind: "app", label: applicationLabel, executable, args: [], cwd: path.dirname(executable) };
  }

  const desktop = isDesktopAlias(target) ? desktopPath() : null;
  const existingPath = desktop || findExistingPath(target);
  if (existingPath) {
    const stat = fs.statSync(existingPath);
    if (stat.isDirectory()) {
      return { kind: "folder", label: existingPath, executable: "explorer.exe", args: [existingPath] };
    }
    return {
      kind: "file",
      label: existingPath,
      executable: "rundll32.exe",
      args: ["url.dll,FileProtocolHandler", existingPath],
    };
  }

  const command = applicationKey ? APP_DEFINITIONS[applicationKey].executables[0] : null;
  if (command && isSafeCommandTarget(command)) {
    return {
      kind: "app",
      label: applicationLabel,
      executable: "cmd.exe",
      args: ["/d", "/s", "/c", `start "" "${command}"`],
    };
  }

  throw new Error(`Dastur yoki fayl topilmadi: ${target}`);
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function telegramProcesses() {
  if (process.platform !== "win32") {
    return [];
  }
  const script = "Get-Process | Where-Object { $_.ProcessName -eq 'Telegram' } | Select-Object Id, MainWindowHandle | ConvertTo-Json -Compress";
  const result = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
    encoding: "utf8",
    windowsHide: true,
    timeout: 5000,
  });
  if (result.status !== 0 || typeof result.stdout !== "string" || !result.stdout.trim()) {
    return [];
  }
  try {
    const parsed = JSON.parse(result.stdout);
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    return [];
  }
}

function hasVisibleTelegramWindow() {
  return telegramProcesses().some((processInfo) => Number(processInfo.MainWindowHandle) > 0);
}

async function waitForTelegramWindow(timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (hasVisibleTelegramWindow()) {
      return true;
    }
    await delay(400);
  }
  return hasVisibleTelegramWindow();
}

async function launchTelegram(resolved) {
  await launch(resolved);
  if (await waitForTelegramWindow(3000)) {
    return;
  }

  if (telegramProcesses().length) {
    await launch({ ...resolved, args: ["-quit"] });
    const deadline = Date.now() + 6000;
    while (Date.now() < deadline && telegramProcesses().length) {
      await delay(300);
    }
  }

  await launch(resolved);
  if (await waitForTelegramWindow(6000)) {
    return;
  }
  throw new Error("Telegram oynasi ochilmadi");
}

function launch(resolved) {
  return new Promise((resolve, reject) => {
    const isCmd = path.basename(resolved.executable).toLowerCase() === "cmd.exe";
    const options = {
      detached: true,
      stdio: "ignore",
      windowsHide: isCmd,
    };
    if (resolved.cwd) {
      options.cwd = resolved.cwd;
    }
    const child = spawn(resolved.executable, resolved.args, options);
    child.once("error", reject);
    if (isCmd) {
      child.once("close", (code) => {
        if (code === 0) {
          resolve();
        } else {
          reject(new Error(`Dastur topilmadi yoki ochilmadi: ${resolved.label}`));
        }
      });
      return;
    }
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
  });
}

async function openTarget(value) {
  const resolved = resolveTarget(value);
  if (resolved.label === "Telegram Desktop") {
    await launchTelegram(resolved);
  } else {
    await launch(resolved);
  }
  return `Ochildi: ${resolved.label}`;
}

module.exports = {
  APP_DEFINITIONS,
  APP_ALIASES,
  cleanTarget,
  normalizeAlias,
  normalizeWords,
  parseOpenRequest,
  resolveApplicationKey,
  expandPath,
  findExistingPath,
  findApplication,
  resolveShortcut,
  launch,
  isSafeCommandTarget,
  resolveTarget,
  openTarget,
};
