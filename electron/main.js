const fs = require("node:fs");
const path = require("node:path");
const { app, BrowserWindow, dialog, ipcMain } = require("electron");

app.setName("Kvant");

const dataDirectory = app.getPath("userData");
const projectDirectory = app.isPackaged ? dataDirectory : app.getAppPath();
const envPath = path.join(projectDirectory, ".env");
const sessionPath = path.join(projectDirectory, ".kvant.session");

require("dotenv").config({ path: envPath });

const { createKvantRuntime } = require("../runtime");
const { createAttachmentStore } = require("./attachments");
const attachmentStore = createAttachmentStore({ baseDirectory: path.join(dataDirectory, "uploads") });

let mainWindow = null;
let authWindow = null;
let setupWindow = null;
let authKind = null;
let authPending = null;
let setupPending = null;
let runtime = null;
let startingRuntime = false;
let statusText = "Boshlanmoqda...";
let busy = true;
let quitReady = false;

function sendToRenderer(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

function isFromWindow(event, window) {
  return Boolean(
    window
    && !window.isDestroyed()
    && event.sender === window.webContents
    && (!event.senderFrame || event.senderFrame === window.webContents.mainFrame)
  );
}

function setStatus(text) {
  statusText = text;
}

function setBusy(value) {
  busy = value;
  sendToRenderer("kvant:busy", value);
}

function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 960,
    height: 700,
    minWidth: 640,
    minHeight: 460,
    backgroundColor: "#07090d",
    titleBarStyle: "hidden",
    titleBarOverlay: { color: "#0a0d13", symbolColor: "#c3cad6", height: 40 },
    autoHideMenuBar: true,
    show: false,
    title: "Kvant AI",
    icon: path.join(__dirname, "logo.png"),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.setMenuBarVisibility(false);
  mainWindow.once("ready-to-show", () => mainWindow.show());
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  mainWindow.webContents.on("will-navigate", (event) => event.preventDefault());
  mainWindow.loadFile(path.join(__dirname, "index.html"));
}

function cancelledAuthError() {
  const error = new Error("Telegram kirish bekor qilindi.");
  error.code = "ERR_KVANT_AUTH_CANCELLED";
  return error;
}

function createAuthWindow(kind) {
  if (authWindow) {
    authWindow.focus();
    return;
  }

  authKind = kind;
  authWindow = new BrowserWindow({
    width: 460,
    height: 290,
    resizable: false,
    minimizable: false,
    maximizable: false,
    modal: true,
    parent: mainWindow || undefined,
    backgroundColor: "#07090d",
    titleBarStyle: "hidden",
    titleBarOverlay: { color: "#0a0d13", symbolColor: "#8d97a8", height: 40 },
    autoHideMenuBar: true,
    title: "Telegram kirish",
    webPreferences: {
      preload: path.join(__dirname, "auth-preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  authWindow.setMenuBarVisibility(false);
  authWindow.once("ready-to-show", () => authWindow.show());
  authWindow.webContents.once("did-finish-load", () => {
    authWindow.webContents.send("auth:prompt", kind);
  });
  authWindow.on("closed", () => {
    authWindow = null;
    authKind = null;
    if (authPending) {
      authPending.reject(cancelledAuthError());
      authPending = null;
    }
  });
  authWindow.loadFile(path.join(__dirname, "auth.html"));
}

function requestAuth(kind) {
  return new Promise((resolve, reject) => {
    authPending = { resolve, reject };
    createAuthWindow(kind);
  });
}

function needsSetup() {
  const apiId = Number(process.env.TELEGRAM_API_ID);
  return !Number.isInteger(apiId)
    || apiId <= 0
    || !process.env.TELEGRAM_API_HASH
    || !process.env.GEMINI_API_KEY;
}

function currentConfig() {
  return {
    apiId: process.env.TELEGRAM_API_ID || "",
    apiHash: process.env.TELEGRAM_API_HASH || "",
    phone: process.env.TELEGRAM_PHONE || "",
    geminiKey: process.env.GEMINI_API_KEY || "",
    model: process.env.GEMINI_MODEL || "gemini-3.5-flash-lite",
  };
}

function createSetupWindow() {
  if (setupWindow) {
    setupWindow.focus();
    return;
  }

  setupWindow = new BrowserWindow({
    width: 540,
    height: 670,
    resizable: false,
    minimizable: false,
    maximizable: false,
    modal: true,
    parent: mainWindow || undefined,
    backgroundColor: "#07090d",
    titleBarStyle: "hidden",
    titleBarOverlay: { color: "#0a0d13", symbolColor: "#8d97a8", height: 40 },
    autoHideMenuBar: true,
    title: "Kvant sozlamalari",
    webPreferences: {
      preload: path.join(__dirname, "setup-preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  setupWindow.setMenuBarVisibility(false);
  setupWindow.once("ready-to-show", () => setupWindow.show());
  setupWindow.on("closed", () => {
    setupWindow = null;
    if (setupPending) {
      setupPending.reject(new Error("Kvant sozlamalari saqlanmadi."));
      setupPending = null;
      app.quit();
    }
  });
  setupWindow.loadFile(path.join(__dirname, "setup.html"));
}

function requestSetup() {
  return new Promise((resolve, reject) => {
    setupPending = { resolve, reject };
    createSetupWindow();
  });
}

function saveConfig(config) {
  const apiId = Number(String(config.apiId || "").trim());
  const apiHash = String(config.apiHash || "").trim();
  const phone = String(config.phone || "").trim();
  const geminiKey = String(config.geminiKey || "").trim();
  const model = String(config.model || "gemini-3.5-flash-lite").trim();

  if (!Number.isInteger(apiId) || apiId <= 0) {
    throw new Error("Telegram API ID noto'g'ri.");
  }
  if (!/^[a-f0-9]{32}$/i.test(apiHash)) {
    throw new Error("Telegram API hash 32 ta hex belgidan iborat bo'lishi kerak.");
  }
  if (phone && !/^\+?[0-9\s-]{7,20}$/.test(phone)) {
    throw new Error("Telefon raqami noto'g'ri.");
  }
  if (!geminiKey || /\s/.test(geminiKey)) {
    throw new Error("Gemini API kalitini kiriting.");
  }
  if (!/^[a-z0-9][a-z0-9.-]{0,80}$/i.test(model)) {
    throw new Error("Gemini model nomi noto'g'ri.");
  }

  const values = {
    TELEGRAM_API_ID: String(apiId),
    TELEGRAM_API_HASH: apiHash,
    TELEGRAM_PHONE: phone,
    GEMINI_API_KEY: geminiKey,
    GEMINI_MODEL: model,
    GEMINI_MAX_TOKENS: process.env.GEMINI_MAX_TOKENS || "6000",
  };
  const contents = Object.entries(values).map(([key, value]) => `${key}=${value}`).join("\n") + "\n";
  fs.writeFileSync(envPath, contents, { encoding: "utf8", mode: 0o600 });
  Object.assign(process.env, values);
}

async function startRuntime() {
  if (runtime || startingRuntime || quitReady) {
    return;
  }

  startingRuntime = true;
  setBusy(true);
  const candidate = createKvantRuntime({
    sessionPath,
    onStatus: setStatus,
    onAuth: requestAuth,
    onTelegramReply: (content) => sendToRenderer("kvant:reply", { text: content, source: "telegram" }),
  });
  runtime = candidate;

  let retry = false;
  let openSetup = false;
  try {
    await candidate.start();
  } catch (error) {
    console.error("Kvant ishga tushmadi:", error);
    if (runtime === candidate) {
      await candidate.stop().catch(() => {});
      runtime = null;
    }
    setStatus(`Xato: ${error.message}`);

    if (error.code === "ERR_KVANT_AUTH_CANCELLED" || !mainWindow || mainWindow.isDestroyed()) {
      app.quit();
      return;
    }

    const result = await dialog.showMessageBox(mainWindow, {
      type: "error",
      title: "Kvant ishga tushmadi",
      message: "Telegram yoki AI sozlamalarini tekshiring.",
      detail: String(error.message || error),
      buttons: ["Qayta urinish", "Sozlamalarni ochish"],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    });
    retry = result.response === 0;
    openSetup = result.response === 1;
  } finally {
    startingRuntime = false;
    setBusy(false);
  }

  if (retry) {
    await startRuntime();
  } else if (openSetup) {
    try {
      await requestSetup();
    } catch (error) {
      setStatus(`Xato: ${error.message}`);
    }
  }
}

ipcMain.handle("attachment:save", async (event, items) => {
  if (!isFromWindow(event, mainWindow)) {
    throw new Error("Ruxsat etilmagan oyna.");
  }
  return attachmentStore.save(items);
});

ipcMain.handle("attachment:remove", async (event, id) => {
  if (!isFromWindow(event, mainWindow)) {
    throw new Error("Ruxsat etilmagan oyna.");
  }
  return attachmentStore.remove(String(id || ""));
});

ipcMain.handle("kvant:send", async (event, payload, legacyChatId) => {
  if (!isFromWindow(event, mainWindow)) {
    throw new Error("Ruxsat etilmagan oyna.");
  }
  if (!runtime) {
    throw new Error("Kvant hali tayyor emas.");
  }
  const request = payload && typeof payload === "object" ? payload : { text: payload, chatId: legacyChatId };
  const text = String(request.text || "").slice(0, 120_000);
  const safeChatId = String(request.chatId || "desktop").slice(0, 64);
  const attachments = Array.isArray(request.attachments)
    ? request.attachments.flatMap((item) => {
      const saved = item && typeof item === "object" ? attachmentStore.get(item.id) : null;
      return saved ? [saved] : [];
    }).slice(0, 6)
    : [];
  setBusy(true);
  try {
    await runtime.handleText(text, (content) => {
      if (!event.sender.isDestroyed()) {
        event.sender.send("kvant:reply", { text: content, source: "desktop", chatId: safeChatId });
      }
    }, safeChatId, attachments);
  } finally {
    for (const attachment of attachments) attachmentStore.remove(attachment.id);
    setBusy(false);
  }
});

ipcMain.handle("kvant:settings", (event) => {
  if (!isFromWindow(event, mainWindow)) {
    throw new Error("Ruxsat etilmagan oyna.");
  }
  return {
    appName: "Kvant AI",
    version: app.getVersion(),
    features: [
      "Telegram orqali xabar yuborish",
      "Gemini AI bilan tabiiy suhbat",
      "O'rnatilgan Windows dasturlarini qidirish va ochish",
      "Desktop, Documents, Downloads va disklardan fayl qidirish",
      "Fayllarni mos dasturda ochish va matn fayllarini chatda o'qish",
      "Desktop va Documents'dan aqlli fayl qidirish, Word/Excel/PDF mazmunini o'qish va tahlil qilish",
      "Mavjud Word, Excel va PowerPoint fayllarida xatolarni ko'rsatish va rozilik bilan tuzatish",
      "Chatga rasm, Word, Excel, PowerPoint, PDF va matn fayllarini yuklash, drag & drop va Ctrl+V",
      "Word, Excel, PowerPoint va Publisher da yangi fayl yaratish va ochish",
      "Interaktiv savol-javob bilan rasmiy Word, formula-li Excel va dizaynli PowerPoint tayyorlash",
      "Chatga nusxalangan Word, Excel va PowerPoint ma'lumotlarini boshqa Office formatiga o'tkazish",
      "100+ testni bir necha AI javobdan yig'ib to'liq Word fayliga yozish",
      "Yirik ko'p ustunli Word va Excel jadvallarini to'g'ri o'lchamda yaratish",
      "Mavjud kod loyihalarini tahlil qilish va rozimisiz tasdig'idan keyin yangi fayllar yaratish",
      "Desktop yoki ko'rsatilgan papkada haqiqiy sayt va dastur loyihasi tuzish",
      "Brauzer profillari va YouTube birinchi videosini ijro etish",
      "Markdown va matematik formulalarni chiroyli ko'rsatish",
    ],
    model: process.env.GEMINI_MODEL || runtime?.getModel() || "Ko'rsatilmagan",
  };
});

ipcMain.handle("kvant:secrets", (event) => {
  if (!isFromWindow(event, mainWindow)) {
    throw new Error("Ruxsat etilmagan oyna.");
  }
  return {
    telegramApiId: process.env.TELEGRAM_API_ID || "Ko'rsatilmagan",
    telegramApiHash: process.env.TELEGRAM_API_HASH || "Ko'rsatilmagan",
    aiApi: process.env.GEMINI_API_KEY || "Ko'rsatilmagan",
    phone: process.env.TELEGRAM_PHONE || "Ko'rsatilmagan",
  };
});

ipcMain.handle("window:titlebar", (event, color, symbolColor) => {
  if (!isFromWindow(event, mainWindow)) {
    throw new Error("Ruxsat etilmagan oyna.");
  }
  if (!/^#[0-9a-f]{6}$/i.test(String(color)) || !/^#[0-9a-f]{6}$/i.test(String(symbolColor))) {
    return false;
  }
  if (!mainWindow || mainWindow.isDestroyed()) {
    return false;
  }
  mainWindow.setTitleBarOverlay({ color: String(color), symbolColor: String(symbolColor), height: 40 });
  return true;
});

ipcMain.on("auth:submit", (event, value) => {
  if (!isFromWindow(event, authWindow)) {
    return;
  }
  const pending = authPending;
  const text = String(value || "").trim();
  authPending = null;
  if (!text || !pending) {
    return;
  }
  pending.resolve(text);
  if (authWindow && !authWindow.isDestroyed()) {
    authWindow.close();
  }
});

ipcMain.on("auth:cancel", (event) => {
  if (!isFromWindow(event, authWindow)) {
    return;
  }
  if (authPending) {
    authPending.reject(cancelledAuthError());
    authPending = null;
  }
  if (authWindow && !authWindow.isDestroyed()) {
    authWindow.close();
  }
});

ipcMain.handle("setup:get", (event) => {
  if (!isFromWindow(event, setupWindow)) {
    throw new Error("Ruxsat etilmagan oyna.");
  }
  return currentConfig();
});

ipcMain.handle("setup:save", async (event, config) => {
  if (!isFromWindow(event, setupWindow)) {
    throw new Error("Ruxsat etilmagan oyna.");
  }
  saveConfig(config);
  const pending = setupPending;
  setupPending = null;
  if (setupWindow && !setupWindow.isDestroyed()) {
    setupWindow.close();
  }
  pending?.resolve();
  startRuntime();
});

ipcMain.on("setup:cancel", (event) => {
  if (isFromWindow(event, setupWindow)) {
    app.quit();
  }
});

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    if (app.isPackaged) {
      fs.mkdirSync(dataDirectory, { recursive: true });
    }

    createMainWindow();
    if (needsSetup()) {
      try {
        await requestSetup();
      } catch (error) {
        setStatus(`Xato: ${error.message}`);
      }
    } else {
      startRuntime();
    }
  });

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow();
    }
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") {
      app.quit();
    }
  });

  app.on("before-quit", (event) => {
    if (quitReady || !runtime) {
      return;
    }
    event.preventDefault();
    runtime.stop().finally(() => {
      quitReady = true;
      app.quit();
    });
  });
}
