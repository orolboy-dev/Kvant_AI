const api = window.kvant;
const appLayout = document.querySelector("#appLayout");
const sidebarToggle = document.querySelector("#sidebarToggle");
const chatView = document.querySelector("#chatView");
const designView = document.querySelector("#designView");
const settingsView = document.querySelector("#settingsView");
const designOpen = document.querySelector("#designOpen");
const settingsOpen = document.querySelector("#settingsOpen");
const designBack = document.querySelector("#designBack");
const settingsBack = document.querySelector("#settingsBack");
const messages = document.querySelector("#messages");
const composer = document.querySelector("#composer");
const input = document.querySelector("#input");
const sendButton = document.querySelector("#sendButton");
const loader = document.querySelector("#loader");
const chatList = document.querySelector("#chatList");
const newChatButton = document.querySelector("#newChatButton");
const sidebarNotice = document.querySelector("#sidebarNotice");
const activeChatTitle = document.querySelector("#activeChatTitle");
const themeGrid = document.querySelector("#themeGrid");
const modeGrid = document.querySelector("#modeGrid");
const modeToggle = document.querySelector("#modeToggle");
const settingsContent = document.querySelector("#settingsContent");
const attachButton = document.querySelector("#attachButton");
const attachMenu = document.querySelector("#attachMenu");
const attachImageButton = document.querySelector("#attachImageButton");
const attachDocumentButton = document.querySelector("#attachDocumentButton");
const imageInput = document.querySelector("#imageInput");
const documentInput = document.querySelector("#documentInput");
const attachmentPreviews = document.querySelector("#attachmentPreviews");

const STORAGE_CHATS = "kvant.chats.v1";
const STORAGE_ACTIVE = "kvant.activeChat.v1";
const STORAGE_THEME = "kvant.theme.v1";
const STORAGE_MODE = "kvant.mode.v1";
const STORAGE_ACCENT = "kvant.accent.v1";
const STORAGE_SIDEBAR = "kvant.sidebar.v1";
const MAX_CHATS = 6;
const STALE_MS = 45 * 24 * 60 * 60 * 1000;
const WELCOME_TEXT = "Salom O'rolboy, bugun nima qilamiz?";
const MASK = "••••••••••••";
const MODES = [
  { id: "auto", label: "Avtomatik", description: "06:00–18:00 oq · 18:00–06:00 qora" },
  { id: "light", label: "Oq", description: "Toza kunduzgi interfeys" },
  { id: "dark", label: "Qora", description: "Sof tungi interfeys" },
];
const ACCENT_GROUPS = [
  {
    id: "vivid",
    label: "Aniq va to‘yingan ranglar",
    accents: [
      { id: "blue", label: "Ko‘k", color: "#2f6bff" },
      { id: "gold", label: "Tilla", color: "#e0a100" },
      { id: "green", label: "Yashil", color: "#00b46e" },
      { id: "dark-green", label: "To‘q yashil", color: "#187a4e" },
      { id: "gray", label: "Grafit", color: "#6a7585" },
      { id: "purple", label: "Binafsha", color: "#8a38ff" },
      { id: "red", label: "Qizil", color: "#eb002d" },
      { id: "pink", label: "Pushti", color: "#ff006e" },
      { id: "orange", label: "Apelsin", color: "#ff5e00" },
      { id: "cyan", label: "Turkuaz", color: "#00afcd" },
    ],
  },
  {
    id: "pastel",
    label: "Yumshoq va tinchlantiruvchi ranglar",
    accents: [
      { id: "soft-blue", label: "Yumshoq ko‘k", color: "#7aa6dc" },
      { id: "soft-sky", label: "Yumshoq moviy", color: "#79bccf" },
      { id: "soft-mint", label: "Yalpiz", color: "#74c2a5" },
      { id: "soft-sage", label: "Tabiiy yashil", color: "#93ad86" },
      { id: "soft-lavender", label: "Lavanda", color: "#9e94cd" },
      { id: "soft-rose", label: "Yumshoq gul", color: "#d992a8" },
      { id: "soft-sand", label: "Qumrang", color: "#c6a07a" },
    ],
  },
];
const ACCENTS = ACCENT_GROUPS.flatMap((group) => group.accents);
const DEFAULT_ACCENT = ACCENTS[0];
const LEGACY_ACCENTS = { default: "blue" };
const SECRET_KEYS = [
  ["telegramApiId", "Telegram API ID"],
  ["telegramApiHash", "Telegram API Hash"],
  ["aiApi", "AI API"],
  ["phone", "Telefon"],
];

let chats = loadChats();
let activeChatId = localStorage.getItem(STORAGE_ACTIVE);
let busyChatId = null;
let noticeTimer = null;
let sidebarCollapsed = false;
let publicSettings = null;
let publicRequest = null;
let secretsRevealed = false;
let settingsVisit = 0;
const secretValues = {};
let settingsHeading = null;
let settingsFeatures = null;
let modelValue = null;
let revealButton = null;
let attachments = [];
let dragDepth = 0;
let modePreference = "auto";
let accent = DEFAULT_ACCENT;

const MATH_DELIMITERS = [
  { left: "$$", right: "$$", display: true },
  { left: "\\[", right: "\\]", display: true },
  { left: "\\(", right: "\\)", display: false },
];

function splitMathSegments(text) {
  const segments = [];
  let index = 0;
  while (index < text.length) {
    let match = null;
    for (const delimiter of MATH_DELIMITERS) {
      const start = text.indexOf(delimiter.left, index);
      if (start >= 0 && (!match || start < match.start)) {
        match = { ...delimiter, start };
      }
    }
    if (!match) {
      segments.push({ math: false, content: text.slice(index) });
      break;
    }
    const end = text.indexOf(match.right, match.start + match.left.length);
    if (end < 0) {
      segments.push({ math: false, content: text.slice(index) });
      break;
    }
    if (match.start > index) {
      segments.push({ math: false, content: text.slice(index, match.start) });
    }
    segments.push({
      math: true,
      display: match.display,
      content: text.slice(match.start + match.left.length, end),
    });
    index = end + match.right.length;
  }
  return segments;
}

function renderRichText(bubble, text) {
  const source = String(text || "");
  if (!window.marked || !window.DOMPurify || !window.katex) {
    bubble.textContent = source;
    return;
  }

  try {
    let html = "";
    for (const segment of splitMathSegments(source)) {
      if (segment.math) {
        html += window.katex.renderToString(segment.content, {
          displayMode: segment.display,
          throwOnError: false,
          strict: "ignore",
          trust: false,
          output: "htmlAndMathml",
        });
      } else if (segment.content) {
        html += window.DOMPurify.sanitize(
          window.marked.parse(segment.content, { gfm: true, breaks: true }),
          { USE_PROFILES: { html: true } },
        );
      }
    }
    bubble.innerHTML = html;
  } catch {
    bubble.textContent = source;
  }
}

function scrollToBottom() {
  messages.scrollTop = messages.scrollHeight;
}

function buildMessage(text, role = "assistant", source = "desktop") {
  const article = document.createElement("article");
  article.className = `message ${role}`;

  const label = document.createElement("div");
  label.className = "message-label";
  label.textContent = role === "user" ? "Siz" : source === "telegram" ? "Telegram · Kvant" : "Kvant";

  const bubble = document.createElement("div");
  bubble.className = "message-bubble";
  if (role === "assistant") {
    bubble.classList.add("rich");
    renderRichText(bubble, text);
  } else {
    bubble.textContent = String(text || "");
  }

  article.append(label, bubble);
  return article;
}

function loadChats() {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_CHATS) || "[]");
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed
      .filter((chat) => chat && typeof chat.id === "string" && Array.isArray(chat.messages))
      .slice(0, MAX_CHATS)
      .map((chat) => ({
        id: chat.id,
        title: typeof chat.title === "string" ? chat.title : "Yangi chat",
        lastActive: Number(chat.lastActive) || Date.now(),
        deletionDeclined: Boolean(chat.deletionDeclined),
        messages: chat.messages
          .filter((item) => item && typeof item.text === "string" && ["user", "assistant", "error"].includes(item.role))
          .map((item) => ({
            role: item.role,
            text: item.text,
            source: typeof item.source === "string" ? item.source : "desktop",
          })),
      }));
  } catch {
    return [];
  }
}

function saveChats() {
  localStorage.setItem(STORAGE_CHATS, JSON.stringify(chats));
  localStorage.setItem(STORAGE_ACTIVE, activeChatId || "");
}

function getActiveChat() {
  return chats.find((chat) => chat.id === activeChatId) || null;
}

function createChat() {
  const chat = {
    id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`,
    title: "Yangi chat",
    lastActive: Date.now(),
    deletionDeclined: false,
    messages: [{ role: "assistant", text: WELCOME_TEXT, source: "desktop" }],
  };
  chats.unshift(chat);
  return chat;
}

function touch(chat) {
  chat.lastActive = Date.now();
}

function isEmptyChat(chat) {
  return !chat.messages.some((item) => item.role === "user");
}

function updateChatTitle() {
  const chat = getActiveChat();
  activeChatTitle.textContent = chat ? chat.title : "Yangi chat";
}

function renderChatList() {
  chatList.replaceChildren();
  if (!chats.length) {
    const empty = document.createElement("div");
    empty.className = "chat-list-empty";
    empty.textContent = "Chatlar yo'q";
    chatList.append(empty);
    return;
  }

  for (const chat of chats) {
    const item = document.createElement("div");
    item.className = `chat-item${chat.id === activeChatId ? " active" : ""}`;
    item.setAttribute("role", "button");
    item.tabIndex = 0;
    item.title = chat.title;

    const title = document.createElement("span");
    title.className = "chat-item-title";
    title.textContent = chat.title;

    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "chat-item-delete";
    remove.textContent = "×";
    remove.setAttribute("aria-label", `${chat.title} chatini o'chirish`);
    remove.addEventListener("click", (event) => {
      event.stopPropagation();
      deleteChat(chat.id);
    });

    item.addEventListener("click", () => openChat(chat.id));
    item.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        openChat(chat.id);
      }
    });

    item.append(title, remove);
    chatList.append(item);
  }
}

function renderMessages() {
  const chat = getActiveChat();
  messages.replaceChildren();
  if (chat) {
    for (const item of chat.messages) {
      messages.append(buildMessage(item.text, item.role, item.source));
    }
  }
  messages.append(loader);
  loader.hidden = busyChatId !== activeChatId;
  if (!loader.hidden) {
    scrollToBottom();
  }
}

function appendMessage(chat, text, role = "assistant", source = "desktop") {
  chat.messages.push({ role, text: String(text || ""), source });
  touch(chat);
  saveChats();
  if (chat.id === activeChatId) {
    messages.insertBefore(buildMessage(text, role, source), loader);
    scrollToBottom();
  }
}

function openChat(id) {
  const chat = chats.find((item) => item.id === id);
  if (!chat) {
    return;
  }
  activeChatId = chat.id;
  touch(chat);
  saveChats();
  renderChatList();
  renderMessages();
  updateChatTitle();
  input.focus();
}

function newChat() {
  if (busyChatId) {
    showNotice("Javob kutilyapti. Iltimos, biroz kuting.");
    return;
  }
  const kept = chats.filter((chat) => !isEmptyChat(chat));
  if (kept.length >= MAX_CHATS) {
    showNotice(`Maksimal ${MAX_CHATS} ta chat. Yangi chat uchun eski chatni o'chiring.`);
    return;
  }
  chats = kept;
  openChat(createChat().id);
}

function deleteChat(id) {
  const chat = chats.find((item) => item.id === id);
  if (!chat || busyChatId) {
    return;
  }
  if (!isEmptyChat(chat) && !window.confirm(`"${chat.title}" chatni o'chirib yuboraymi? Rozimisiz?`)) {
    return;
  }
  chats = chats.filter((item) => item.id !== id);
  if (activeChatId === id) {
    const replacement = chats[0] || createChat();
    activeChatId = replacement.id;
  }
  saveChats();
  renderChatList();
  renderMessages();
  updateChatTitle();
}

function reviewStaleChats() {
  const now = Date.now();
  let changed = false;
  for (const chat of [...chats]) {
    if (chat.id === activeChatId || now - chat.lastActive < STALE_MS) {
      continue;
    }
    if (isEmptyChat(chat)) {
      chats = chats.filter((item) => item.id !== chat.id);
      changed = true;
      continue;
    }
    if (chat.deletionDeclined) {
      continue;
    }
    const allowed = window.confirm(`"${chat.title}" chati 45 kundan beri ochilmagan. O'chirib yuboraymi? Rozimisiz?`);
    if (allowed) {
      chats = chats.filter((item) => item.id !== chat.id);
      if (activeChatId === chat.id) {
        activeChatId = null;
      }
    } else {
      chat.deletionDeclined = true;
    }
    changed = true;
  }
  if (changed) {
    if (!getActiveChat()) {
      activeChatId = (chats[0] || createChat()).id;
    }
    saveChats();
    renderChatList();
    renderMessages();
    updateChatTitle();
  }
}

function showNotice(text) {
  sidebarNotice.textContent = text;
  sidebarNotice.hidden = false;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => {
    sidebarNotice.hidden = true;
  }, 4000);
}

function setSidebarCollapsed(collapsed) {
  sidebarCollapsed = Boolean(collapsed);
  appLayout.classList.toggle("sidebar-collapsed", sidebarCollapsed);
  const label = sidebarCollapsed ? "Yon panelni ochish" : "Yon panelni yopish";
  sidebarToggle.setAttribute("aria-expanded", String(!sidebarCollapsed));
  sidebarToggle.setAttribute("aria-label", label);
  sidebarToggle.title = label;
  localStorage.setItem(STORAGE_SIDEBAR, sidebarCollapsed ? "1" : "0");
}

function showView(name) {
  chatView.hidden = name !== "chat";
  designView.hidden = name !== "design";
  settingsView.hidden = name !== "settings";
  if (name === "settings") {
    settingsVisit += 1;
    hideSecrets();
    loadPublicSettings();
  }
  if (name === "chat") {
    input.focus();
  }
}

function hexToRgb(hex) {
  const value = String(hex).trim().replace("#", "");
  const full = value.length === 3 ? value.split("").map((part) => part + part).join("") : value;
  return [
    Number.parseInt(full.slice(0, 2), 16),
    Number.parseInt(full.slice(2, 4), 16),
    Number.parseInt(full.slice(4, 6), 16),
  ];
}

function mixHex(base, overlay, weight) {
  const a = hexToRgb(base);
  const b = hexToRgb(overlay);
  const amount = Math.max(0, Math.min(1, weight));
  return `#${a
    .map((channel, index) => Math.round(channel * (1 - amount) + b[index] * amount).toString(16).padStart(2, "0"))
    .join("")}`;
}

function readModePreference() {
  const stored = localStorage.getItem(STORAGE_MODE);
  return MODES.some((mode) => mode.id === stored) ? stored : "auto";
}

function readAccent() {
  const stored = localStorage.getItem(STORAGE_ACCENT) || localStorage.getItem(STORAGE_THEME);
  const id = LEGACY_ACCENTS[stored] || stored;
  return ACCENTS.find((item) => item.id === id) || DEFAULT_ACCENT;
}

function scheduledMode(date = new Date()) {
  const hour = date.getHours();
  return hour >= 6 && hour < 18 ? "light" : "dark";
}

function effectiveMode() {
  return modePreference === "auto" ? scheduledMode() : modePreference;
}

function titleBarColors() {
  const mode = effectiveMode();
  const base = mode === "light"
    ? { background: "#ffffff", symbol: "#5d6675", tint: 0.07 }
    : { background: "#000000", symbol: "#9aa2b1", tint: 0.11 };
  return {
    color: mixHex(base.background, accent.color, base.tint),
    symbolColor: base.symbol,
  };
}

function syncTitleBar() {
  if (!api || typeof api.setTitleBarColor !== "function") {
    return;
  }
  const colors = titleBarColors();
  Promise.resolve(api.setTitleBarColor(colors.color, colors.symbolColor)).catch(() => {});
}

function renderModeGrid() {
  modeGrid.replaceChildren();
  for (const mode of MODES) {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "mode-card";
    card.dataset.mode = mode.id;
    card.setAttribute("role", "radio");
    const active = mode.id === modePreference;
    card.classList.toggle("active", active);
    card.setAttribute("aria-checked", String(active));
    card.setAttribute("aria-label", mode.label);

    const name = document.createElement("span");
    name.className = "mode-name";
    name.textContent = mode.label;

    const description = document.createElement("span");
    description.className = "mode-description";
    description.textContent = mode.description;

    const check = document.createElement("span");
    check.className = "theme-check";
    check.textContent = "✓ Tanlangan";

    card.append(name, description, check);
    card.addEventListener("click", () => setModePreference(mode.id));
    modeGrid.append(card);
  }
}

function renderAccentGrid() {
  themeGrid.replaceChildren();
  for (const group of ACCENT_GROUPS) {
    const section = document.createElement("section");
    section.className = "accent-group";

    const heading = document.createElement("h4");
    heading.textContent = group.label;

    const grid = document.createElement("div");
    grid.className = "theme-grid";
    grid.setAttribute("role", "radiogroup");
    grid.setAttribute("aria-label", group.label);

    for (const item of group.accents) {
      const card = document.createElement("button");
      card.type = "button";
      card.className = "theme-card";
      card.dataset.accent = item.id;
      card.dataset.theme = item.id;
      card.setAttribute("role", "radio");
      const active = item.id === accent.id;
      card.classList.toggle("active", active);
      card.setAttribute("aria-checked", String(active));
      card.setAttribute("aria-label", item.label);

      const dot = document.createElement("span");
      dot.className = "theme-dot";
      dot.style.setProperty("--swatch", item.color);

      const name = document.createElement("span");
      name.className = "theme-name";
      name.textContent = item.label;

      const check = document.createElement("span");
      check.className = "theme-check";
      check.textContent = "✓ Tanlangan";

      card.append(dot, name, check);
      card.addEventListener("click", () => setAccent(item.id));
      grid.append(card);
    }

    section.append(heading, grid);
    themeGrid.append(section);
  }
}

function applyAppearance() {
  const mode = effectiveMode();
  const modeInfo = MODES.find((item) => item.id === modePreference) || MODES[0];
  document.documentElement.dataset.mode = mode;
  document.documentElement.dataset.accent = accent.id;
  modeToggle.dataset.mode = modePreference;
  const label = modePreference === "auto"
    ? `Rejim: Avtomatik · hozir ${mode === "light" ? "oq" : "qora"}`
    : `Rejim: ${modeInfo.label}`;
  modeToggle.title = label;
  modeToggle.setAttribute("aria-label", `${label}. Almashtirish uchun bosing.`);
  renderModeGrid();
  renderAccentGrid();
  syncTitleBar();
}

function setModePreference(id) {
  const mode = MODES.find((item) => item.id === id) || MODES[0];
  modePreference = mode.id;
  localStorage.setItem(STORAGE_MODE, mode.id);
  applyAppearance();
}

function setAccent(id) {
  accent = ACCENTS.find((item) => item.id === id) || DEFAULT_ACCENT;
  localStorage.setItem(STORAGE_ACCENT, accent.id);
  localStorage.setItem(STORAGE_THEME, accent.id);
  applyAppearance();
}

function cycleMode() {
  const order = ["auto", "light", "dark"];
  const next = order[(order.indexOf(modePreference) + 1) % order.length];
  setModePreference(next);
}

function refreshAutoMode() {
  if (modePreference !== "auto" || document.documentElement.dataset.mode === effectiveMode()) {
    return;
  }
  applyAppearance();
}

function buildSettingsPage() {
  const about = document.createElement("section");
  about.className = "settings-section";
  settingsHeading = document.createElement("h3");
  settingsHeading.textContent = "Kvant AI";
  settingsFeatures = document.createElement("ul");
  about.append(settingsHeading, settingsFeatures);

  const connection = document.createElement("section");
  connection.className = "settings-section";
  const connectionHeading = document.createElement("h3");
  connectionHeading.textContent = "Ulanish ma'lumotlari";
  connection.append(connectionHeading);

  for (const [key, name] of SECRET_KEYS) {
    const value = document.createElement("span");
    value.className = "info-value masked";
    value.textContent = MASK;
    secretValues[key] = value;
    connection.append(buildInfoRow(name, value));
  }

  modelValue = document.createElement("span");
  modelValue.className = "info-value";
  modelValue.textContent = "—";
  connection.append(buildInfoRow("Gemini model", modelValue));

  revealButton = document.createElement("button");
  revealButton.type = "button";
  revealButton.className = "reveal-button";
  revealButton.textContent = "Maxfiy ma'lumotlarni ko'rsatish";
  revealButton.addEventListener("click", toggleSecrets);
  connection.append(revealButton);

  const note = document.createElement("p");
  note.className = "settings-note";
  note.textContent = "API kalitlari va telefon raqami yashirin. Ular faqat shu tugma orqali ko'rinadi va sahifadan chiqilganda yana yashirinadi.";
  connection.append(note);

  settingsContent.replaceChildren(about, connection);
}

function buildInfoRow(name, value) {
  const row = document.createElement("div");
  row.className = "info-row";
  const label = document.createElement("span");
  label.className = "info-name";
  label.textContent = name;
  row.append(label, value);
  return row;
}

function loadPublicSettings() {
  if (!api || publicSettings || publicRequest) {
    return;
  }
  publicRequest = api.getSettings().then((settings) => {
    publicSettings = settings;
    settingsHeading.textContent = `${settings.appName} · v${settings.version}`;
    for (const feature of settings.features || []) {
      const item = document.createElement("li");
      item.textContent = feature;
      settingsFeatures.append(item);
    }
    modelValue.textContent = String(settings.model || "Ko'rsatilmagan");
  }).catch(() => {
    modelValue.textContent = "Yuklab bo'lmadi";
  }).finally(() => {
    publicRequest = null;
  });
}

function hideSecrets() {
  secretsRevealed = false;
  for (const [key] of SECRET_KEYS) {
    secretValues[key].textContent = MASK;
    secretValues[key].classList.add("masked");
  }
  revealButton.disabled = false;
  revealButton.textContent = "Maxfiy ma'lumotlarni ko'rsatish";
}

async function toggleSecrets() {
  if (!api) {
    return;
  }
  if (secretsRevealed) {
    hideSecrets();
    return;
  }
  const visit = settingsVisit;
  revealButton.disabled = true;
  try {
    const secrets = await api.getSecrets();
    if (visit !== settingsVisit) {
      return;
    }
    for (const [key] of SECRET_KEYS) {
      secretValues[key].textContent = String(secrets[key] ?? "Ko'rsatilmagan");
      secretValues[key].classList.remove("masked");
    }
    secretsRevealed = true;
    revealButton.textContent = "Maxfiy ma'lumotlarni yashirish";
  } catch {
    if (visit === settingsVisit) {
      revealButton.textContent = "Yuklab bo'lmadi. Qayta urinib ko'ring";
    }
  } finally {
    revealButton.disabled = false;
  }
}

function guessMime(name) {
  const extension = String(name || "").split(".").pop()?.toLowerCase();
  return {
    png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", bmp: "image/bmp",
    docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    pdf: "application/pdf", txt: "text/plain", md: "text/markdown", csv: "text/csv", json: "application/json", log: "text/plain",
  }[extension] || "application/octet-stream";
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(reader.error || new Error("Faylni o'qib bo'lmadi."));
    reader.readAsDataURL(file);
  });
}

function setAttachMenu(open) {
  attachMenu.hidden = !open;
  attachButton.setAttribute("aria-expanded", String(open));
}

function renderAttachments() {
  attachmentPreviews.replaceChildren();
  attachmentPreviews.hidden = attachments.length === 0;
  for (const attachment of attachments) {
    const chip = document.createElement("div");
    chip.className = "attachment-chip";
    if (attachment.kind === "image" && attachment.preview) {
      const thumbnail = document.createElement("img");
      thumbnail.className = "attachment-thumbnail";
      thumbnail.src = attachment.preview;
      thumbnail.alt = attachment.name;
      chip.append(thumbnail);
    } else {
      const badge = document.createElement("span");
      badge.className = "attachment-file-badge";
      badge.textContent = (attachment.name.split(".").pop() || "FAYL").slice(0, 5).toUpperCase();
      chip.append(badge);
    }
    const name = document.createElement("span");
    name.className = "attachment-name";
    name.textContent = attachment.name;
    chip.append(name);
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "attachment-remove";
    remove.textContent = "×";
    remove.setAttribute("aria-label", `${attachment.name} faylini olib tashlash`);
    remove.addEventListener("click", async () => {
      remove.disabled = true;
      try {
        await api.removeAttachment(attachment.id);
      } catch {
        showNotice("Faylni olib tashlab bo'lmadi.");
      } finally {
        attachments = attachments.filter((item) => item.id !== attachment.id);
        renderAttachments();
        updateSendState();
      }
    });
    chip.append(remove);
    attachmentPreviews.append(chip);
  }
}

async function addFiles(fileList) {
  const files = Array.from(fileList || []).filter((file) => file instanceof File);
  if (!files.length || !api?.saveAttachments) return;
  if (attachments.length + files.length > 6) {
    showNotice("Bir vaqtda ko'pi bilan 6 ta fayl biriktirish mumkin.");
    return;
  }
  try {
    const payload = await Promise.all(files.map(async (file) => {
      const dataUrl = await readFileAsDataUrl(file);
      return {
        name: file.name,
        mime: file.type || guessMime(file.name),
        data: dataUrl.includes(",") ? dataUrl.slice(dataUrl.indexOf(",") + 1) : dataUrl,
        preview: file.type.startsWith("image/") || /\.(png|jpe?g|gif|webp|bmp)$/i.test(file.name) ? dataUrl : null,
      };
    }));
    const saved = await api.saveAttachments(payload.map(({ preview, ...item }) => item));
    attachments.push(...saved.map((item, index) => ({ ...item, preview: payload[index]?.preview || null })));
    renderAttachments();
    updateSendState();
  } catch (error) {
    showNotice(error.message || "Fayllarni yuklab bo'lmadi.");
  }
}

attachButton.addEventListener("click", () => setAttachMenu(attachMenu.hidden));
attachImageButton.addEventListener("click", () => {
  setAttachMenu(false);
  imageInput.click();
});
attachDocumentButton.addEventListener("click", () => {
  setAttachMenu(false);
  documentInput.click();
});
imageInput.addEventListener("change", () => {
  addFiles(imageInput.files);
  imageInput.value = "";
});
documentInput.addEventListener("change", () => {
  addFiles(documentInput.files);
  documentInput.value = "";
});
document.addEventListener("click", (event) => {
  if (!event.target.closest(".attach-control")) setAttachMenu(false);
});
chatView.addEventListener("dragenter", (event) => {
  event.preventDefault();
  dragDepth += 1;
  chatView.classList.add("dragging");
});
chatView.addEventListener("dragover", (event) => {
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
});
chatView.addEventListener("dragleave", (event) => {
  event.preventDefault();
  dragDepth = Math.max(0, dragDepth - 1);
  if (!dragDepth) chatView.classList.remove("dragging");
});
chatView.addEventListener("drop", (event) => {
  event.preventDefault();
  dragDepth = 0;
  chatView.classList.remove("dragging");
  addFiles(event.dataTransfer?.files);
});
document.addEventListener("paste", (event) => {
  const files = event.clipboardData?.files;
  if (files?.length) {
    event.preventDefault();
    addFiles(files);
  }
});

function updateSendState() {
  sendButton.disabled = Boolean(busyChatId) || (!input.value.trim() && attachments.length === 0);
}

function setBusy(value, chatId = busyChatId) {
  if (value) {
    busyChatId = chatId || activeChatId;
  } else {
    busyChatId = null;
  }
  updateSendState();
  loader.hidden = value ? busyChatId !== activeChatId : true;
  if (!loader.hidden) {
    messages.append(loader);
    scrollToBottom();
  }
}

function resizeInput() {
  input.style.height = "auto";
  input.style.height = `${Math.min(input.scrollHeight, 140)}px`;
}

sidebarToggle.addEventListener("click", () => setSidebarCollapsed(!sidebarCollapsed));
modeToggle.addEventListener("click", cycleMode);
newChatButton.addEventListener("click", newChat);
designOpen.addEventListener("click", () => showView("design"));
settingsOpen.addEventListener("click", () => showView("settings"));
designBack.addEventListener("click", () => showView("chat"));
settingsBack.addEventListener("click", () => showView("chat"));

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && chatView.hidden) {
    showView("chat");
  }
});

if (!api) {
  setBusy(false);
} else {
  api.onReply((payload) => {
    const chat = chats.find((item) => item.id === payload?.chatId);
    if (!chat) {
      return;
    }
    appendMessage(chat, payload.text, "assistant", payload.source);
  });
  api.onBusy((value) => setBusy(value, value ? busyChatId || activeChatId : null));

  input.focus();
}

composer.addEventListener("submit", async (event) => {
  event.preventDefault();
  const text = input.value.trim();
  const chat = getActiveChat();
  if ((!text && !attachments.length) || busyChatId || !api || !chat) return;

  const previewById = new Map(attachments.map((item) => [item.id, item.preview]));
  const sentAttachments = attachments.map(({ preview, ...item }) => item);
  const displayText = [text, ...sentAttachments.map((item) => `[Fayl: ${item.name}]`)].filter(Boolean).join("\n");
  const isFirstMessage = isEmptyChat(chat);
  appendMessage(chat, displayText, "user");
  if (isFirstMessage) {
    chat.title = displayText.length > 36 ? `${displayText.slice(0, 36)}…` : displayText;
    renderChatList();
    updateChatTitle();
    saveChats();
  }
  input.value = "";
  attachments = [];
  renderAttachments();
  resizeInput();
  setBusy(true, chat.id);

  try {
    await api.send({ text, chatId: chat.id, attachments: sentAttachments });
  } catch (error) {
    attachments = sentAttachments.map((item) => ({ ...item, preview: previewById.get(item.id) || null }));
    renderAttachments();
    appendMessage(chat, error.message || "Xatolik yuz berdi.", "error");
  } finally {
    setBusy(false);
    input.focus();
  }
});

input.addEventListener("input", () => {
  resizeInput();
  updateSendState();
});

input.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    composer.requestSubmit();
  }
});

modePreference = readModePreference();
accent = readAccent();
applyAppearance();
buildSettingsPage();
setSidebarCollapsed(localStorage.getItem(STORAGE_SIDEBAR) === "1");
if (!getActiveChat()) {
  activeChatId = (chats[0] || createChat()).id;
}
saveChats();
reviewStaleChats();
openChat(activeChatId);
if (!api) {
  appendMessage(getActiveChat(), "Electron interfeysi yuklanmadi. Ilovani npm start orqali qayta ishga tushiring.", "error");
}
setInterval(reviewStaleChats, 60 * 60 * 1000);
setInterval(refreshAutoMode, 30 * 1000);
updateSendState();
input.focus();
