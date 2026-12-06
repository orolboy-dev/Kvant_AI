const { Api } = require("telegram");

const CACHE_TTL_MS = 5 * 60 * 1000;
const DIALOG_LIMIT = 250;
const TELEGRAM_MESSAGE_LIMIT = 3500;

let cachedContacts = [];
let cachedAt = 0;

function normalize(value) {
  return String(value || "")
    .toLocaleLowerCase("uz")
    .replace(/[‘’`']/g, "")
    .replace(/[^\p{L}\p{N}@+]+/gu, " ")
    .trim();
}

function displayName(entity) {
  const fullName = [entity.firstName, entity.lastName].filter(Boolean).join(" ").trim();
  if (fullName) {
    return fullName;
  }
  if (entity.title) {
    return entity.title;
  }
  if (entity.username) {
    return `@${entity.username}`;
  }
  if (entity.phone) {
    return entity.phone;
  }
  return `Telegram ${entity.id}`;
}

function toContact(entity) {
  return {
    id: String(entity.id),
    name: displayName(entity),
    firstName: entity.firstName || "",
    lastName: entity.lastName || "",
    title: entity.title || "",
    username: entity.username || "",
    phone: entity.phone ? String(entity.phone) : "",
    kind: entity.className === "User" ? "user" : entity.className === "Chat" ? "chat" : "channel",
    entity,
  };
}

function addContact(map, entity) {
  if (!entity || entity.id === undefined || entity.deleted) {
    return;
  }

  const key = `${entity.className || "Peer"}:${entity.id}`;
  if (!map.has(key)) {
    map.set(key, toContact(entity));
  }
}

async function savedContacts(client) {
  try {
    const result = await client.invoke(new Api.contacts.GetContacts({}));
    return result.users || [];
  } catch (error) {
    console.warn("Telegram kontaktlari raw API orqali olinmadi:", error.message);
    return [];
  }
}

async function listContacts(client, { refresh = false } = {}) {
  if (!refresh && cachedAt && Date.now() - cachedAt < CACHE_TTL_MS) {
    return cachedContacts;
  }

  const map = new Map();
  const [users, dialogs, archivedDialogs] = await Promise.all([
    savedContacts(client),
    client.getDialogs({ limit: DIALOG_LIMIT }),
    client.getDialogs({ limit: DIALOG_LIMIT, archived: true }).catch(() => []),
  ]);
  users.forEach((entity) => addContact(map, entity));
  dialogs.forEach((dialog) => addContact(map, dialog.entity));
  archivedDialogs.forEach((dialog) => addContact(map, dialog.entity));

  cachedContacts = [...map.values()].sort((a, b) => a.name.localeCompare(b.name, "uz"));
  cachedAt = Date.now();
  return cachedContacts;
}

function cleanRecipientQuery(value) {
  return normalize(value)
    .replace(/^@/, "")
    .replace(/\b(?:xabar\s+yubor|yoz|yubor|jonat)\b.*$/i, "")
    .replace(/[?!.,]+$/g, "")
    .trim();
}

function withoutDativeSuffix(token) {
  return token.length > 4 ? token.replace(/(?:ga|ka|qa)$/i, "") : token;
}

function queryVariants(query) {
  const cleaned = cleanRecipientQuery(query);
  const words = cleaned.split(" ").filter(Boolean);
  if (!words.length) {
    return [];
  }

  const fallbackWords = [...words];
  fallbackWords[fallbackWords.length - 1] = withoutDativeSuffix(fallbackWords[fallbackWords.length - 1]);
  const fallback = fallbackWords.join(" ");
  return [...new Set([cleaned, fallback])].filter(Boolean);
}

function scoreContact(contact, queries, phoneQuery) {
  const fullName = normalize(contact.name);
  const firstName = normalize(contact.firstName);
  const lastName = normalize(contact.lastName);
  const title = normalize(contact.title);
  const username = normalize(contact.username).replace(/^@/, "");
  const phone = normalize(contact.phone);
  const aliases = [firstName, lastName, title, username].filter(Boolean);
  const compactAliases = [fullName, ...aliases].map((alias) => alias.replace(/\s/g, ""));
  const aliasWords = aliases.flatMap((alias) => alias.split(" ").filter(Boolean));
  const nameWords = fullName.split(" ").filter(Boolean);
  let best = 0;

  for (const query of queries) {
    const queryWords = query.split(" ").filter(Boolean);
    const compactQuery = query.replace(/\s/g, "");
    if (fullName === query || aliases.includes(query) || (compactQuery.length >= 4 && compactAliases.includes(compactQuery))) {
      best = Math.max(best, 100);
    } else if (fullName.startsWith(`${query} `)) {
      best = Math.max(best, 95);
    } else if (queryWords.length === 1 && queryWords[0].length >= 4 && aliasWords.includes(queryWords[0])) {
      best = Math.max(best, 95);
    } else if (aliases.some((alias) => alias.startsWith(query))) {
      best = Math.max(best, 90);
    } else if (nameWords.includes(query)) {
      best = Math.max(best, 85);
    } else if (queryWords.length > 1 && queryWords.every((word) => nameWords.includes(word))) {
      best = Math.max(best, 80);
    }
  }

  if (phoneQuery.length >= 7 && phone && phoneQuery === phone.replace(/\D/g, "")) {
    best = Math.max(best, 100);
  }

  return best;
}

function searchContacts(query, contacts) {
  const queries = queryVariants(query);
  const phoneQuery = cleanRecipientQuery(query).replace(/\D/g, "");
  const matches = contacts
    .map((contact) => ({
      contact,
      score: scoreContact(contact, queries, phoneQuery),
    }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || a.contact.name.localeCompare(b.contact.name, "uz"));

  if (!matches.length) {
    return [];
  }

  const bestScore = matches[0].score;
  return matches.filter((item) => item.score === bestScore).map((item) => item.contact);
}

async function resolveRecipient(client, query) {
  if (query && typeof query === "object" && query.entity) {
    return { status: "found", contact: query };
  }

  const value = String(query || "").trim();
  const normalized = normalize(value);
  if (["me", "men", "ozim", "o zim", "saqlangan xabarlar"].includes(normalized)) {
    return {
      status: "found",
      contact: {
        id: "me",
        name: "O'zim (Saqlangan xabarlar)",
        entity: "me",
        kind: "self",
      },
    };
  }

  let contacts = await listContacts(client);
  let matches = searchContacts(value, contacts);
  if (!matches.length) {
    contacts = await listContacts(client, { refresh: true });
    matches = searchContacts(value, contacts);
  }
  if (matches.length === 1) {
    return { status: "found", contact: matches[0] };
  }
  if (matches.length > 1) {
    return { status: "ambiguous", matches };
  }

  if (/^@[A-Za-z0-9_]{4,}$/.test(value) || /^\+?[\d\s-]{7,20}$/.test(value)) {
    try {
      const entity = await client.getEntity(value);
      return { status: "found", contact: toContact(entity) };
    } catch {
      return { status: "not_found" };
    }
  }

  return { status: "not_found" };
}

function splitTelegramMessage(text) {
  const chunks = [];
  let remaining = String(text);

  while (remaining.length > TELEGRAM_MESSAGE_LIMIT) {
    let cut = remaining.lastIndexOf("\n", TELEGRAM_MESSAGE_LIMIT);
    if (cut < 1000) {
      cut = remaining.lastIndexOf(" ", TELEGRAM_MESSAGE_LIMIT);
    }
    if (cut < 1000) {
      cut = TELEGRAM_MESSAGE_LIMIT;
    }
    chunks.push(remaining.slice(0, cut));
    remaining = remaining.slice(cut);
  }

  if (remaining) {
    chunks.push(remaining);
  }
  return chunks;
}

async function sendTelegramMessage(client, recipient, body) {
  const resolved = recipient?.status
    ? recipient
    : await resolveRecipient(client, recipient);

  if (resolved.status !== "found") {
    throw new Error("Xabar yuborish uchun kontakt aniq emas.");
  }

  const message = String(body || "").trim();
  if (!message) {
    throw new Error("Yuboriladigan xabar matni bo'sh.");
  }

  const chunks = splitTelegramMessage(message);
  const messages = [];
  for (const chunk of chunks) {
    messages.push(await client.sendMessage(resolved.contact.entity, {
      message: chunk,
      parseMode: false,
    }));
  }

  return { contact: resolved.contact, sent: messages[messages.length - 1], messages };
}

function clearContactsCache() {
  cachedContacts = [];
  cachedAt = 0;
}

module.exports = {
  listContacts,
  searchContacts,
  resolveRecipient,
  sendTelegramMessage,
  splitTelegramMessage,
  clearContactsCache,
  normalize,
};
