const fs = require("node:fs");
const path = require("node:path");
const { TelegramClient } = require("telegram");
const { NewMessage } = require("telegram/events");
const { StringSession } = require("telegram/sessions/index.js");
const { askKvant, DEFAULT_MODEL } = require("./ai");
const contactsApi = require("./contacts");
const appsApi = require("./apps");
const computerApi = require("./computer");
const officeAgentApi = require("./office-agent");
const projectAgentApi = require("./project-agent");
const browserApi = require("./browser");
const documentReader = require("./document-reader");
const documentEditor = require("./document-editor");

const HELP_TEXT = [
  "Kvant — Jumanazarov O'rolboyning shaxsiy AI yordamchisi.",
  "",
  "Tabiiy til:",
  "  Irodaga yoz",
  "  Asadbekga kechikishimni aytib qo'y",
  "  Kalkulyator kodini yozib yubor",
  "  VS Code, Chrome va Qoderni ishga tushir",
  "  gogle va telegrmni och",
  "  Word, Excel, Telegram, AIMP yoki PotPlayer och",
  "  Legacy Launcher yoki Total Commander och",
  "  C:\\Users\\User\\Desktop\\papkam och",
  "  Desktop\\node ichidan style.css ni VS Code da och",
  "  VS Code da node papkasini och",
  "  Desktop'da Test nomli Word yarat va uni och",
  "  Irodaga kechikishim sabab tilxat yarat",
  "  Excel'da mahsulotlar jadvalini formula bilan yarat",
  "  Sun'iy intellekt haqida 4 bo'limli taqdimot tayyorla",
  "  Desktop'da my-site sayt loyihasini tuz",
  "  Mavjud React loyihasiga ProductList komponentini qo'sh",
  "  node papkasidagi json fayllarni top",
  "  YouTube'da o'zbekcha qo'shiq qo'y",
  "  Telegramda xabar yubor",
  "  Seni kim yaratgan?",
  "",
  "Buyruqlar:",
  "  /send <@username yoki telefon> <xabar matni>",
  "  /send me <xabar matni>",
  "  /open <dastur nomi yoki mavjud fayl/papka yo'li>",
  "  /contacts [ism]",
  "  /apps [qidiruv] — o'rnatilgan dasturlar",
  "  /find [papka] <fayl yoki matn> — mavjud fayl/papka qidirish",
  "  /read [papka] <fayl> — matn faylini chatda o'qish",
  "  /youtube <qo'shiq yoki video> — O'rol profilida birinchi videoni ijro etish",
  "  /cancel — joriy xabar yuborishni bekor qilish",
  "  /new — suhbat tarixini tozalash",
  "  /help",
  "  /exit — faqat terminaldan chiqish",
  "",
  "Telegram interfeysi: Saqlangan xabarlar (Saved Messages).",
].join("\n");

function identityAnswer(text) {
  if (/\b(?:yoz|yubor|jonat|xabar)\b/i.test(text)) {
    return null;
  }
  const normalized = String(text || "")
    .toLocaleLowerCase("uz")
    .replace(/[‘’ʻʼ`']/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
  if (/(?:^| )(?:seni|ozingni) kim (?:yaratgan|yasagan|yaratdi)(?: |$)/.test(normalized)
    || /(?:^| )yaratuvching kim(?: |$)/.test(normalized)
    || /^kim (?:yasagan|yaratgan)$/.test(normalized)) {
    return "Meni Jumanazarov O'rolboy yaratgan.";
  }
  if (/(?:^| )(?:sen kimsan|isming nima|ozingni tanishtir|ozing kim)(?: |$)/.test(normalized)) {
    return "Men Kvantman.";
  }
  return null;
}

function hasOfficeText(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function preserveFormalAnswers(draft, answers) {
  const data = { ...(draft?.data && typeof draft.data === "object" ? draft.data : {}) };
  for (const [field, value] of Object.entries(answers && typeof answers === "object" ? answers : {})) {
    if (!hasOfficeText(data[field]) && hasOfficeText(value)) data[field] = value;
  }
  return { ...(draft || {}), ...(Object.keys(data).length ? { data } : {}) };
}

function isDirectRewriteRequest(text) {
  const value = String(text || "")
    .toLocaleLowerCase("uz")
    .replace(/[‘’ʻʼ`']/g, "");
  const rewrite = /\b(?:yangitdan|yangidan|qaytadan|qayta|yangi\s+matn)\b/.test(value);
  const write = /\b(?:yoz|yozib|yozish|saqla|saqlash)\b/.test(value);
  const remove = /\b(?:ochir|ochirib|olib\s+tashla)\b/.test(value);
  const replace = /\b(?:almashtir|almashtirib|orniga)\b/.test(value);
  return (rewrite && write) || (remove && write) || (replace && write);
}

function explicitRewriteContent(text) {
  const value = String(text || "");
  const quoted = value.match(/(?:o['’]?rniga|orniga)\s+["“«]([\s\S]*?)["”»]\s*(?:(?:matn(?:ni)?|mazmun)\s*)?(?:yoz|yozib|saqla)\b/i);
  if (quoted) return quoted[1];
  const block = value.match(/(?:quyidagi\s+matn(?:ni)?\s+yoz|yangi\s+matn)\s*:\s*([\s\S]*)$/i);
  return block ? block[1].trim() : null;
}

function rewriteContentFromReplacements(replacements) {
  if (!replacements.length) return null;
  const parts = replacements.map((item) => item.new);
  const content = parts.every((part) => part === "") ? "" : parts.filter((part) => part !== "").join("\n");
  return documentEditor.normalizeRewriteContent(content);
}

function officeDraftFrom(operation, pending, decision) {
  return preserveFormalAnswers(
    officeAgentApi.mergeOfficeDraft(
      officeAgentApi.mergeOfficeDraft(pending?.officeDraft, decision?.officeDraft),
      {
        app: operation.app,
        query: operation.query || operation.name,
        directory: operation.directory,
        extension: operation.extension || operation.format,
        data: operation.data,
      },
    ),
    pending?.officeAnswers,
  );
}

function desktopFolderContext(text, pending) {
  const explicit = computerApi.extractDesktopFolderRequest(text);
  if (explicit) return { ...explicit, explicit: true };
  if (pending?.desktopFolder?.name) return { ...pending.desktopFolder, explicit: false };
  return null;
}

function applyDesktopFolderOperations(operations, folder) {
  if (!folder?.name) return operations;
  const targetDirectory = path.join("Desktop", folder.name);
  const folderName = appsApi.normalizeWords(folder.name);
  const shortName = appsApi.normalizeWords(path.basename(folder.name.replace(/[\\/]+/g, path.sep)));
  const normalized = operations.map((operation) => {
    if (operation?.type === "create_file") {
      return { ...operation, directory: targetDirectory };
    }
    if (operation?.type === "open_folder") {
      const query = appsApi.normalizeWords(operation.query);
      if (query === folderName || query === shortName) {
        return { ...operation, query: folder.name, directory: "Desktop" };
      }
    }
    return operation;
  });
  if (normalized.some((operation) => operation?.type === "create_folder")) return normalized;
  if (!folder.explicit && !normalized.some((operation) => operation?.type === "create_file")) return normalized;
  const opensFolder = normalized.some((operation) => ["open_folder", "open_path"].includes(operation?.type));
  return [{
    type: "create_folder",
    query: folder.name,
    directory: "Desktop",
    open: Boolean(folder.open) && !opensFolder,
  }, ...normalized];
}

function applyDesktopFolderDecision(decision, folder) {
  if (!folder?.name) return decision;
  if (decision.action === "computer") {
    return {
      ...decision,
      operations: applyDesktopFolderOperations(decision.operations || [], folder),
      desktopFolder: folder,
    };
  }
  if (decision.action === "ask_user" && ["office_format", "office_details"].includes(decision.askedFor)) {
    return {
      ...decision,
      officeDraft: { ...(decision.officeDraft || {}), directory: path.join("Desktop", folder.name) },
      desktopFolder: folder,
    };
  }
  if (decision.action === "office_generate") {
    return {
      ...decision,
      officeDraft: { ...(decision.officeDraft || {}), directory: path.join("Desktop", folder.name) },
      desktopFolder: folder,
    };
  }
  return decision;
}

function recordFormalOfficeAnswer(pending, text) {
  if (pending?.askedFor !== "office_details" || pending?.officeFormalFlow !== true) return false;
  const answer = String(text || "").trim();
  if (!answer) return false;
  const field = pending.officeQuestionField || officeAgentApi.formalWordQuestionItem(pending.officeDraft?.data)?.field;
  if (!field) return false;
  pending.officeDraft = preserveFormalAnswers(
    officeAgentApi.mergeOfficeDraft(pending.officeDraft, { data: { [field]: answer } }),
    pending.officeAnswers,
  );
  pending.officeAnswers = { ...(pending.officeAnswers || {}), [field]: answer };
  return true;
}

function formalOfficeOperation(draft) {
  return {
    type: "create_file",
    app: draft?.app || "word",
    extension: draft?.extension || ".docx",
    query: draft?.query || "Ariza",
    directory: draft?.directory || "Desktop",
    open: true,
    data: { ...(draft?.data || {}) },
  };
}

function isExcelCreateOperation(operation) {
  if (!operation || operation.type !== "create_file") return false;
  if (appsApi.resolveApplicationKey(operation.app || "") === "excel") return true;
  const extension = String(operation.extension || operation.format || "").toLowerCase();
  const nameExtension = path.extname(String(operation.query || operation.name || "")).toLowerCase();
  return [".xlsx", ".xls"].includes(extension) || [".xlsx", ".xls"].includes(nameExtension);
}

function hasExplicitExcelIntent(text, pending) {
  if (pending?.officeExplicit === true) return true;
  if (officeAgentApi.isOfficeConversionTo(text, "excel")) return true;
  const value = String(text || "").toLocaleLowerCase("uz");
  if (!/\bexcel\b|\.xlsx\b|\.xls\b/.test(value)) return false;
  if (pending?.askedFor === "office_format") return true;
  const createsFile = /\b(?:yarat\w*|tuz\w*|tayyorla\w*|hisobla\w*|yoz\w*)\b/.test(value);
  const namesWorkbook = /\b(?:jadval\w*|fayl\w*|hisobot\w*|ro['’]yxat\w*|smeta\w*|balans\w*|byudjet\w*|mahsulot\w*|ombor\w*|buxgalter\w*)\b/.test(value);
  return createsFile && namesWorkbook;
}

function isUnauthorizedExcelDecision(text, pending, decision) {
  if (pending?.officeExplicit === true) return false;
  if (officeAgentApi.isOfficeConversionRequest(text)) return false;
  const createsExcel = decision.action === "computer"
    && (decision.operations || []).some(isExcelCreateOperation);
  const draftsExcel = decision.action === "ask_user"
    && decision.askedFor === "office_details"
    && isExcelCreateOperation({ type: "create_file", ...(decision.officeDraft || {}) });
  return (createsExcel || draftsExcel) && !hasExplicitExcelIntent(text, pending);
}

function requestsRemovedBranding(text) {
  const value = String(text || "");
  if (!/\b(?:mualliflik|watermark|kvant\s+ai)\b/i.test(value)) return false;
  return /siz\b|\bolib\s+tashla\b|\byo['’]q\s+qil\b|\bkerak\s+emas\b/i.test(value);
}

function isProgrammingProjectRequest(text) {
  const value = String(text || "");
  const technology = /\.(?:js|jsx|ts|tsx|html?|css|scss|sass|less|json|jsonc|py|vue|svelte)\b|\b(?:node(?:\.js)?|react|next\.js|angular|vue|svelte|typescript|javascript|python|frontend|backend|sayt|veb[- ]?sayt|o['’]yin|oyin|komponent|arxivitektura|loyiha|kod|ilova|dastur|bot|api|mobil|do['’]kon|ma['’]lumotlar\s+bazasi)\b/i.test(value);
  const creation = /\b(?:yarat\w*|tuz\w*|qur\w*|qo['’]sh\w*|qosh\w*|rejala\w*|arxivitektura\w*|boshlash|boshla|ishlab\w*|yoz\w*|tayyorla\w*)\b/i.test(value);
  return technology && creation;
}

function extractProjectDirectory(text) {
  const value = String(text || "");
  const absolute = value.match(/[a-z]:[\\/][^\r\n"'“”]+/i)?.[0]
    ?.replace(/[),;]+$/, "")
    .split(/\s+(?:manzilida|manzili|ichiga|ichida|papkasida|papkasiga|papkasini|loyihasiga|uchun|dekan|dagi)\b/i)[0]
    .trim();
  if (absolute) return absolute;
  return value.match(/\b(?:Desktop|Ish stoli)[\\/][^\s,;]+/i)?.[0] || null;
}

function projectConfirmationIntent(text) {
  const normalized = String(text || "")
    .toLocaleLowerCase("uz")
    .replace(/[‘’ʻʼ`']/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
  if (["ha", "haa", "roziman", "rozimisiz", "tasdiqlayman", "tayyorla", "boshla", "ok", "okay", "albatta", "davom et", "davom eting", "yarat", "yarating"].includes(normalized)) {
    return "yes";
  }
  if (["yoq", "bekor", "bekor qil", "kerak emas", "toxtat", "yoq kerak emas"].includes(normalized)) {
    return "no";
  }
  return null;
}

function isOfficeMisroute(text, decision) {
  if (!isProgrammingProjectRequest(text)) return false;
  if (decision.action === "ask_user" && ["office_format", "office_details"].includes(decision.askedFor)) return true;
  return decision.action === "computer"
    && (decision.operations || []).some((operation) => operation.type === "create_file" && /^(?:word|excel|powerpoint|publisher)$/i.test(operation.app || ""));
}

function createKvantRuntime(options = {}) {
  const apiId = Number(process.env.TELEGRAM_API_ID);
  const apiHash = process.env.TELEGRAM_API_HASH;
  const geminiModel = process.env.GEMINI_MODEL || DEFAULT_MODEL;
  const sessionPath = options.sessionPath || path.join(__dirname, ".kvant.session");
  const initialSession = fs.existsSync(sessionPath)
    ? fs.readFileSync(sessionPath, "utf8").trim()
    : process.env.TELEGRAM_SESSION_STRING || "";
  const session = new StringSession(initialSession);
  const client = new TelegramClient(session, apiId, apiHash, {
    connectionRetries: 5,
    autoReconnect: true,
  });
  const conversations = new Map();
  const queues = new Map();
  const agentMessageIds = new Set();
  const onStatus = typeof options.onStatus === "function" ? options.onStatus : () => {};
  const onAuth = typeof options.onAuth === "function" ? options.onAuth : null;
  const onTelegramReply = typeof options.onTelegramReply === "function" ? options.onTelegramReply : () => {};
  const askKvantFn = typeof options.askKvant === "function" ? options.askKvant : askKvant;
  const computerApiImpl = options.computerApi || computerApi;
  const projectApiImpl = { ...projectAgentApi, ...(options.projectApi || {}) };
  const officeExtensions = { word: ".docx", excel: ".xlsx", powerpoint: ".pptx" };

  function conversionOperation(operation, text) {
    if (!operation || operation.type !== "create_file" || !officeAgentApi.isOfficeConversionRequest(text)) return operation;
    const target = officeAgentApi.extractOfficeFileReferences(text).find((item) => item.role === "destination");
    const kind = target?.kind || officeAgentApi.conversionTargetKind(text);
    return officeAgentApi.prepareOfficeOperation({
      ...operation,
      app: kind,
      extension: officeExtensions[kind],
      query: operation.query || "Office konversiyasi",
      directory: operation.directory || "Desktop",
      data: { ...(operation.data || {}), source_text: officeAgentApi.extractOfficeSourceText(text) },
    }, text);
  }

  async function generateOfficeDocument(conversation, decision, reply, savedState = null) {
    const initial = officeAgentApi.normalizeOfficeGeneration(decision.generation);
    const state = savedState ? {
      ...savedState,
      questions: [...savedState.questions],
    } : {
      topic: initial?.topic || "Test",
      targetCount: initial?.target_count,
      questions: [],
      officeDraft: officeAgentApi.mergeOfficeDraft(conversation.pending?.officeDraft, decision.officeDraft),
    };
    if (!Number.isInteger(state.targetCount) || state.targetCount < 1 || state.targetCount > 1000) {
      const answer = "Test soni 1 dan 1000 gacha bo'lishi kerak. Hech qanday fayl yaratilmadi.";
      conversation.pending = null;
      appendHistory(conversation, "assistant", answer);
      await reply(answer);
      return;
    }
    state.officeDraft = {
      app: "word",
      extension: ".docx",
      query: state.officeDraft.query || `${state.topic} testlari`,
      directory: state.officeDraft.directory || "Desktop",
      data: { ...(state.officeDraft.data || {}), document_type: "test", title: state.officeDraft.data?.title || state.topic, topic: state.topic },
    };

    let batch = savedState ? null : initial;
    let requests = 0;
    try {
      while (state.questions.length < state.targetCount) {
        const nextNumber = state.questions.length + 1;
        if (!batch) {
          if (requests >= 50) throw new Error("AI testlarni yetarlicha tez qaytarmadi.");
          requests += 1;
          const continuation = await askKvantFn({
            text: `Test generatsiyasini davom ettir. Keyingi ${Math.min(25, state.targetCount - state.questions.length)} ta savolni ${nextNumber}-raqamdan boshlab qaytar.`,
            history: [],
            pending: { askedFor: "office_generation", officeGeneration: state },
          });
          if (continuation.action !== "office_generate") throw new Error("AI keyingi test partini qaytarmadi.");
          batch = continuation.generation;
        }
        const normalized = officeAgentApi.normalizeOfficeGeneration({
          topic: batch?.topic || state.topic,
          target_count: state.targetCount,
          batch_start: nextNumber,
          questions: batch?.questions,
        });
        if (!normalized?.questions.length) throw new Error("AI bo'sh yoki to'liq bo'lmagan test partini qaytardi.");
        const known = new Set(state.questions.map((item) => item.question.toLocaleLowerCase("uz")));
        const fresh = normalized.questions.filter((item) => {
          const key = item.question.toLocaleLowerCase("uz");
          if (known.has(key)) return false;
          known.add(key);
          return true;
        });
        if (!fresh.length) throw new Error("AI oldingi test savollarini takrorladi.");
        state.questions.push(...fresh.slice(0, state.targetCount - state.questions.length));
        batch = null;
      }

      const operation = {
        type: "create_file",
        app: "word",
        extension: ".docx",
        query: state.officeDraft.query,
        directory: state.officeDraft.directory,
        open: true,
        data: { ...state.officeDraft.data, questions: state.questions },
      };
      const answer = await computerApiImpl.executeOperations([operation]);
      conversation.pending = null;
      appendHistory(conversation, "assistant", answer);
      await reply(answer);
    } catch (error) {
      console.error("Katta test generatsiyasi bajarilmadi:", error);
      const resumable = state.questions.length && state.questions.length < state.targetCount;
      conversation.pending = resumable
        ? { askedFor: "office_generation", officeGeneration: state }
        : null;
      const answer = `Testlarni yig'ishda xato yuz berdi: ${error.message} ${state.questions.length}/${state.targetCount} savol saqlandi. Fayl yaratilmadi.${resumable ? ' "davom et" deb yozsangiz qolgan savollarni davom ettiraman.' : " So'rovni qayta yuboring."}`;
      appendHistory(conversation, "assistant", answer);
      await reply(answer);
    }
  }

  let me = null;
  let closing = false;
  let started = false;

  function getConversation(key) {
    if (!conversations.has(key)) {
      conversations.set(key, { history: [], pending: null });
    }
    return conversations.get(key);
  }

  function appendHistory(conversation, role, content) {
    conversation.history.push({ role, content });
    if (conversation.history.length > 10) {
      conversation.history = conversation.history.slice(-10);
    }
  }

  function rememberAgentMessage(chatId, message) {
    agentMessageIds.add(`${chatId}:${message.id}`);
    if (agentMessageIds.size > 200) {
      agentMessageIds.delete(agentMessageIds.values().next().value);
    }
  }

  function enqueue(key, task) {
    const previous = queues.get(key) || Promise.resolve();
    const current = previous.catch(() => {}).then(task);
    queues.set(key, current);
    current.finally(() => {
      if (queues.get(key) === current) {
        queues.delete(key);
      }
    }).catch(() => {});
    return current;
  }

  function parseSend(text) {
    const match = text.match(/^\/send(?:@\w+)?\s+(\S+)\s+([\s\S]+)$/i);
    if (!match || !match[2].trim()) {
      return null;
    }
    return { recipient: match[1], body: match[2].trim() };
  }

  function contactLabel(contact) {
    const username = contact.username ? ` (@${contact.username})` : "";
    const phone = contact.phone ? ` — ${contact.phone}` : "";
    return `${contact.name}${username}${phone}`;
  }

  function fallbackDecision(text, pending) {
    if (pending?.askedFor === "project_confirm") {
      return {
        action: "ask_user",
        askedFor: "project_confirm",
        projectDraft: pending.projectDraft || null,
        reply: "Reja saqlanib turibdi. Tasdiqlash uchun \"ha\" deb yozing yoki qaysi faylni o'zgartirish kerakligini ko'rsating.",
      };
    }
    if (pending?.askedFor === "project_directory") {
      return { action: "project_analyze", projectDraft: { directory: text.trim() }, reply: "Loyiha papkasini tekshiryapman." };
    }
    if (pending?.askedFor === "project_plan") {
      return {
        action: "ask_user",
        askedFor: "project_plan",
        projectDraft: pending.projectDraft || null,
        reply: "Loyiha rejasini AI tayyorlay olmadi. Kerakli fayllarni qayta yozing.",
      };
    }
    if (isProgrammingProjectRequest(text)) {
      const directory = extractProjectDirectory(text);
      return {
        action: "project_analyze",
        projectDraft: directory ? { directory } : null,
        reply: "Loyiha rejasini tayyorlayman.",
      };
    }
    if (pending?.askedFor === "office_format" || pending?.askedFor === "office_details") {
      return {
        action: "ask_user",
        recipient: null,
        target: null,
        targetApps: [],
        message: null,
        askedFor: pending.askedFor,
        officeDraft: pending.officeDraft || null,
        reply: pending.askedFor === "office_format"
          ? "Office formatini AI tayyorlay olmadi. Qaysi dastur yoki format kerakligini qayta yozing."
          : "Office ma'lumotlarini AI tayyorlay olmadi. Yetishmayotgan ma'lumotlarni qayta yozing.",
      };
    }
    const localTarget = appsApi.parseOpenRequest(text);
    if (localTarget) {
      return {
        action: "open_target",
        recipient: null,
        target: localTarget,
        targetApps: [],
        message: null,
        askedFor: null,
        reply: "Ochilmoqda...",
      };
    }

    const match = text.match(/^(.+?)(?:ga|ka)\s+(?:yoz|xabar\s+yubor|yubor|jo['’]nat)\b\s*([\s\S]*)$/i);
    if (match) {
      const recipient = match[1].trim();
      const message = match[2].trim();
      if (!message) {
        return {
          action: "ask_user",
          recipient,
          message: null,
          askedFor: "message",
          reply: "Nima deb yozay?",
        };
      }
    }

    if (pending?.askedFor === "message" && pending.recipient) {
      return {
        action: "ask_user",
        recipient: pending.recipient,
        message: pending.message || null,
        askedFor: "message",
        reply: "Gemini AI xizmati vaqtincha javob bermadi. Xabar yuborilmadi; keyinroq qayta urinib ko'ring.",
      };
    }

    if (pending && !pending.recipient && !pending.message) {
      return {
        action: "ask_user",
        recipient: text.trim(),
        message: null,
        askedFor: "message",
        reply: "Nima deb yozay?",
      };
    }

    if (/\b(?:xabar\s+yubor|telegramda\s+yoz|yubor|yoz)\b/i.test(text)) {
      return {
        action: "ask_user",
        recipient: null,
        message: null,
        askedFor: "both",
        reply: "Kimga va qanday xabar yuboray?",
      };
    }

    return {
      action: "chat",
      recipient: null,
      message: null,
      askedFor: null,
      reply: "Gemini AI xizmati vaqtincha javob bermayapti. Keyinroq qayta urinib ko'ring.",
    };
  }

  async function deliverMessage(recipient, body, conversation, reply) {
    const message = String(body || "").trim();
    if (!message) {
      conversation.pending = { recipient, askedFor: "message", options: [], message: null };
      await reply("Nima deb yozay?");
      return;
    }

    try {
      const resolved = recipient?.entity
        ? { status: "found", contact: recipient }
        : await contactsApi.resolveRecipient(client, recipient);

      if (resolved.status === "not_found") {
        conversation.pending = { recipient: null, askedFor: "recipient", options: [], message };
        await reply("Kontakt topilmadi. To'g'ri ism, @username yoki telefon raqamini ayting.");
        return;
      }

      if (resolved.status === "ambiguous") {
        const choices = resolved.matches
          .map((contact, index) => `${index + 1}. ${contactLabel(contact)}`)
          .join("\n");
        conversation.pending = {
          recipient: null,
          askedFor: "recipient",
          options: resolved.matches,
          message,
        };
        await reply(`Bir nechta kontakt topildi:\n${choices}\nQaysi biriga yuboray? Raqamini yoki ismini yozing.`);
        return;
      }

      const result = await contactsApi.sendTelegramMessage(client, resolved, message);
      result.messages?.forEach((sentMessage) => {
        rememberAgentMessage(sentMessage.chatId ?? me.id, sentMessage);
      });
      conversation.pending = null;
      const parts = result.messages?.length > 1 ? ` (${result.messages.length} qismda)` : "";
      const confirmation = `Yuborildi: ${result.contact.name}${parts} (message id: ${result.sent.id})`;
      appendHistory(conversation, "assistant", confirmation);
      await reply(confirmation);
    } catch (error) {
      console.error("Xabar yuborilmadi:", error);
      await reply("Xabar yuborilmadi. Kontaktni va internet ulanishini tekshiring.");
    }
  }

  async function openWindowsTargets(targets, conversation, reply) {
    const results = [];
    for (const rawTarget of targets) {
      try {
        results.push(await computerApiImpl.openTarget(rawTarget));
      } catch (error) {
        console.error("Ilova yoki fayl ochilmadi:", error);
        results.push(error.message || "Ilova yoki faylni ochib bo'lmadi.");
      }
    }

    conversation.pending = null;
    const summary = results.length === 1
      ? results[0]
      : results.map((result, index) => `${index + 1}. ${result}`).join("\n");
    appendHistory(conversation, "assistant", summary);
    await reply(summary);
  }

  async function openWindowsTarget(target, conversation, reply) {
    await openWindowsTargets([target], conversation, reply);
  }

  async function loadAttachmentContext(attachments) {
    const images = [];
    const fileContext = [];
    const documents = [];
    for (const attachment of Array.isArray(attachments) ? attachments : []) {
      if (!attachment || typeof attachment.path !== "string" || !attachment.path) continue;
      const isImage = attachment.kind === "image" || /^image\//i.test(String(attachment.mime || ""));
      try {
        if (isImage) {
          const data = fs.readFileSync(attachment.path).toString("base64");
          images.push({ name: attachment.name || "rasm", mime: attachment.mime || "image/png", data });
          continue;
        }
        const document = await documentReader.extractDocument(attachment.path, { mode: "full" });
        documents.push(document);
        fileContext.push(documentReader.contextForAI(document));
      } catch (error) {
        fileContext.push({ name: attachment.name || "fayl", error: String(error.message || error).slice(0, 500) });
      }
    }
    return { images, fileContext, documents };
  }

  async function readQueryDocument(query, directory, mode = "full") {
    const value = String(query || "").trim();
    if (!value || typeof computerApiImpl.readDocument !== "function") return null;
    return computerApiImpl.readDocument(value, directory || null, mode);
  }

  function matchDocument(documents, name, allowFirst = true) {
    const rawNeedle = String(name || "").toLowerCase().replace(/\\/g, "/").trim();
    const needle = path.posix.basename(rawNeedle).replace(/\.[a-z0-9]+$/i, "").trim();
    if (!needle) return allowFirst ? documents[0] || null : null;
    const document = documents.find((item) => {
      const rawName = String(item?.name || item?.path || "").toLowerCase().replace(/\\/g, "/");
      const base = path.posix.basename(rawName).replace(/\.[a-z0-9]+$/i, "").trim();
      return base === needle || (needle.length >= 4 && (base.includes(needle) || needle.includes(base)));
    });
    return document || (allowFirst ? documents[0] || null : null);
  }

  function operationFromDocument(operation, document) {
    const parsed = documentReader.toParsedSource(document);
    return officeAgentApi.prepareOfficeOperationFromParsed({ ...operation, data: { ...(operation.data || {}) } }, parsed);
  }

  function fileWorkKey(value) {
    return path.posix.basename(String(value || "").replace(/\\/g, "/").toLowerCase()).replace(/\.[a-z0-9]+$/i, "").trim();
  }

  function createdFilePath(result) {
    const match = String(result || "").match(/^Yaratildi(?: va ochildi)?:\s*(.+)$/mi);
    return match ? match[1].trim() : "";
  }

  function fileWorkResultError(result) {
    const value = String(result || "");
    if (value === "Bunday nomdagi papka yoki fayl kompyuterdan topilmadi") {
      const error = new Error(value);
      error.code = "FILE_OR_FOLDER_NOT_FOUND";
      return error;
    }
    return /^Xato:/m.test(value) ? new Error(value.replace(/^Xato:\s*/gm, "")) : null;
  }

  async function executeFileWorkOperation(operation) {
    const result = typeof computerApiImpl.executeOperation === "function"
      ? await computerApiImpl.executeOperation(operation)
      : await computerApiImpl.executeOperations([operation]);
    const error = fileWorkResultError(result);
    if (error) throw error;
    return result;
  }

  function requestsFileWork(decision, context) {
    const operations = decision?.operations || [];
    const analyze = operations.some((op) => op && op.type === "read_file" && op.analyze === true);
    const convertFile = operations.some((op) => op && op.type === "create_file" && op.source_file);
    const attachmentConvert = (context.documents?.length || 0) > 0
      && operations.some((op) => op && op.type === "create_file" && !op.data?.source_text && !op.data?.rows && !op.data?.paragraphs && !op.data?.slides);
    return analyze || convertFile || attachmentConvert;
  }

  async function maybeHandleFileWork(text, decision, conversation, context, reply) {
    if (decision?.action !== "computer") return false;
    const operations = officeAgentApi.resolveOfficeWorkflow(text, decision.operations || []);
    const normalizedDecision = { ...decision, operations };
    if (!requestsFileWork(normalizedDecision, context)) return false;
    const documents = [...(context.documents || [])];
    const attachmentDocuments = [...documents];
    const queries = [];
    const earlierCreations = new Set();
    for (const operation of operations) {
      if (operation.type === "read_file" && operation.analyze === true) {
        queries.push({ query: operation.query, directory: operation.directory });
      } else if (operation.type === "create_file") {
        if (operation.source_file && !earlierCreations.has(fileWorkKey(operation.source_file))) {
          queries.push({ query: operation.source_file, directory: operation.directory });
        }
        earlierCreations.add(fileWorkKey(operation.query));
      }
    }
    let lookupFailed = false;
    for (const item of queries) {
      if (!item.query || matchDocument(documents, item.query, false)) continue;
      try {
        const document = await readQueryDocument(item.query, item.directory, "full");
        if (document) documents.push(document);
        else lookupFailed = true;
      } catch {
        lookupFailed = true;
      }
    }
    const needsAnalysisDocument = operations.some((operation) => operation.type === "read_file" && operation.analyze === true);
    if (needsAnalysisDocument && !documents.length) {
      const answer = lookupFailed
        ? "Bunday nomdagi papka yoki fayl kompyuterdan topilmadi"
        : "Tahlil uchun fayl topilmadi.";
      appendHistory(conversation, "assistant", answer);
      await reply(answer);
      return true;
    }

    const convertOperations = operations.filter((op) => op && op.type === "create_file");
    if (convertOperations.length) {
      const results = [];
      const created = new Map();
      conversation.pending = null;
      try {
        for (const operation of convertOperations) {
          let document = null;
          if (operation.source_file) {
            document = matchDocument(documents, operation.source_file, false);
            if (!document) {
              const previous = created.get(fileWorkKey(operation.source_file));
              if (previous) {
                const previousPath = createdFilePath(previous.result);
                if (previousPath) document = await readQueryDocument(previousPath, null, "full");
              } else {
                document = await readQueryDocument(operation.source_file, operation.directory, "full");
              }
            }
            if (!document) {
              const error = new Error("Bunday nomdagi papka yoki fayl kompyuterdan topilmadi");
              error.code = "FILE_OR_FOLDER_NOT_FOUND";
              throw error;
            }
          } else {
            document = attachmentDocuments.length === 1
              ? attachmentDocuments[0]
              : matchDocument(attachmentDocuments, operation.query, false);
          }
          const hasOfficeData = operation.data?.source_text || operation.data?.rows || operation.data?.paragraphs || operation.data?.slides;
          const prepared = document && !hasOfficeData ? operationFromDocument(operation, document) : operation;
          const result = await executeFileWorkOperation(prepared);
          results.push(result);
          created.set(fileWorkKey(operation.query), { result, operation });
        }
        const answer = results.join("\n\n");
        appendHistory(conversation, "assistant", answer);
        await reply(answer);
      } catch (error) {
        const partial = results.length ? `\n\n${results.join("\n\n")}` : "";
        const answer = error.code === "FILE_OR_FOLDER_NOT_FOUND"
          ? `Bunday nomdagi papka yoki fayl kompyuterdan topilmadi${partial}`
          : `Faylni konversiya qilishda xato yuz berdi: ${error.message}${partial}`;
        appendHistory(conversation, "assistant", answer);
        await reply(answer);
      }
      return true;
    }

    const analysisContext = documents.map((document) => documentReader.contextForAI(document));
    let second;
    try {
      second = await askKvantFn({
        text,
        history: conversation.history.slice(0, -1),
        pending: conversation.pending,
        fileContext: analysisContext,
        images: context.images || [],
      });
    } catch (error) {
      console.error("Fayl tahlili qarori olinmadi:", error);
      const answer = documentReader.formatDocuments(documents);
      appendHistory(conversation, "assistant", answer);
      await reply(answer);
      return true;
    }
    if (second?.action === "computer" && (second.operations || []).some((op) => op && op.type === "edit_file")) {
      if (await maybeHandleEditReview(second, conversation, reply, text)) {
        return true;
      }
    }
    if (second?.action === "computer" && (second.operations || []).some((op) => op && op.type === "create_file")) {
      const prepared = (second.operations || []).map((operation) => (operation.type === "create_file" && !operation.data?.rows && !operation.data?.paragraphs && !operation.data?.slides
        ? operationFromDocument(operation, matchDocument(documents, operation.source_file || operation.query, false))
        : operation));
      conversation.pending = null;
      const results = [];
      for (const operation of prepared) results.push(await executeFileWorkOperation(operation));
      const answer = results.join("\n\n");
      appendHistory(conversation, "assistant", answer);
      await reply(answer);
      return true;
    }
    conversation.pending = null;
    const answer = second?.reply || documentReader.formatDocuments(documents);
    appendHistory(conversation, "assistant", answer);
    await reply(answer);
    return true;
  }

  function formatDocumentReview(filePath, replacements, summary, rewriteContent = null) {
    const rewriting = typeof rewriteContent === "string";
    const items = rewriting
      ? [`Butun matn yangisiga almashtiriladi: “${rewriteContent.slice(0, 500) || "[bo'sh matn]"}”`]
      : replacements.slice(0, 30).map((item, index) => (
        `${index + 1}. ${item.reason ? `${item.reason}\n   ` : ""}“${item.old.slice(0, 220)}” → “${item.new.slice(0, 220)}”`
      ));
    return [
      `Fayl: ${filePath}`,
      summary ? `Tahlil: ${summary}` : "",
      items.join("\n"),
      rewriting
        ? "Butun matnni almashtirishga ruxsat berasizmi?"
        : "Mana shu joylarda xatolar bor. Tuzatishga ruxsat berasizmi? Shartli javob bersangiz, faqat ruxsat etilgan joylar o'zgaradi.",
    ].filter(Boolean).join("\n\n");
  }

  async function applyEditItem(item) {
    return item.rewrite
      ? documentEditor.applyDocumentEdits(item.filePath, [], { rewrite: true, content: item.content })
      : documentEditor.applyDocumentEdits(item.filePath, item.replacements);
  }

  function formatEditResult(result, rewrite = false) {
    const count = result.applied.reduce((total, item) => total + (Number(item.count) || 0), 0);
    const warnings = result.warnings.length ? `\nEslatma: ${result.warnings.slice(0, 5).join("; ")}` : "";
    const summary = rewrite ? "Butun matn to'liq qayta yozildi." : `${count} ta tuzatish qo'llandi.`;
    return `Fayl yangilandi: ${result.path}\n${summary}${result.backupPath ? `\nZaxira nusxa: ${result.backupPath}` : ""}${warnings}`;
  }

  async function maybeHandleEditReview(decision, conversation, reply, text = "") {
    if (decision?.action !== "computer") return false;
    const editOperations = (decision.operations || []).filter((operation) => operation && operation.type === "edit_file");
    if (!editOperations.length) return false;
    const directIntent = isDirectRewriteRequest(text);
    const requestedContent = directIntent ? explicitRewriteContent(text) : null;
    const prepared = [];
    let directRewriteIncomplete = false;
    for (const operation of editOperations) {
      const replacements = documentEditor.normalizeReplacements(operation.replacements);
      let rewrite = operation.mode === "rewrite" || Object.prototype.hasOwnProperty.call(operation, "content");
      let content = rewrite ? documentEditor.normalizeRewriteContent(operation.content) : null;
      if (directIntent && (!rewrite || content === null)) {
        const fallback = requestedContent !== null
          ? documentEditor.normalizeRewriteContent(requestedContent)
          : rewriteContentFromReplacements(replacements);
        if (fallback !== null) {
          rewrite = true;
          content = fallback;
        }
      }
      if (directIntent && (!rewrite || content === null)) {
        directRewriteIncomplete = true;
        continue;
      }
      if (rewrite && content === null) continue;
      if (!rewrite && !replacements.length) continue;
      try {
        const filePath = await computerApiImpl.resolveFilePath(operation.query, operation.directory);
        prepared.push({ filePath, replacements: rewrite ? [] : replacements, operation, rewrite, content });
      } catch {
        const answer = "Bunday nomdagi papka yoki fayl kompyuterdan topilmadi";
        appendHistory(conversation, "assistant", answer);
        await reply(answer);
        return true;
      }
    }
    if (directIntent && directRewriteIncomplete) {
      const answer = "To'liq qayta yozish uchun yaroqli yangi matn topilmadi. Fayl o'zgartirilmadi.";
      appendHistory(conversation, "assistant", answer);
      await reply(answer);
      return true;
    }
    if (!prepared.length) {
      const answer = "Faylda bajariladigan aniq tahrir topilmadi. Fayl o'zgartirilmadi.";
      appendHistory(conversation, "assistant", answer);
      await reply(answer);
      return true;
    }

    const direct = directIntent && prepared.every((item) => item.rewrite);
    if (direct) {
      const results = [];
      for (const item of prepared) {
        try {
          const result = await applyEditItem(item);
          if (result.changed) results.push({ result, rewrite: item.rewrite });
        } catch (error) {
          const answer = `Faylni yangilashda xato yuz berdi: ${error.message}`;
          appendHistory(conversation, "assistant", answer);
          await reply(answer);
          return true;
        }
      }
      conversation.pending = null;
      const answer = results.length
        ? results.map((item) => formatEditResult(item.result, item.rewrite)).join("\n\n")
        : "Ko'rsatilgan matn faylda topilmadi yoki o'zgarish talab qilinmadi. Fayl o'zgartirilmadi.";
      appendHistory(conversation, "assistant", answer);
      await reply(answer);
      return true;
    }

    const first = prepared[0];
    try {
      if (typeof computerApiImpl.openFile === "function") {
        await computerApiImpl.openFile(first.filePath);
      }
    } catch (error) {
      console.error("Tahlil qilinayotgan faylni ochib bo'lmadi:", error);
    }
    conversation.pending = {
      recipient: null,
      askedFor: "document_review",
      options: [],
      message: null,
      filePath: first.filePath,
      replacements: first.rewrite ? [] : first.replacements,
      rewriteContent: first.rewrite ? first.content : null,
      summary: String(decision.reply || "").slice(0, 2000),
    };
    const answer = formatDocumentReview(first.filePath, conversation.pending.replacements, conversation.pending.summary, conversation.pending.rewriteContent);
    appendHistory(conversation, "assistant", answer);
    await reply(answer);
    return true;
  }

  function fallbackReviewSelection(text, replacements) {
    const quoted = [...text.matchAll(/["“'«](.+?)["”'»]/g)].map((match) => match[1].trim()).filter(Boolean);
    if (quoted.length) {
      const excluded = /\b(?:dan|dan\s+keyin)\s+boshqa\b/i.test(text);
      const filtered = replacements.filter((item) => {
        const haystack = `${item.old} ${item.reason}`.toLowerCase();
        return quoted.some((phrase) => haystack.includes(phrase.toLowerCase())) !== excluded;
      });
      if (filtered.length) return filtered;
    }
    if (/\b(?:barchasini|hammasini|ha|mayli|roziman)\b/i.test(text) && !/\b(?:boshqa|dan\s+boshqa)\b/i.test(text)) {
      return replacements;
    }
    return [];
  }

  async function handleDocumentReviewReply(text, conversation, reply) {
    const pending = conversation.pending;
    if (/^(?:yo'?q|shart\s+emas|kerak\s+emas|rad\s+etaman|bekor)\b/i.test(text.trim())) {
      conversation.pending = null;
      const answer = "Bekor qilindi. Fayl o'zgartirilmadi.";
      appendHistory(conversation, "assistant", answer);
      await reply(answer);
      return;
    }
    const rewriting = typeof pending.rewriteContent === "string";
    let selected = pending.replacements || [];
    const conditional = /\b(?:faqat|lekin|ammo|boshqa|dan\s+boshqa)\b/i.test(text);
    const approveAll = !conditional && (/^(?:ha|mayli|roziman|xa|ok|tuzat|tuzating)\b/i.test(text.trim())
      || /\b(?:barchasini|hammasini)\s+tuzat\b/i.test(text));
    if (!rewriting && !approveAll) {
      try {
        const filterDecision = await askKvantFn({
          text: `Foydalanuvchi tuzatishga quyidagi shartli javob berdi: "${text}". Avvalgi tahlil: ${JSON.stringify({ summary: pending.summary, replacements: pending.replacements })}. Faqat foydalanuvchi ruxsat etgan replacements ni action=computer va edit_file operatsiyasida qaytar. Rad javobida bo'sh massiv qaytar.`,
          history: [],
          pending,
        });
        const edit = (filterDecision?.operations || []).find((operation) => operation && operation.type === "edit_file");
        selected = documentEditor.normalizeReplacements(edit?.replacements);
      } catch (error) {
        console.error("Shartli tahrir tanlovi tahlil qilinmadi:", error);
      }
      if (!selected.length) selected = fallbackReviewSelection(text, pending.replacements || []);
    }
    if (rewriting ? !approveAll : !selected.length) {
      conversation.pending = null;
      const answer = "Hech qanday o'zgartirish ruxsat etilmadi. Fayl o'zgartirilmadi.";
      appendHistory(conversation, "assistant", answer);
      await reply(answer);
      return;
    }
    try {
      const result = rewriting
        ? await documentEditor.applyDocumentEdits(pending.filePath, [], { rewrite: true, content: pending.rewriteContent })
        : await documentEditor.applyDocumentEdits(pending.filePath, selected);
      conversation.pending = null;
      if (!result.changed) {
        const answer = "Ko'rsatilgan matn faylda topilmadi yoki o'zgarish talab qilinmadi. Fayl o'zgartirilmadi.";
        appendHistory(conversation, "assistant", answer);
        await reply(answer);
        return;
      }
      const answer = formatEditResult(result, rewriting);
      appendHistory(conversation, "assistant", answer);
      await reply(answer);
    } catch (error) {
      conversation.pending = null;
      const answer = `Faylni tahrirlashda xato yuz berdi: ${error.message} Fayl avvalgi holatiga qaytarildi.`;
      appendHistory(conversation, "assistant", answer);
      await reply(answer);
    }
  }

  async function processNaturalMessage(key, text, reply, context = {}) {
    const conversation = getConversation(key);
    const identity = identityAnswer(text);
    if (identity) {
      appendHistory(conversation, "user", text);
      appendHistory(conversation, "assistant", identity);
      await reply(identity);
      return;
    }

    if (conversation.pending?.askedFor === "document_review") {
      appendHistory(conversation, "user", text);
      await handleDocumentReviewReply(text, conversation, reply);
      return;
    }

    if (conversation.pending?.askedFor === "project_confirm") {
      const pending = conversation.pending;
      appendHistory(conversation, "user", text);
      const intent = projectConfirmationIntent(text);
      if (intent === "no") {
        conversation.pending = null;
        const answer = "Bekor qilindi. Hech qanday fayl yoki papka yaratilmadi.";
        appendHistory(conversation, "assistant", answer);
        await reply(answer);
        return;
      }
      if (intent === "yes") {
        try {
          const applied = await projectApiImpl.applyProjectPlan({
            directory: pending.projectDraft.directory,
            analysis: pending.projectAnalysis,
            changes: pending.projectDraft.changes,
          });
          const changes = Array.isArray(applied) ? applied : pending.projectDraft.changes;
          conversation.pending = null;
          const answer = projectApiImpl.formatCreatedReport(pending.projectDraft.directory, changes);
          appendHistory(conversation, "assistant", answer);
          await reply(answer);
        } catch (error) {
          console.error("Loyiha rejasi bajarilmadi:", error);
          const answer = `Rejani bajarishda xato yuz berdi: ${error.message} Fayllar yaratilmadi yoki yaratilganlari orqaga qaytarildi. Rejani o'zgartirish uchun fayl nomini yozing.`;
          appendHistory(conversation, "assistant", answer);
          await reply(answer);
        }
        return;
      }

      let revision = null;
      try {
        revision = await askKvantFn({
          text,
          history: conversation.history.slice(0, -1),
          pending,
        });
      } catch (error) {
        console.error("Loyiha rejasi yangilanmadi:", error);
      }
      if (revision?.action === "project_plan") {
        try {
          const changes = projectApiImpl.normalizeProjectPlan(pending.projectAnalysis, revision.projectDraft?.changes);
          pending.projectDraft = {
            ...pending.projectDraft,
            stack: revision.projectDraft?.stack || pending.projectDraft.stack,
            summary: revision.projectDraft?.summary || pending.projectDraft.summary,
            changes,
          };
          const answer = projectApiImpl.formatPlanConfirmation(pending.projectAnalysis, changes, pending.projectDraft);
          appendHistory(conversation, "assistant", answer);
          await reply(answer);
          return;
        } catch (error) {
          const answer = `Yangilangan reja xavfsiz emas: ${error.message} Avvalgi reja saqlanib turibdi.`;
          appendHistory(conversation, "assistant", answer);
          await reply(answer);
          return;
        }
      }
      const answer = "Reja saqlanib turibdi. Qayta tahlil qilinmaydi. Tasdiqlash uchun \"ha\" deb yozing yoki qaysi faylni o'zgartirish kerakligini ko'rsating.";
      appendHistory(conversation, "assistant", answer);
      await reply(answer);
      return;
    }

    if (conversation.pending?.askedFor === "recipient" && conversation.pending.options?.length) {
      const number = Number(text.trim());
      let selected = Number.isInteger(number)
        ? conversation.pending.options[number - 1]
        : null;
      if (!selected) {
        const matches = contactsApi.searchContacts(text, conversation.pending.options);
        selected = matches.length === 1 ? matches[0] : null;
      }
      if (selected) {
        appendHistory(conversation, "user", text);
        if (conversation.pending.message) {
          await deliverMessage(selected, conversation.pending.message, conversation, reply);
        } else {
          conversation.pending = { recipient: selected.name, askedFor: "message", options: [], message: null };
          const question = `${selected.name}ga nima deb yozay?`;
          appendHistory(conversation, "assistant", question);
          await reply(question);
        }
        return;
      }
    }

    appendHistory(conversation, "user", text);
    if (conversation.pending?.askedFor === "office_generation" && conversation.pending.officeGeneration) {
      await generateOfficeDocument(conversation, {}, reply, conversation.pending.officeGeneration);
      return;
    }
    const acceptedFormalAnswer = recordFormalOfficeAnswer(conversation.pending, text);
    let decision;
    try {
      decision = await askKvantFn({
        text,
        history: conversation.history.slice(0, -1),
        pending: conversation.pending,
        fileContext: context.fileContext || [],
        images: context.images || [],
      });
    } catch (error) {
      console.error("AI qarori olinmadi:", error);
      decision = fallbackDecision(text, conversation.pending);
    }

    const folderContext = desktopFolderContext(text, conversation.pending);
    decision = applyDesktopFolderDecision(decision, folderContext);

    if (await maybeHandleEditReview(decision, conversation, reply, text)) {
      return;
    }

    if (await maybeHandleFileWork(text, decision, conversation, context, reply)) {
      return;
    }

    if (isOfficeMisroute(text, decision)) {
      const directory = extractProjectDirectory(text) || decision.projectDraft?.directory || decision.target;
      decision = {
        action: "project_analyze",
        projectDraft: directory ? { directory } : null,
        reply: "Dasturlash faylini loyiha rejasi orqali tayyorlayman.",
      };
    }

    if (acceptedFormalAnswer && conversation.pending?.officeFormalFlow === true) {
      const formalDraft = preserveFormalAnswers(
        officeAgentApi.mergeOfficeDraft(conversation.pending.officeDraft, decision.officeDraft),
        conversation.pending.officeAnswers,
      );
      const missingFormalQuestion = officeAgentApi.formalWordQuestionItem(formalDraft?.data);
      const hasCreateOperation = decision.action === "computer"
        && (decision.operations || []).some((operation) => operation?.type === "create_file");
      if (!missingFormalQuestion && !hasCreateOperation) {
        decision = { action: "computer", operations: [formalOfficeOperation(formalDraft)] };
      } else if (missingFormalQuestion && !hasCreateOperation) {
        decision = {
          ...decision,
          action: "ask_user",
          askedFor: "office_details",
          officeDraft: decision.officeDraft || null,
        };
      }
    }

    if (isUnauthorizedExcelDecision(text, conversation.pending, decision)) {
      conversation.pending = null;
      const answer = "Excel faylini faqat aniq buyruq bilan yarataman. Masalan: “Excel'da mahsulotlar jadvalini yarat”. Hech qanday fayl yaratilmadi.";
      appendHistory(conversation, "assistant", answer);
      await reply(answer);
      return;
    }

    if (decision.action === "office_generate") {
      await generateOfficeDocument(conversation, decision, reply);
      return;
    }

    if (decision.action === "ask_user"
      && ["office_format", "office_details"].includes(decision.askedFor)
      && officeAgentApi.isOfficeConversionRequest(text)) {
      const kind = officeAgentApi.conversionTargetKind(text);
      const draft = officeAgentApi.mergeOfficeDraft(conversation.pending?.officeDraft, decision.officeDraft);
      const operation = officeAgentApi.prepareOfficeOperation({
        type: "create_file",
        app: kind,
        extension: officeExtensions[kind],
        query: draft.query || "Office konversiyasi",
        directory: draft.directory || "Desktop",
        open: true,
        data: { ...(draft.data || {}), source_text: text },
      }, text);
      const validation = officeAgentApi.validateOfficeRequest(operation);
      if (validation?.complete) {
        decision = { ...decision, action: "computer", operations: [operation], askedFor: null };
      }
    }

    if (["project_analyze", "project_plan"].includes(decision.action) && !conversation.pending?.projectAnalysis) {
      const directoryValue = decision.projectDraft?.directory || decision.target || extractProjectDirectory(text);
      if (!directoryValue) {
        conversation.pending = { recipient: null, askedFor: "project_directory", options: [], message: null };
        const answer = "Loyiha yoki fayllar qaysi papkaga tayyorlanishini aniq yo'l bilan yozing. Masalan: Desktop\\my-site";
        appendHistory(conversation, "assistant", answer);
        await reply(answer);
        return;
      }

      let directory = directoryValue;
      let analysis = null;
      try {
        directory = projectApiImpl.resolveProjectDirectory(directoryValue);
        analysis = await projectApiImpl.analyzeProjectTarget(directory, decision.projectDraft?.stack || "");
        const planDecision = decision.action === "project_plan" ? decision : await askKvantFn({
          text,
          history: conversation.history.slice(0, -1),
          pending: { recipient: null, askedFor: "project_plan", options: [], message: null, projectDraft: { directory } },
          projectAnalysis: analysis,
        });
        if (planDecision.action !== "project_plan") {
          throw new Error("AI loyiha fayllari rejasini qaytarmadi.");
        }
        const changes = projectApiImpl.normalizeProjectPlan(analysis, planDecision.projectDraft?.changes);
        conversation.pending = {
          recipient: null,
          askedFor: "project_confirm",
          options: [],
          message: null,
          projectDraft: {
            directory,
            stack: planDecision.projectDraft?.stack || analysis.stackLabel,
            summary: planDecision.projectDraft?.summary || "",
            changes,
          },
          projectAnalysis: analysis,
        };
        const answer = projectApiImpl.formatPlanConfirmation(analysis, changes, conversation.pending.projectDraft);
        appendHistory(conversation, "assistant", answer);
        await reply(answer);
      } catch (error) {
        console.error("Loyiha tahlili yoki rejasi tayyorlanmadi:", error);
        conversation.pending = analysis
          ? {
              recipient: null,
              askedFor: "project_plan",
              options: [],
              message: null,
              projectDraft: { directory },
              projectAnalysis: analysis,
            }
          : { recipient: null, askedFor: "project_directory", options: [], message: null };
        const answer = `Loyiha rejasini tayyorlab bo'lmadi: ${error.message} Hech qanday fayl yaratilmadi. ${analysis ? "Kerakli fayllarni qayta yozing." : "Mavjud yoki yangi loyiha papkasining to'g'ri manzilini yozing."}`;
        appendHistory(conversation, "assistant", answer);
        await reply(answer);
      }
      return;
    }

    if (decision.action === "project_plan") {
      const analysis = conversation.pending?.projectAnalysis;
      const directory = conversation.pending?.projectDraft?.directory;
      if (!analysis || !directory) {
        const answer = "Avval loyiha papkasining manzilini ko'rsating.";
        conversation.pending = { recipient: null, askedFor: "project_directory", options: [], message: null };
        appendHistory(conversation, "assistant", answer);
        await reply(answer);
        return;
      }
      try {
        const changes = projectApiImpl.normalizeProjectPlan(analysis, decision.projectDraft?.changes);
        conversation.pending = {
          recipient: null,
          askedFor: "project_confirm",
          options: [],
          message: null,
          projectDraft: {
            directory,
            stack: decision.projectDraft?.stack || conversation.pending?.projectDraft?.stack || analysis.stackLabel,
            summary: decision.projectDraft?.summary || conversation.pending?.projectDraft?.summary || "",
            changes,
          },
          projectAnalysis: analysis,
        };
        const answer = projectApiImpl.formatPlanConfirmation(analysis, changes, conversation.pending.projectDraft);
        appendHistory(conversation, "assistant", answer);
        await reply(answer);
      } catch (error) {
        const answer = `Reja qabul qilinmadi: ${error.message} Hech qanday fayl yaratilmadi.`;
        appendHistory(conversation, "assistant", answer);
        await reply(answer);
      }
      return;
    }

    if (decision.action === "computer") {
      const baseOperations = decision.operations?.length
        ? decision.operations
        : decision.targetApps?.length
          ? decision.targetApps.map((app) => ({ type: "open_app", app }))
          : decision.target
            ? [{ type: "open_path", query: decision.target }]
            : [];
      let operations = officeAgentApi.resolveOfficeWorkflow(text, baseOperations)
        .map((operation) => conversionOperation(operation, text));
      operations = applyDesktopFolderOperations(operations, folderContext);
      if (requestsRemovedBranding(text)) {
        operations = operations.map((operation) => operation.type === "create_file"
          ? { ...operation, data: { ...(operation.data || {}), branding: false } }
          : operation);
      }
      if (!operations.length) {
        const answer = decision.reply || "Qaysi dastur, fayl yoki amalni bajaray?";
        appendHistory(conversation, "assistant", answer);
        await reply(answer);
        return;
      }

      const executableOperations = [];
      for (const operation of operations) {
        const initialValidation = officeAgentApi.validateOfficeRequest(operation);
        if (!initialValidation) {
          executableOperations.push(operation);
          continue;
        }
        const officeDraft = officeDraftFrom(operation, conversation.pending, decision);
        const mergedOperation = { ...operation, ...officeDraft, type: "create_file" };
        const validation = officeAgentApi.validateOfficeRequest(mergedOperation);
        const formalQuestionItem = validation.kind === "word"
          ? officeAgentApi.formalWordQuestionItem(officeDraft.data, true)
          : null;
        const formalQuestion = formalQuestionItem?.text || "";
        const formalFlowStarted = conversation.pending?.askedFor === "office_details"
          && conversation.pending?.officeFormalFlow === true;
        if (formalQuestion && !formalFlowStarted) {
          conversation.pending = {
            recipient: null,
            askedFor: "office_details",
            options: [],
            message: null,
            officeDraft: officeAgentApi.prepareFormalWordQuestionnaire(officeDraft),
            officeFormalFlow: true,
            officeQuestionField: formalQuestionItem.field,
            officeAnswers: {},
            ...(folderContext ? { desktopFolder: folderContext } : {}),
          };
          appendHistory(conversation, "assistant", formalQuestion);
          await reply(formalQuestion);
          return;
        }
        if (!validation.complete) {
          const missingFormalQuestionItem = validation.kind === "word"
            ? officeAgentApi.formalWordQuestionItem(officeDraft.data)
            : null;
          const question = missingFormalQuestionItem?.text || validation.question;
          conversation.pending = {
            recipient: null,
            askedFor: validation.kind ? "office_details" : "office_format",
            options: [],
            message: null,
            officeDraft,
            officeExplicit: validation.kind === "excel" && hasExplicitExcelIntent(text, conversation.pending),
            ...(missingFormalQuestionItem
              ? {
                  officeFormalFlow: true,
                  officeQuestionField: missingFormalQuestionItem.field,
                  officeAnswers: conversation.pending?.officeAnswers || {},
                }
              : {}),
            ...(folderContext ? { desktopFolder: folderContext } : {}),
          };
          appendHistory(conversation, "assistant", question);
          await reply(question);
          return;
        }
        executableOperations.push(mergedOperation);
      }

      conversation.pending = null;
      const answer = await computerApiImpl.executeOperations(executableOperations);
      appendHistory(conversation, "assistant", answer);
      await reply(answer);
      return;
    }

    if (decision.action === "open_target") {
      const targets = decision.targetApps?.length
        ? decision.targetApps
        : decision.target
          ? [decision.target]
          : [];
      if (!targets.length) {
        const answer = "Qaysi dastur yoki faylni ochay?";
        appendHistory(conversation, "assistant", answer);
        await reply(answer);
        return;
      }
      await openWindowsTargets(targets, conversation, reply);
      return;
    }

    if (decision.action === "send_message") {
      const recipient = decision.recipient || conversation.pending?.recipient || null;
      const message = decision.message || conversation.pending?.message || null;
      if (!recipient || !message) {
        const askedFor = !recipient && !message ? "both" : !recipient ? "recipient" : "message";
        const question = !recipient && !message
          ? "Kimga va qanday xabar yuboray?"
          : !recipient
            ? "Kimga yuboray?"
            : "Nima deb yozay?";
        conversation.pending = { recipient, askedFor, options: [], message };
        const answer = decision.reply || question;
        appendHistory(conversation, "assistant", answer);
        await reply(answer);
        return;
      }
      await deliverMessage(recipient, message, conversation, reply);
      return;
    }

    if (decision.action === "ask_user") {
      const recipient = decision.recipient || conversation.pending?.recipient || null;
      const askedFor = decision.askedFor || conversation.pending?.askedFor || (!recipient ? "both" : "message");
      let officeDraft = ["office_format", "office_details"].includes(askedFor)
        ? preserveFormalAnswers(
            officeAgentApi.mergeOfficeDraft(conversation.pending?.officeDraft, decision.officeDraft),
            conversation.pending?.officeAnswers,
          )
        : null;
      if (askedFor === "office_details") {
        const requestedType = officeAgentApi.inferFormalWordType(text);
        if (requestedType && (!officeDraft || !officeDraft.data?.document_type)) {
          officeDraft = {
            ...(officeDraft || {}),
            app: officeDraft?.app || "word",
            query: officeDraft?.query || requestedType,
            directory: officeDraft?.directory || "Desktop",
            extension: officeDraft?.extension || ".docx",
            data: { ...(officeDraft?.data || {}), document_type: requestedType },
          };
        }
      }
      const formalFlowStarted = conversation.pending?.askedFor === "office_details"
        && conversation.pending?.officeFormalFlow === true;
      const formalQuestionItem = officeDraft && askedFor === "office_details"
        ? officeAgentApi.formalWordQuestionItem(officeDraft.data, !formalFlowStarted)
        : null;
      const formalQuestion = formalQuestionItem?.text || "";
      if (officeDraft && requestsRemovedBranding(text)) {
        officeDraft.data = { ...(officeDraft.data || {}), branding: false };
      }
      const pendingOfficeDraft = formalQuestion && !formalFlowStarted
        ? officeAgentApi.prepareFormalWordQuestionnaire(officeDraft)
        : officeDraft;
      const projectDraft = ["project_directory", "project_plan", "project_confirm"].includes(askedFor)
        ? decision.projectDraft || conversation.pending?.projectDraft || null
        : null;
      const projectAnalysis = ["project_plan", "project_confirm"].includes(askedFor)
        ? conversation.pending?.projectAnalysis || null
        : null;
      const desktopFolder = decision.desktopFolder || conversation.pending?.desktopFolder || null;
      conversation.pending = {
        recipient,
        askedFor,
        options: [],
        message: decision.message || null,
        ...(pendingOfficeDraft && Object.keys(pendingOfficeDraft).length ? { officeDraft: pendingOfficeDraft } : {}),
        ...(pendingOfficeDraft && isExcelCreateOperation({ type: "create_file", ...pendingOfficeDraft })
          ? { officeExplicit: conversation.pending?.officeExplicit === true || hasExplicitExcelIntent(text, conversation.pending) }
          : {}),
        ...(formalQuestionItem
          ? {
              officeFormalFlow: true,
              officeQuestionField: formalQuestionItem.field,
              officeAnswers: conversation.pending?.officeAnswers || {},
            }
          : {}),
        ...(desktopFolder ? { desktopFolder } : {}),
        ...(projectDraft ? { projectDraft } : {}),
        ...(projectAnalysis ? { projectAnalysis } : {}),
      };
      const answer = formalQuestion || decision.reply || (askedFor === "project_directory"
        ? "Loyiha papkasining manzilini yozing."
        : askedFor === "project_plan"
          ? "Qaysi fayllarni yaratish kerakligini yozing."
          : askedFor === "office_format"
            ? "Qaysi ofis dasturi yoki fayl formati kerak?"
            : askedFor === "office_details"
              ? "Office hujjati uchun qo'shimcha ma'lumot kerak."
              : !recipient ? "Kimga va qanday xabar yuboray?" : "Nima deb yozay?");
      appendHistory(conversation, "assistant", answer);
      await reply(answer);
      return;
    }

    conversation.pending = null;
    appendHistory(conversation, "assistant", decision.reply);
    await reply(decision.reply);
  }

  function isCompositionCommand(text) {
    return /(?:\bhaqida\s+ma['’]lumot|\bkechik\w*|\buzr\w*|\bkod(?:ini)?\s+yoz|\bdastur(?:ni)?\s+yoz|\bmatn(?:ni)?\s+yoz|\btayyorla\b)/i.test(text);
  }

  async function prepareDirectSend(text, parsed, conversation, reply) {
    appendHistory(conversation, "user", text);
    if (!isCompositionCommand(parsed.body)) {
      await deliverMessage(parsed.recipient, parsed.body, conversation, reply);
      return;
    }

    try {
      const decision = await askKvantFn({
        text: parsed.body,
        history: conversation.history.slice(0, -1),
        pending: {
          recipient: parsed.recipient,
          askedFor: "message",
          exactText: false,
        },
      });
      if (decision.action !== "send_message" || !decision.message) {
        await reply("AI xabarni tayyorlay olmadi. Xabar yuborilmadi.");
        return;
      }
      await deliverMessage(parsed.recipient, decision.message, conversation, reply);
    } catch (error) {
      console.error("AI xabar tayyorlay olmadi:", error);
      await reply("AI xizmati javob bermadi. Xabar yuborilmadi; keyinroq qayta urinib ko'ring.");
    }
  }

  async function runComputerCommand(operation, conversation, reply) {
    conversation.pending = null;
    const answer = await computerApiImpl.executeOperations([operation]);
    appendHistory(conversation, "assistant", answer);
    await reply(answer);
  }

  async function executeCommand(text, conversation, reply) {
    const [rawCommand, ...args] = text.split(/\s+/);
    const command = rawCommand.toLowerCase();

    if (command === "/help" || command === "/start") {
      await reply(HELP_TEXT);
      return;
    }

    if (command === "/cancel") {
      conversation.pending = null;
      await reply("Joriy xabar yuborish bekor qilindi.");
      return;
    }

    if (command === "/new") {
      conversation.history = [];
      conversation.pending = null;
      await reply("Yangi suhbat boshlandi.");
      return;
    }

    if (command === "/open") {
      const target = args.join(" ").trim();
      if (!target) {
        await reply("To'g'ri format: /open <dastur nomi yoki fayl/papka yo'li>");
        return;
      }
      await openWindowsTarget(target, conversation, reply);
      return;
    }

    if (command === "/apps") {
      await runComputerCommand({ type: "list_apps", query: args.join(" "), limit: 20 }, conversation, reply);
      return;
    }

    if (command === "/find" || command === "/read") {
      if (!args.length) {
        await reply(`To'g'ri format: /${command.slice(1)} [papka] <fayl yoki matn>`);
        return;
      }
      const directory = args.length > 1 && computerApiImpl.resolveDirectory(args[0]) ? args.shift() : null;
      const extensions = [];
      const last = args[args.length - 1];
      if (last && /^\.[a-z0-9]{1,10}$/i.test(last)) {
        extensions.push(last.toLowerCase());
        args.pop();
      }
      const query = args.join(" ").trim();
      if (!query) {
        await reply(`To'g'ri format: /${command.slice(1)} [papka] <fayl yoki matn>`);
        return;
      }
      await runComputerCommand({
        type: command === "/find" ? "find_files" : "read_file",
        query,
        directory,
        extensions,
        limit: 10,
        includeDirectories: command === "/find",
      }, conversation, reply);
      return;
    }

    if (command === "/youtube") {
      const query = args.join(" ").trim();
      if (!query) {
        await reply("To'g'ri format: /youtube <qo'shiq yoki video nomi>");
        return;
      }
      await runComputerCommand({
        type: "browser",
        browser: "chrome",
        profile: "O'rol",
        action: "play_first",
        site: "youtube",
        query,
      }, conversation, reply);
      return;
    }

    if (command === "/contacts") {
      try {
        const all = await contactsApi.listContacts(client);
        const matches = args.length ? contactsApi.searchContacts(args.join(" "), all) : all;
        if (!matches.length) {
          await reply("Mos kontakt topilmadi.");
          return;
        }
        const list = matches.slice(0, 20).map((contact, index) => `${index + 1}. ${contactLabel(contact)}`).join("\n");
        await reply(list);
      } catch (error) {
        console.error("Kontaktlar ro'yxati olinmadi:", error);
        await reply("Kontaktlar ro'yxatini olishda xato yuz berdi.");
      }
      return;
    }

    if (command === "/send") {
      const parsed = parseSend(text);
      if (!parsed) {
        await reply("To'g'ri format: /send <@username yoki kontakt ismi> <xabar matni>");
        return;
      }
      await prepareDirectSend(text, parsed, conversation, reply);
      return;
    }

    if (command === "/exit" || command === "/quit") {
      await reply("Bu buyruq faqat terminalda ishlaydi.");
      return;
    }

    await reply("Noma'lum buyruq. Yordam uchun /help yozing.");
  }

  async function handleTelegramMessage(event) {
    const message = event.message;
    const senderId = message.senderId ?? (message.out ? me.id : null);
    if (!senderId || String(senderId) !== String(me.id)) {
      return;
    }

    const chatId = message.chatId ?? me.id;
    if (String(chatId) !== String(me.id)) {
      return;
    }
    const messageKey = `${chatId}:${message.id}`;
    if (agentMessageIds.has(messageKey)) {
      agentMessageIds.delete(messageKey);
      return;
    }

    const text = message.message?.trim();
    if (!text) {
      return;
    }

    const key = `telegram:${chatId}`;
    const conversation = getConversation(key);
    const reply = async (content) => {
      const sent = await client.sendMessage(chatId, {
        message: content,
        replyTo: message.id,
        parseMode: false,
      });
      rememberAgentMessage(chatId, sent);
      onTelegramReply(content);
    };

    enqueue(key, async () => {
      if (text.startsWith("/")) {
        await executeCommand(text, conversation, reply);
      } else if (String(chatId) === String(me.id)) {
        await processNaturalMessage(key, text, reply);
      }
    }).catch(async (error) => {
      console.error("Telegram suhbatida xato:", error);
      await reply("Xatolik yuz berdi. Keyinroq qayta urinib ko'ring.").catch(() => {});
    });
  }

  async function requestAuth(kind) {
    if (!onAuth) {
      throw new Error("Telegram sessiyasi topilmadi. Ilovada Telegram kirish sozlamalarini yoqing.");
    }
    return onAuth(kind);
  }

  async function start() {
    if (started) {
      return;
    }
    if (!Number.isInteger(apiId) || apiId <= 0 || !apiHash) {
      throw new Error("TELEGRAM_API_ID va TELEGRAM_API_HASH muhit o'zgaruvchilarini to'ldiring.");
    }
    if (!process.env.GEMINI_API_KEY) {
      throw new Error("GEMINI_API_KEY muhit o'zgaruvchisini .env fayliga qo'shing.");
    }

    onStatus("Telegram ulanmoqda...");
    await client.start({
      phoneNumber: () => requestAuth("phoneNumber"),
      phoneCode: () => requestAuth("phoneCode"),
      password: () => requestAuth("password"),
      onError: (error) => {
        console.error("Telegram kirish xatosi:", error.message);
        if (error.code === "ERR_KVANT_AUTH_CANCELLED") {
          throw error;
        }
      },
    });

    me = await client.getMe();
    const account = me.username ? `@${me.username}` : me.phone || String(me.id);
    const savedSession = client.session.save();
    if (savedSession !== initialSession) {
      fs.writeFileSync(sessionPath, savedSession, {
        encoding: "utf8",
        mode: 0o600,
      });
    }

    client.addEventHandler(handleTelegramMessage, new NewMessage({}));
    started = true;
    onStatus(`Telegram: ${account} | Gemini: ${geminiModel}`);
  }

  async function handleText(text, reply, chatId = "desktop", attachments = []) {
    const cleaned = String(text || "").trim();
    const hasAttachments = Array.isArray(attachments) && attachments.length > 0;
    if (!cleaned && !hasAttachments) {
      return;
    }
    const key = `desktop:${String(chatId || "desktop").slice(0, 64)}`;
    const conversation = getConversation(key);
    return enqueue(key, async () => {
      if (cleaned.startsWith("/")) {
        await executeCommand(cleaned, conversation, reply);
        return;
      }
      const context = hasAttachments
        ? await loadAttachmentContext(attachments)
        : { images: [], fileContext: [], documents: [] };
      const messageText = cleaned || (context.images.length && !context.documents.length
        ? "Yuborilgan rasmni ko'rib chiq va nima ekanligini ayt."
        : "Yuborilgan faylni o'qi va tahlil qil.");
      await processNaturalMessage(key, messageText, reply, context);
    });
  }

  async function stop() {
    if (closing) {
      return;
    }
    closing = true;
    try {
      await client.disconnect();
    } finally {
      started = false;
    }
  }

  return {
    HELP_TEXT,
    start,
    stop,
    handleText,
    getMe: () => me,
    getClient: () => client,
    getSessionPath: () => sessionPath,
    getModel: () => geminiModel,
  };
}

module.exports = {
  HELP_TEXT,
  createKvantRuntime,
  identityAnswer,
};
