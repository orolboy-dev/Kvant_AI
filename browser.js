const fs = require("node:fs");
const path = require("node:path");
const appsApi = require("./apps");

const localAppData = process.env.LOCALAPPDATA || "";
const appData = process.env.APPDATA || "";
const MAX_YOUTUBE_HTML = 8 * 1024 * 1024;

const BROWSER_DEFINITIONS = {
  chrome: {
    label: "Google Chrome",
    chromium: true,
    userDataRoot: localAppData ? path.join(localAppData, "Google", "Chrome", "User Data") : "",
  },
  edge: {
    label: "Microsoft Edge",
    chromium: true,
    userDataRoot: localAppData ? path.join(localAppData, "Microsoft", "Edge", "User Data") : "",
  },
  brave: {
    label: "Brave",
    chromium: true,
    userDataRoot: localAppData ? path.join(localAppData, "BraveSoftware", "Brave-Browser", "User Data") : "",
  },
  vivaldi: {
    label: "Vivaldi",
    chromium: true,
    userDataRoot: localAppData ? path.join(localAppData, "Vivaldi", "User Data") : "",
  },
  opera: {
    label: "Opera",
    chromium: true,
    userDataRoot: appData ? path.join(appData, "Opera Software", "Opera Stable") : "",
  },
  firefox: {
    label: "Mozilla Firefox",
    chromium: false,
    userDataRoot: appData ? path.join(appData, "Mozilla", "Firefox") : "",
  },
};

function normalizeName(value) {
  return String(value || "")
    .toLocaleLowerCase("uz")
    .replace(/[‘’ʻʼ`']/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function resolveBrowserKey(value) {
  const normalized = normalizeName(value).replace(/\s+/g, "");
  const aliases = {
    chrome: "chrome",
    googlechrome: "chrome",
    xrom: "chrome",
    edge: "edge",
    microsoftedge: "edge",
    brave: "brave",
    bravebrowser: "brave",
    vivaldi: "vivaldi",
    opera: "opera",
    operabrowser: "opera",
    firefox: "firefox",
    mozillafirefox: "firefox",
  };
  return aliases[normalized] || null;
}

function readJson(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return null;
  }
}

function profileDirectories(root) {
  let entries = [];
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries
    .filter((entry) => entry.isDirectory() && (entry.name === "Default" || /^Profile \d+$/i.test(entry.name)))
    .map((entry) => entry.name);
}

function profileActivity(root, directory) {
  const state = readJson(path.join(root, "Local State"));
  const timestamp = Number(state?.profile?.info_cache?.[directory]?.last_active_time);
  if (Number.isFinite(timestamp) && timestamp > 0) {
    return timestamp;
  }
  try {
    return fs.statSync(path.join(root, directory, "Preferences")).mtimeMs;
  } catch {
    return 0;
  }
}

function resolveChromiumProfile(root, requested, browserKey) {
  if (!root || !fs.existsSync(root)) {
    throw new Error(`${BROWSER_DEFINITIONS[browserKey].label} profil ma'lumotlari topilmadi.`);
  }

  const state = readJson(path.join(root, "Local State"));
  const infoCache = state?.profile?.info_cache || {};
  const directories = [...new Set([...Object.keys(infoCache), ...profileDirectories(root)])];
  if (!directories.length) {
    throw new Error(`${BROWSER_DEFINITIONS[browserKey].label} profillari topilmadi.`);
  }

  const configured = process.env.KVANT_BROWSER_PROFILE;
  const wanted = requested || configured || (browserKey === "chrome" ? "O'rol" : "Default");
  const wantedNormalized = normalizeName(wanted);
  const exactDirectory = directories.find((directory) => directory.toLowerCase() === String(wanted).toLowerCase());
  if (exactDirectory) {
    return {
      dir: exactDirectory,
      name: infoCache[exactDirectory]?.name || exactDirectory,
      path: path.join(root, exactDirectory),
    };
  }

  const matches = directories.filter((directory) => (
    normalizeName(infoCache[directory]?.name || directory) === wantedNormalized
  ));
  if (!matches.length && (requested || configured || browserKey === "chrome")) {
    throw new Error(`"${wanted}" profili topilmadi. Profil nomi yoki Profile katalogini aniq ko'rsating.`);
  }

  if (!matches.length) {
    const fallback = directories.includes("Default")
      ? ["Default"]
      : [...directories].sort((left, right) => profileActivity(root, right) - profileActivity(root, left));
    matches.push(...fallback);
  }

  matches.sort((left, right) => {
    const apostropheScore = (directory) => {
      const name = String(infoCache[directory]?.name || directory);
      return /[‘’ʻ']/.test(name) ? 1 : 0;
    };
    return apostropheScore(right) - apostropheScore(left)
      || profileActivity(root, right) - profileActivity(root, left)
      || right.localeCompare(left, undefined, { numeric: true });
  });

  const selected = matches[0];
  return {
    dir: selected,
    name: infoCache[selected]?.name || selected,
    path: path.join(root, selected),
  };
}

function firefoxProfiles(root) {
  const iniPath = path.join(root, "profiles.ini");
  let contents = "";
  try {
    contents = fs.readFileSync(iniPath, "utf8");
  } catch {
    return [];
  }

  const profiles = [];
  let current = null;
  for (const line of contents.split(/\r?\n/)) {
    const section = line.match(/^\[Profile(\d+)\]$/i);
    if (section) {
      if (current) profiles.push(current);
      current = { section: section[1], name: "", path: "", isRelative: true, isDefault: false };
      continue;
    }
    if (!current || !line.includes("=")) continue;
    const index = line.indexOf("=");
    const key = line.slice(0, index).trim().toLowerCase();
    const value = line.slice(index + 1).trim();
    if (key === "name") current.name = value;
    if (key === "path") current.path = value;
    if (key === "isrelative") current.isRelative = value === "1";
    if (key === "default") current.isDefault = value === "1";
  }
  if (current) profiles.push(current);

  return profiles.map((profile) => ({
    ...profile,
    name: profile.name || profile.path,
    path: profile.isRelative ? path.join(root, profile.path) : profile.path,
  }));
}

function resolveFirefoxProfile(root, requested) {
  if (!root || !fs.existsSync(root)) {
    throw new Error("Mozilla Firefox profil ma'lumotlari topilmadi.");
  }
  const profiles = firefoxProfiles(root);
  if (!profiles.length) {
    throw new Error("Mozilla Firefox profillari topilmadi.");
  }
  const wanted = requested || process.env.KVANT_BROWSER_PROFILE || "Default";
  const normalized = normalizeName(wanted);
  const matches = profiles.filter((profile) => (
    profile.path.toLowerCase() === String(wanted).toLowerCase()
    || normalizeName(profile.name) === normalized
    || normalizeName(path.basename(profile.path)) === normalized
  ));
  const selected = matches[0] || profiles.find((profile) => profile.isDefault) || profiles[0];
  if ((requested || process.env.KVANT_BROWSER_PROFILE) && !matches.length) {
    throw new Error(`"${wanted}" Firefox profili topilmadi.`);
  }
  return { dir: path.basename(selected.path), name: selected.name, path: selected.path };
}

function resolveBrowserProfile(browser, requested = null, userDataRoot = null) {
  const key = resolveBrowserKey(browser);
  if (!key) {
    throw new Error(`Qo'llab-quvvatlanmaydigan brauzer: ${browser}`);
  }
  const definition = BROWSER_DEFINITIONS[key];
  const root = userDataRoot || definition.userDataRoot;
  return key === "firefox"
    ? resolveFirefoxProfile(root, requested)
    : resolveChromiumProfile(root, requested, key);
}

function safeHttpUrl(value) {
  const url = new URL(String(value || ""));
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) {
    throw new Error("Faqat http yoki https havolalari ochiladi.");
  }
  return url.toString();
}

function extractJsonObject(text, start) {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < text.length; index += 1) {
    const char = text[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
    } else if (char === "{") {
      depth += 1;
    } else if (char === "}") {
      depth -= 1;
      if (depth === 0) return text.slice(start, index + 1);
    }
  }
  return null;
}

function videoTitle(renderer) {
  const runs = renderer?.title?.runs || renderer?.title?.simpleText;
  if (Array.isArray(runs)) return runs.map((run) => run?.text || "").join("").trim();
  if (typeof runs === "string") return runs.trim();
  return typeof renderer?.title === "string" ? renderer.title : "";
}

function findVideoRenderer(value) {
  if (!value || typeof value !== "object") return null;
  if (value.videoRenderer?.videoId) return value.videoRenderer;
  for (const child of Object.values(value)) {
    const found = findVideoRenderer(child);
    if (found) return found;
  }
  return null;
}

async function findFirstYouTubeVideo(query) {
  const searchQuery = String(query || "").trim();
  if (!searchQuery) {
    throw new Error("YouTube uchun qo'shiq yoki video nomini yozing.");
  }
  const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(searchQuery)}`;
  let response;
  try {
    response = await fetch(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36",
        "Accept-Language": "uz,en;q=0.8",
      },
      signal: AbortSignal.timeout(15_000),
    });
  } catch (error) {
    throw new Error(`YouTube'ga ulanib bo'lmadi: ${error.message}`);
  }
  if (!response.ok) {
    throw new Error(`YouTube qidiruvi xatolik bilan yakunlandi (${response.status}).`);
  }

  const html = await response.text();
  if (html.length > MAX_YOUTUBE_HTML) {
    throw new Error("YouTube javobi juda katta.");
  }

  const marker = /ytInitialData\s*=\s*\{/.exec(html);
  if (marker) {
    const objectStart = marker.index + marker[0].lastIndexOf("{");
    const objectText = extractJsonObject(html, objectStart);
    if (objectText) {
      try {
        const renderer = findVideoRenderer(JSON.parse(objectText));
        if (renderer?.videoId && /^[\w-]{11}$/.test(renderer.videoId)) {
          return { id: renderer.videoId, title: videoTitle(renderer) || searchQuery };
        }
      } catch {}
    }
  }

  const fallback = /"videoRenderer"\s*:\s*\{[\s\S]{0,500}?"videoId"\s*:\s*"([\w-]{11})"/.exec(html);
  if (fallback) {
    return { id: fallback[1], title: searchQuery };
  }
  throw new Error("YouTube qidiruvidan birinchi videoni aniqlab bo'lmadi.");
}

function browserLaunchOptions(key, profile, url) {
  const definition = BROWSER_DEFINITIONS[key];
  const executable = appsApi.findApplication(key);
  if (!executable) {
    throw new Error(`${definition.label} topilmadi.`);
  }
  const args = [];
  if (definition.chromium) {
    if (definition.userDataRoot) args.push(`--user-data-dir=${definition.userDataRoot}`);
    args.push(`--profile-directory=${profile.dir}`);
    args.push("--no-first-run", "--no-default-browser-check", "--autoplay-policy=no-user-gesture-required");
    if (url) args.push("--new-window", url);
  } else {
    args.push("-profile", profile.path);
    if (url) args.push("-new-window", url);
  }
  return {
    kind: "app",
    label: `${definition.label} · ${profile.name}`,
    executable,
    args,
    cwd: path.dirname(executable),
  };
}

async function openBrowser(options = {}) {
  const key = resolveBrowserKey(options.browser || "chrome");
  if (!key) {
    throw new Error(`Qo'llab-quvvatlanmaydigan brauzer: ${options.browser}`);
  }
  const profile = resolveBrowserProfile(key, options.profile || null);
  const action = String(options.action || "open").toLowerCase();
  if (action === "play_first" && !String(options.query || "").trim()) {
    throw new Error("YouTube uchun qo'shiq yoki video nomini yozing.");
  }
  let url = options.url ? safeHttpUrl(options.url) : null;
  let video = null;
  let warning = null;

  if (action === "play_first") {
    try {
      video = await findFirstYouTubeVideo(options.query);
      url = `https://www.youtube.com/watch?v=${video.id}&autoplay=1`;
    } catch (error) {
      warning = error.message;
      url = `https://www.youtube.com/results?search_query=${encodeURIComponent(String(options.query || "").trim())}`;
    }
  } else if (action === "search" && !url) {
    const query = String(options.query || "").trim();
    if (!query) throw new Error("Qidiruv matnini yozing.");
    url = normalizeName(options.site) === "youtube"
      ? `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`
      : `https://www.google.com/search?q=${encodeURIComponent(query)}`;
  } else if (options.query && !url) {
    url = `https://www.youtube.com/results?search_query=${encodeURIComponent(String(options.query).trim())}`;
  }

  if (url) url = safeHttpUrl(url);
  const resolved = browserLaunchOptions(key, profile, url);
  await appsApi.launch(resolved);

  const subject = video
    ? `YouTube: ${video.title}`
    : action === "search"
      ? `Qidiruv: ${options.query}`
      : url
        ? url
        : BROWSER_DEFINITIONS[key].label;
  return `Ochildi: ${resolved.label} — ${subject}${warning ? `\n${warning}` : ""}`;
}

module.exports = {
  BROWSER_DEFINITIONS,
  normalizeName: normalizeName,
  resolveBrowserKey,
  resolveBrowserProfile,
  safeHttpUrl,
  findFirstYouTubeVideo,
  openBrowser,
};
