const fs = require("node:fs");
const path = require("node:path");
const { execFile } = require("node:child_process");
const officeFiles = require("./office-files");

const SMART_FORMATS = new Set([".docx", ".xlsx", ".pptx"]);
const FORMAT_KINDS = { ".docx": "word", ".xlsx": "excel", ".pptx": "powerpoint" };
const FORMAT_EXTENSIONS = { word: ".docx", excel: ".xlsx", powerpoint: ".pptx" };
const FORMAL_DOCUMENT_TYPES = new Set(["letter", "ariza", "tushuntirish", "tushuntirish xati", "tilxat"]);
const OFFICE_QUESTIONS = {
  word_letter: "Kimga yozyapsiz (rahbarning F.I.Sh. va lavozimi)?",
  word: "Word hujjati uchun mavzu va asosiy matnni ayting.",
  excel: "Excel jadvali uchun mavzu, ustunlar va kirituvchi ma'lumotlarni ayting.",
  powerpoint: "PowerPoint uchun mavzu va asosiy slayd fikrlarini ayting.",
};

const OFFICE_SOURCE_LIMIT = 2_000_000;
const OFFICE_FILE_SOURCE_LIMIT = 20_000_000;
const MAX_TABLE_ROWS = 100_000;
const MAX_TABLE_COLUMNS = 200;
const MAX_TABLE_CELLS = 2_000_000;
const MAX_TEST_QUESTIONS = 1000;

function conversionTargetKind(text) {
  const matches = [...String(text || "").matchAll(/(?<![\p{L}\p{N}])(?:\.?(?:docx|xlsx|pptx)\b|(?:word|excel|powerpoint)(?:dan|dagi|ni|ga)?\b)/giu)];
  const match = matches.at(-1);
  if (!match) return "";
  const base = match[0].toLowerCase().replace(/^\./, "").match(/^[a-z]+/)[0].replace(/(?:dan|dagi|ni|ga)$/, "");
  return FORMAT_KINDS[`.${base}`] || base;
}

function cleanOfficeReferenceName(value) {
  let name = String(value || "")
    .replace(/[\u2018\u2019\u02bb\u02bc`'"]/g, "")
    .replace(/^[\s\u00ab\u201c\u201d]+|[\s\u00bb\u201c\u201d]+$/g, "")
    .trim();
  const marker = name.match(/\bnomli\b/i);
  if (marker) name = name.slice(0, marker.index);
  name = name
    .replace(/^.*?\bkeyin\b\s*/i, "")
    .replace(/^.*?\bundan\s+foydalanib\s+/i, "")
    .replace(/^.*?\b(?:ma['’]?lumotlar(?:ini|ni)?|matn(?:ini|ni)?)\s+/i, "")
    .replace(/^(?:uchun|dagi|manba)\s+/i, "")
    .replace(/\s+(?:fayl(?:ini|ni)?|hujjat(?:ini|ni)?)$/i, "")
    .replace(/[. ]+$/g, "")
    .trim();
  return name.length <= 120
    && !/^(?:matn(?:ini|ni)?|jadval(?:ini|ni)?|fayl(?:ini|ni)?|hujjat(?:ini|ni)?|ma['’]lumotlar(?:ini|ni)?)$/i.test(name)
    && /^[\p{L}\p{N}][\p{L}\p{N} _.-]*$/u.test(name) ? name : "";
}

function extractOfficeFileReferences(text) {
  const value = String(text || "");
  const formatPattern = /(?<![\p{L}\p{N}])(?:\.?(?:docx|xlsx|pptx)\b|(?:word|excel|powerpoint)(?:dan|dagi|ni|ga)?\b)/giu;
  const references = [];
  for (const match of value.matchAll(formatPattern)) {
    const index = match.index || 0;
    const beforeStart = Math.max(
      value.lastIndexOf(",", index - 1),
      value.lastIndexOf(";", index - 1),
      value.lastIndexOf("\n", index - 1),
    ) + 1;
    const nextBreak = value.slice(match.index + match[0].length).search(/[,;\n]|\bkeyin\b/i);
    const afterEnd = nextBreak < 0 ? value.length : match.index + match[0].length + nextBreak;
    const before = value.slice(beforeStart, index);
    const after = value.slice(match.index + match[0].length, afterEnd);
    const baseFormat = match[0].toLowerCase().replace(/^\./, "").match(/^[a-z]+/)[0].replace(/(?:dan|dagi|ni|ga)$/, "");
    const extension = FORMAT_KINDS[`.${baseFormat}`] ? `.${baseFormat}` : FORMAT_EXTENSIONS[baseFormat];
    const token = match[0].toLowerCase();
    const source = /(?:dan|dagi)\b/.test(token)
      || /\b(?:ol|oling|olib|foydalan\w*|manba|from)\b/i.test(`${before} ${after}`);
    const destination = /\b(?:yarat\w*|tuz\w*|tayyorla\w*|saqla\w*|yoz\w*)\b/i.test(`${before} ${after}`);
    const fromAfter = before.includes("nomli") ? "" : after.split(/\b(?:yarat\w*|tuz\w*|tayyorla\w*|saqla\w*|yoz\w*|uchun)\b/i)[0];
    const name = cleanOfficeReferenceName(before) || cleanOfficeReferenceName(fromAfter);
    if (!name) continue;
    references.push({
      name,
      kind: FORMAT_KINDS[extension],
      extension,
      role: source && !destination ? "source" : destination ? "destination" : "unknown",
      index,
    });
  }
  return references;
}

function isOfficeConversionRequest(text) {
  const value = String(text || "");
  const references = extractOfficeFileReferences(value);
  if (!conversionTargetKind(value)) return false;
  const conversion = (references.some((item) => item.role === "source") && references.some((item) => item.role === "destination"))
    || /\b(?:o['’]tkaz\w*|aylan\w*|konvert\w*|konversiya|import\w*|nusxalab)\b|\b(?:word|excel|powerpoint)(?:dan|dagi)?\b[\s\S]+\b(?:word|excel|powerpoint)(?:dan|dagi)?\b/i.test(value);
  const content = /\b(?:matn|jadval|ma['’]lumot|qator|ustun|fayl|hujjat|taqdimot)\b/i.test(value);
  return conversion && content;
}

function resolveOfficeWorkflow(text, operations) {
  const list = Array.isArray(operations) ? operations.map((operation) => ({ ...operation })) : [];
  const value = String(text || "");
  let references = extractOfficeFileReferences(value);
  let destinations = references.filter((item) => item.role === "destination");
  if (!destinations.length && references.length >= 2) {
    destinations = [references.find((item) => item.role !== "source") || references[0]];
  }
  if (!destinations.length) {
    const chainNames = [...value.matchAll(/([\p{L}\p{N}][\p{L}\p{N} _.'-]{0,80}?)\s+(?:nomli\s+)?fayl(?:ini|ni)?\s+yarat\w*/giu)]
      .map((match) => cleanOfficeReferenceName(match[1]))
      .filter(Boolean);
    const firstCreate = list.find((operation) => operation.type === "create_file");
    const firstKind = appsKindFromOperation(firstCreate);
    if (chainNames.length >= 2 && /\b(?:keyin|undan|foydalanib)\b/i.test(value) && firstKind) {
      destinations = chainNames.map((name) => ({ name, kind: firstKind, extension: FORMAT_EXTENSIONS[firstKind], role: "destination" }));
    }
  }
  if (!destinations.length) return list;

  const sources = references.filter((item) => item.role === "source");
  const dependent = destinations.length > 1 && /\b(?:keyin|undan|foydalanib|asosida)\b/i.test(value);
  let createIndex = 0;
  for (let index = 0; index < list.length; index += 1) {
    if (list[index].type !== "create_file") continue;
    const target = destinations[createIndex];
    if (!target) break;
    const source = sources[createIndex] || (dependent && createIndex > 0 ? destinations[createIndex - 1] : null);
    list[index] = {
      ...list[index],
      query: target.name,
      app: target.kind,
      extension: target.extension,
      ...(source ? { source_file: source.name } : {}),
      data: { ...(list[index].data || {}), title: list[index].data?.title || target.name },
    };
    createIndex += 1;
  }

  while (createIndex < destinations.length) {
    const target = destinations[createIndex];
    const previous = list.filter((operation) => operation.type === "create_file").at(-1);
    const source = sources[createIndex] || (dependent && createIndex > 0 ? destinations[createIndex - 1] : null);
    list.push({
      type: "create_file",
      app: target.kind,
      extension: target.extension,
      query: target.name,
      directory: previous?.directory || "Desktop",
      open: previous?.open !== false,
      ...(source ? { source_file: source.name } : {}),
      data: { title: target.name },
    });
    createIndex += 1;
  }
  return list;
}

function appsKindFromOperation(operation) {
  const extension = String(operation?.extension || operation?.format || "").toLowerCase();
  if (FORMAT_KINDS[extension]) return FORMAT_KINDS[extension];
  const nameExtension = path.extname(String(operation?.query || operation?.name || "")).toLowerCase();
  if (FORMAT_KINDS[nameExtension]) return FORMAT_KINDS[nameExtension];
  const app = String(operation?.app || "").toLowerCase();
  return FORMAT_EXTENSIONS[app] ? app : "";
}

function isOfficeConversionTo(text, kind) {
  return isOfficeConversionRequest(text) && conversionTargetKind(text) === kind;
}

function extractOfficeSourceText(text, sourceLimit = OFFICE_SOURCE_LIMIT) {
  const original = String(text || "").replace(/\0/g, "").trim();
  if (original.length > sourceLimit) {
    throw new Error(sourceLimit === OFFICE_SOURCE_LIMIT
      ? "Chatga joylangan Office ma'lumoti 2 MB dan oshib ketdi."
      : "Office manba fayli juda katta.");
  }
  const source = original;
  if (!source) return "";
  const lines = source.split(/\r?\n/);
  const firstLineIsCommand = lines.length > 1 && isOfficeConversionRequest(lines[0]);
  const markdownIndex = lines.findIndex((line, index) => (!firstLineIsCommand || index > 0) && /^\s*\|.*\|\s*$/.test(line));
  if (markdownIndex >= 0) return lines.slice(markdownIndex).join("\n");

  const jsonIndex = lines.findIndex((line, index) => (!firstLineIsCommand || index > 0) && /^\s*[\[{]/.test(line));
  if (jsonIndex >= 0) {
    try {
      JSON.parse(lines.slice(jsonIndex).join("\n"));
      return lines.slice(jsonIndex).join("\n");
    } catch {}
  }

  const candidates = ["\t", ";", ","];
  let best = { index: -1, delimiter: "", columns: 0 };
  for (const delimiter of candidates) {
    for (let index = firstLineIsCommand ? 1 : 0; index < lines.length; index += 1) {
      const columns = splitDelimitedLine(lines[index], delimiter).length;
      if (columns > best.columns) best = { index, delimiter, columns };
    }
  }
  if (best.index >= 0 && best.columns >= 2) return lines.slice(best.index).join("\n");

  const whitespaceIndex = lines.findIndex((line, index) => (!firstLineIsCommand || index > 0) && /\S {2,}\S/.test(line));
  if (whitespaceIndex >= 0) return lines.slice(whitespaceIndex).join("\n");
  return firstLineIsCommand ? lines.slice(1).join("\n").trim() : source;
}

function splitDelimitedLine(line, delimiter) {
  const cells = [];
  let cell = "";
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (char === '"') {
      if (quoted && line[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
    } else if (char === delimiter && !quoted) {
      cells.push(cell.trim());
      cell = "";
    } else {
      cell += char;
    }
  }
  cells.push(cell.trim());
  return cells;
}

function parseDelimitedRows(source, delimiter) {
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  const text = source.replace(/^\uFEFF/, "");
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === '"') {
      if (quoted && text[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
    } else if ((char === delimiter || char === "\n") && !quoted) {
      row.push(cell.trim());
      cell = "";
      if (char === "\n") {
        if (row.some((value) => value !== "")) rows.push(row);
        row = [];
      }
    } else if (char !== "\r") {
      cell += char;
    }
  }
  row.push(cell.trim());
  if (row.some((value) => value !== "")) rows.push(row);
  return rows;
}

function sourceCell(value) {
  if (value === null || value === undefined) return "";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value).trim().slice(0, 4000);
}

function normalizeParsedRows(rows, headers) {
  const rowWidth = rows.reduce((maximum, row) => Math.max(maximum, row.length), 0);
  if (headers.length > MAX_TABLE_COLUMNS || rows.length > MAX_TABLE_ROWS || rowWidth > MAX_TABLE_COLUMNS) {
    throw new Error("Jadval chegaradan katta: eng ko'pi 100 000 qator va 200 ustun bo'lishi mumkin.");
  }
  const width = Math.min(Math.max(headers.length, rowWidth, 1), MAX_TABLE_COLUMNS);
  const normalizedHeaders = Array.from({ length: width }, (_, index) => sourceCell(headers[index]) || `Ustun ${index + 1}`);
  const normalizedRows = rows.slice(0, MAX_TABLE_ROWS).map((row) => Array.from({ length: width }, (_, index) => sourceCell(row[index])));
  if (normalizedRows.length * width > MAX_TABLE_CELLS) {
    throw new Error("Jadval juda katta: bitta faylda 2 000 000 katakdan ortiq bo'lmasligi kerak.");
  }
  return { headers: normalizedHeaders, rows: normalizedRows };
}

function parseOfficeSource(source, sourceLimit = OFFICE_SOURCE_LIMIT) {
  const original = String(source || "").replace(/\0/g, "").trim();
  if (original.length > sourceLimit) {
    throw new Error(sourceLimit === OFFICE_SOURCE_LIMIT
      ? "Chatga joylangan Office ma'lumoti 2 MB dan oshib ketdi."
      : "Office manba fayli juda katta.");
  }
  const text = original;
  if (!text) throw new Error("Chatga o'tkaziladigan matn yoki jadval ma'lumotlarini joylang.");
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);

  try {
    const json = JSON.parse(text);
    if (json && !Array.isArray(json) && Array.isArray(json.headers) && Array.isArray(json.rows)) {
      const rows = json.rows.map((row) => Array.isArray(row) ? row : [row]);
      return { ...normalizeParsedRows(rows, json.headers), lines, format: "json" };
    }
    if (Array.isArray(json) && json.length) {
      if (json.every((item) => item && typeof item === "object" && !Array.isArray(item))) {
        const headers = [...new Set(json.flatMap((item) => Object.keys(item)))];
        const rows = json.map((item) => headers.map((header) => item[header]));
        return { ...normalizeParsedRows(rows, headers), lines, format: "json" };
      }
      if (json.every(Array.isArray)) {
        return { ...normalizeParsedRows(json.slice(1), json[0]), lines, format: "json" };
      }
    }
  } catch {}

  const nonEmpty = text.split(/\r?\n/).filter((line) => line.trim());
  if (nonEmpty.length && nonEmpty.every((line) => /^\s*\|.*\|\s*$/.test(line))) {
    const rows = nonEmpty.map((line) => splitDelimitedLine(line.trim().replace(/^\||\|$/g, ""), "|"))
      .filter((row) => !row.every((cell) => /^:?-{3,}:?$/.test(cell.replace(/\s/g, ""))));
    if (rows.length) return { ...normalizeParsedRows(rows.slice(1), rows[0]), lines, format: "markdown" };
  }

  const delimiters = ["\t", ";", ","];
  let best = null;
  for (const delimiter of delimiters) {
    const rows = parseDelimitedRows(text, delimiter);
    const width = rows.reduce((maximum, row) => Math.max(maximum, row.length), 0);
    const matching = rows.filter((row) => row.length === width).length;
    if (width >= 2 && matching / rows.length >= 0.8 && (!best || width > best.width)) {
      best = { rows, width, delimiter };
    }
  }
  if (best) return { ...normalizeParsedRows(best.rows.slice(1), best.rows[0]), lines, format: "tsv/csv" };

  const whitespaceRows = nonEmpty.filter((line) => /\S {2,}\S/.test(line)).map((line) => line.trim().split(/ {2,}/));
  if (whitespaceRows.length >= 2) return { ...normalizeParsedRows(whitespaceRows.slice(1), whitespaceRows[0]), lines, format: "text-table" };
  return { headers: ["Matn"], rows: lines.map((line) => [line.slice(0, 4000)]), lines, format: "text" };
}

function numericValue(value) {
  const text = String(value ?? "").replace(/[\s\u00a0]/g, "").replace(",", ".");
  return /^-?\d+(?:\.\d+)?$/.test(text) ? Number(text) : null;
}

function formatMetric(value) {
  return Number(value).toLocaleString("en-US", { maximumFractionDigits: 2 });
}

function presentationFromTable(title, parsed) {
  const { headers, rows } = parsed;
  const previewRows = rows.slice(0, 8).map((row) => row.slice(0, 6));
  const previewHeaders = headers.slice(0, 6);
  const numeric = headers.slice(0, 8).map((header, column) => ({
    header,
    column,
    values: rows.map((row) => numericValue(row[column])).filter((value) => value !== null),
  })).filter((item) => item.values.length);
  const metrics = numeric.slice(0, 5).flatMap(({ header, values }) => [
    `${header} jami: ${formatMetric(values.reduce((sum, value) => sum + value, 0))}`,
    `${header} o'rtacha: ${formatMetric(values.reduce((sum, value) => sum + value, 0) / values.length)}`,
  ]).slice(0, 8);
  const analysis = [`Jadvalda ${rows.length} qator va ${headers.length} ustun tahlil qilindi.`];
  if (numeric[0]?.values.length >= 2) {
    const values = numeric[0].values;
    const change = values.at(-1) - values[0];
    analysis.push(`${numeric[0].header} boshlang'ich va oxirgi qiymatlar orasidagi farq: ${formatMetric(change)}.`);
  }
  if (numeric[0] && rows.length) {
    let bestIndex = 0;
    let bestValue = -Infinity;
    rows.forEach((row, index) => {
      const value = numericValue(row[numeric[0].column]);
      if (value !== null && value > bestValue) {
        bestValue = value;
        bestIndex = index;
      }
    });
    analysis.push(`Eng yuqori ${numeric[0].header}: ${rows[bestIndex][0] || bestIndex + 1} — ${formatMetric(bestValue)}.`);
  }
  return [
    { section: "Kirish", title, bullets: [`Manba jadval: ${rows.length} qator, ${headers.length} ustun.`, "Ma'lumotlar asosiy ko'rsatkichlar va tahlil slaydlariga jamlandi."] },
    { section: "Asosiy qism", title: "Asosiy ko'rsatkichlar", bullets: metrics.length ? metrics : ["Jadvalda sonli ko'rsatkichlar aniqlanmadi; matnli ma'lumotlar saqlandi."] },
    { section: "Asosiy qism", title: "Jadval kesimi", bullets: [], table: { headers: previewHeaders, rows: previewRows } },
    { section: "Faktlar", title: "Tahlil", bullets: analysis },
    { section: "Xulosa", title: "Xulosa", bullets: ["Ko'rsatkichlar manba jadvaldagi barcha mavjud qatorlar asosida hisoblandi.", "Batafsil ma'lumotlar Excel faylida saqlanadi."] },
  ];
}

function presentationFromText(title, parsed) {
  const lines = parsed.lines.slice(0, 200).map((line) => line.slice(0, 1200));
  const group = (start, count) => lines.slice(start, start + count);
  return [
    { section: "Kirish", title, bullets: group(0, 4).length ? group(0, 4) : [title] },
    { section: "Asosiy qism", title: "Asosiy fikrlar", bullets: group(4, 8).length ? group(4, 8) : group(0, 8) },
    { section: "Faktlar", title: "Muhim ma'lumotlar", bullets: group(12, 8).length ? group(12, 8) : group(0, 8) },
    { section: "Xulosa", title: "Xulosa", bullets: group(20, 6).length ? group(20, 6) : ["Manba matndagi asosiy g'oyalar shu taqdimotda mantiqiy bo'limlarga ajratildi."] },
  ];
}

function applyParsedOfficeData(operation, parsed) {
  if (!operation || operation.type !== "create_file" || !parsed) return operation;
  let format;
  try {
    format = officeFiles.resolveOfficeFormat(operation.app || "", operation.extension || operation.format || "", operation.query || operation.name || "").extension;
  } catch {
    return operation;
  }
  const kind = FORMAT_KINDS[format];
  if (!kind) return operation;
  const data = { ...(operation.data && typeof operation.data === "object" ? operation.data : {}) };
  delete data.source_text;
  const fallbackTitle = String(operation.query || operation.name || "").replace(/\.[a-z0-9]+$/i, "").trim();
  const title = data.title || data.topic || data.subject || fallbackTitle || (kind === "excel" ? "Excel ma'lumotlari" : kind === "powerpoint" ? "Taqdimot" : "Word hujjati");
  if (kind === "excel") {
    data.title = title;
    data.headers = parsed.headers;
    data.rows = parsed.rows;
  } else if (kind === "word") {
    data.title = title;
    data.document_type = "report";
    delete data.body;
    delete data.content;
    if (parsed.format !== "text") {
      data.table = { headers: parsed.headers, rows: parsed.rows };
      delete data.paragraphs;
    } else {
      data.paragraphs = parsed.lines;
      delete data.table;
    }
  } else {
    data.topic = title;
    data.slides = parsed.format === "text" ? presentationFromText(title, parsed) : presentationFromTable(title, parsed);
  }
  return { ...operation, data };
}

function prepareOfficeOperation(operation, sourceText, options = {}) {
  if (!operation || operation.type !== "create_file") return operation;
  const source = sourceText || operation.data?.source_text;
  if (!source) return operation;
  const sourceLimit = Number(options.sourceLimit) > 0 ? Number(options.sourceLimit) : OFFICE_SOURCE_LIMIT;
  const parsed = parseOfficeSource(extractOfficeSourceText(source, sourceLimit), sourceLimit);
  return applyParsedOfficeData(operation, parsed);
}

function prepareOfficeOperationFromParsed(operation, parsed) {
  return applyParsedOfficeData(operation, parsed);
}

function normalizeOfficeGeneration(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const targetCount = Number(value.target_count ?? value.targetCount);
  if (!Number.isInteger(targetCount) || targetCount < 1 || targetCount > MAX_TEST_QUESTIONS) return null;
  const batchStart = Math.max(1, Math.floor(Number(value.batch_start ?? value.batchStart) || 1));
  const questions = Array.isArray(value.questions) ? value.questions.slice(0, 25).flatMap((item, index) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return [];
    const question = String(item.question || "").trim().slice(0, 4000);
    const answer = String(item.answer || "").trim().slice(0, 4000);
    if (!question || !answer) return [];
    const options = Array.isArray(item.options)
      ? item.options.map((option) => String(option || "").trim().slice(0, 1000)).filter(Boolean).slice(0, 10)
      : [];
    return [{ number: batchStart + index, question, options, answer }];
  }) : [];
  return {
    topic: String(value.topic || "").trim().slice(0, 500),
    target_count: targetCount,
    batch_start: batchStart,
    done: value.done === true,
    questions,
  };
}

function hasText(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function hasItems(value) {
  return Array.isArray(value) && value.some((item) => hasText(item));
}

function inferDocumentType(data) {
  const explicit = String(data?.document_type || data?.type || "").trim().toLowerCase().replace(/\s+/g, " ");
  if (explicit) return explicit;
  return hasText(data?.recipient) ? "letter" : "general";
}

function inferFormalWordType(text) {
  const value = String(text || "").toLocaleLowerCase("uz");
  if (/\bariza\w*\b/.test(value)) return "ariza";
  if (/\btilxat\w*\b/.test(value)) return "tilxat";
  if (/\btushuntirish(?:\s+xat\w*)?\b/.test(value)) return "tushuntirish xati";
  if (/\b(?:xat|maktub)\w*\b/.test(value)) return "letter";
  return "";
}

const FORMAL_WORD_QUESTIONS = {
  letter: [
    { field: "recipient", text: "Kimga yozyapsiz (rahbarning F.I.Sh. va lavozimi)?" },
    { field: "sender", text: "Kimdan yozilyapti (sizning F.I.Sh. va guruhingiz/lavozimingiz)?" },
    { field: "reason", text: "Xat maqsadi va sababi nima?" },
  ],
  ariza: [
    { field: "recipient", text: "Arizani kimga yubormoqchisiz (tashkilot, rahbar lavozimi va F.I.Sh.)?" },
    { field: "sender", text: "Ariza beruvchining F.I.Sh., lavozimi yoki guruhi nima?" },
    { field: "sender_address", text: "Ariza beruvchining doimiy yashash manzili nima (viloyat, tuman, MFY, ko'cha va uy)?" },
    { field: "reason", text: "Arizaning aniq sababi va so'ralayotgan maqsad nima?" },
  ],
  tilxat: [
    { field: "recipient", text: "Tilxat kimga yoki qaysi tashkilotga beriladi (F.I.Sh., lavozim yoki tashkilot nomi)?" },
    { field: "sender", text: "Tilxat beruvchining F.I.Sh. nima?" },
    { field: "sender_details", text: "Tilxat beruvchining yashash manzili, ish joyi va lavozimi nima?" },
    { field: "reason", text: "Tilxat qanday majburiyat yoki holat haqida (masalan, qarz, shartnoma yoki buyumni qaytarish)?" },
    { field: "amount_or_item", text: "Qancha summa yoki qaysi buyum/mol-mulkkalat olinyapti (miqdorini ham ko'rsating)?" },
    { field: "deadline", text: "Majburiyat qaysi sana yoki muddatgacha bajarilishi kerak?" },
  ],
  tushuntirish: [
    { field: "recipient", text: "Tushuntirish xatini kimga yubormoqchisiz (tashkilot, lavozim va F.I.Sh.)?" },
    { field: "sender", text: "Tushuntirish beruvchining F.I.Sh. va lavozimi yoki guruhi nima?" },
    { field: "sender_address", text: "Tushuntirish beruvchining yashash manzili nima?" },
    { field: "reason", text: "Tushuntirish xatining asosiy sababi nima?" },
    { field: "explanation", text: "Voqea yoki sabab haqida batafsil va aniq tushuntirish bering." },
  ],
  "tushuntirish xati": [
    { field: "recipient", text: "Tushuntirish xatini kimga yubormoqchisiz (tashkilot, lavozim va F.I.Sh.)?" },
    { field: "sender", text: "Tushuntirish beruvchining F.I.Sh. va lavozimi yoki guruhi nima?" },
    { field: "sender_address", text: "Tushuntirish beruvchining yashash manzili nima?" },
    { field: "reason", text: "Tushuntirish xatining asosiy sababi nima?" },
    { field: "explanation", text: "Voqea yoki sabab haqida batafsil va aniq tushuntirish bering." },
  ],
};

function formalWordQuestionItem(data, force = false) {
  const source = data && typeof data === "object" ? data : {};
  const questions = FORMAL_WORD_QUESTIONS[inferDocumentType(source)];
  if (!questions) return null;
  return force
    ? questions[0]
    : questions.find((item) => !hasText(source[item.field])) || null;
}

function formalWordQuestion(data, force = false) {
  return formalWordQuestionItem(data, force)?.text || "";
}

function prepareFormalWordQuestionnaire(draft) {
  const source = draft && typeof draft === "object" ? draft : {};
  const data = { ...(source.data && typeof source.data === "object" ? source.data : {}) };
  if (!formalWordQuestion(data, true)) return source;
  for (const key of [
    "sender", "sender_address", "sender_details", "organization", "recipient", "reason", "subject",
    "body", "content", "paragraphs", "key_points", "signature", "amount_or_item", "deadline", "explanation", "date",
  ]) {
    delete data[key];
  }
  return { ...source, data };
}

function isWordTableData(data) {
  const table = data?.table;
  const headers = Array.isArray(table?.headers) ? table.headers : data?.headers;
  const rows = Array.isArray(table?.rows) ? table.rows : data?.rows;
  return hasItems(headers) && Array.isArray(rows) && rows.length > 0;
}

function missingOfficeQuestion(kind, data, missing) {
  if (kind === "word") {
    const question = formalWordQuestion(data);
    if (question) return question;
  }
  const questionKey = kind === "word" && FORMAL_DOCUMENT_TYPES.has(inferDocumentType(data)) ? "word_letter" : kind;
  return missing.length ? OFFICE_QUESTIONS[questionKey] || "Office hujjati uchun qo'shimcha ma'lumot kerak." : null;
}

function missingOfficeData(kind, data) {
  const source = data && typeof data === "object" ? data : {};
  const missing = [];
  if (kind === "word") {
    if (FORMAL_DOCUMENT_TYPES.has(inferDocumentType(source))) {
      const questions = FORMAL_WORD_QUESTIONS[inferDocumentType(source)];
      missing.push(...questions.filter((item) => !hasText(source[item.field])).map((item) => item.field));
    } else {
      if (!hasText(source.title || source.topic || source.subject)) missing.push("mavzu");
      if (inferDocumentType(source) === "test") {
        if (!Array.isArray(source.questions) || !source.questions.some((item) => item && typeof item === "object" && hasText(item.question) && hasText(item.answer))) {
          missing.push("savol-javoblar");
        }
      } else if (!hasText(source.body || source.content) && !hasItems(source.paragraphs || source.key_points) && !isWordTableData(source)) {
        missing.push("matn");
      }
    }
  } else if (kind === "excel") {
    if (!hasText(source.title || source.topic)) missing.push("mavzu");
    if (!hasItems(source.headers)) missing.push("ustunlar");
    if (!Array.isArray(source.rows) || !source.rows.length) missing.push("ma'lumotlar");
  } else if (kind === "powerpoint") {
    if (!hasText(source.topic || source.title || source.subject)) missing.push("mavzu");
    if (!Array.isArray(source.slides) || !source.slides.length) {
      if (!hasItems(source.key_points || source.points)) missing.push("slayd fikrlari");
    }
  }
  return missing;
}

function validateOfficeRequest(input) {
  const operation = prepareOfficeOperation(input);
  if (!operation || operation.type !== "create_file") return null;
  let format;
  try {
    format = officeFiles.resolveOfficeFormat(operation.app || "", operation.extension || operation.format || "", operation.query || operation.name || "").extension;
  } catch {
    return {
      kind: null,
      complete: false,
      missing: ["format"],
      question: "Qaysi ofis dasturi yoki fayl formati kerak?",
    };
  }
  const kind = FORMAT_KINDS[format];
  if (!kind) return null;
  const data = operation.data && typeof operation.data === "object" ? operation.data : {};
  const missing = missingOfficeData(kind, data);
  return {
    kind,
    format,
    complete: missing.length === 0,
    missing,
    question: missingOfficeQuestion(kind, data, missing),
  };
}

function scriptPath() {
  const candidates = [
    path.join(__dirname, "smart-office", "generate_office.py"),
    process.resourcesPath ? path.join(process.resourcesPath, "smart-office", "generate_office.py") : "",
  ].filter(Boolean);
  const found = candidates.find((candidate) => fs.existsSync(candidate));
  if (!found) throw new Error("Office generator skripti topilmadi.");
  return found;
}

function pythonCommand() {
  const configured = String(process.env.KVANT_PYTHON || "").trim();
  if (configured && fs.existsSync(configured)) return { command: configured, prefixArgs: [] };
  const candidates = [
    path.join(__dirname, "smart-office", "runtime", "python", "python.exe"),
    process.resourcesPath ? path.join(process.resourcesPath, "smart-office", "runtime", "python", "python.exe") : "",
  ].filter(Boolean);
  const bundled = candidates.find((candidate) => fs.existsSync(candidate));
  if (bundled) return { command: bundled, prefixArgs: [] };
  return { command: "py", prefixArgs: ["-3"] };
}

function runGenerator(python, script, payload) {
  return new Promise((resolve, reject) => {
    const child = execFile(python.command, [...python.prefixArgs, script], {
      windowsHide: true,
      timeout: 300_000,
      maxBuffer: 1024 * 1024,
      env: { ...process.env, PYTHONUTF8: "1", PYTHONIOENCODING: "utf-8" },
    }, (error, stdout, stderr) => {
      if (error) {
        const detail = String(stderr || "")
          .split(/\r?\n/)
          .find((line) => line.includes("KVANT_OFFICE_ERROR:"));
        const message = detail
          ? detail.split("KVANT_OFFICE_ERROR:").pop().trim()
          : /No module named|ModuleNotFoundError/.test(String(stderr))
            ? "Office generator kutubxonalari mavjud emas."
            : "Office faylini Python yordamida yaratib bo'lmadi.";
        reject(new Error(message));
        return;
      }
      try {
        const result = JSON.parse(String(stdout).trim());
        if (!result.ok) throw new Error("Office generator xato qaytardi.");
        resolve();
      } catch {
        reject(new Error("Office generatoridan yaroqli javob olinmadi."));
      }
    });
    child.stdin.on("error", () => {});
    child.stdin.end(JSON.stringify(payload));
  });
}

async function createSmartOfficeFile(input) {
  const operation = prepareOfficeOperation(input);
  const validation = validateOfficeRequest(operation);
  if (!validation || !SMART_FORMATS.has(validation.format)) {
    throw new Error("Aqlli Office yaratish faqat .docx, .xlsx va .pptx uchun qo'llanadi.");
  }
  if (!validation.complete) throw new Error(validation.question);

  const directory = path.resolve(operation.directory);
  if (!fs.existsSync(directory) || !fs.statSync(directory).isDirectory()) {
    throw new Error("Fayl saqlanadigan mavjud papkani ko'rsating.");
  }
  const fileName = officeFiles.cleanOfficeFileName(operation.query || operation.name, validation.format);
  const target = path.join(directory, fileName);
  let reserved = false;
  try {
    const handle = await fs.promises.open(target, "wx");
    reserved = true;
    await handle.close();
  } catch (error) {
    if (error.code === "EEXIST") throw new Error(`Bu nomdagi fayl allaqachon mavjud: ${target}`);
    throw error;
  }

  try {
    await runGenerator(pythonCommand(), scriptPath(), {
      kind: validation.kind,
      target,
      data: operation.data,
      generatedAt: new Date().toISOString(),
    });
    const stat = await fs.promises.stat(target);
    if (!stat.isFile() || stat.size === 0) throw new Error("Office fayli yaratildi, ammo bo'sh yoki yaroqsiz.");
    return target;
  } catch (error) {
    if (reserved) await fs.promises.rm(target, { force: true }).catch(() => {});
    throw error;
  }
}

function mergeOfficeDraft(current, next) {
  const base = current && typeof current === "object" ? current : {};
  const update = next && typeof next === "object" ? next : {};
  const merged = {};
  for (const key of ["app", "query", "directory", "extension"]) {
    const value = update[key] || base[key];
    if (value) merged[key] = value;
  }
  const data = { ...(base.data && typeof base.data === "object" ? base.data : {}), ...(update.data && typeof update.data === "object" ? update.data : {}) };
  if (Object.keys(data).length) merged.data = data;
  return merged;
}

module.exports = {
  SMART_FORMATS,
  FORMAT_KINDS,
  OFFICE_QUESTIONS,
  OFFICE_SOURCE_LIMIT,
  OFFICE_FILE_SOURCE_LIMIT,
  MAX_TABLE_ROWS,
  MAX_TABLE_COLUMNS,
  MAX_TABLE_CELLS,
  FORMAL_WORD_QUESTIONS,
  inferDocumentType,
  inferFormalWordType,
  formalWordQuestionItem,
  formalWordQuestion,
  prepareFormalWordQuestionnaire,
  extractOfficeSourceText,
  parseOfficeSource,
  prepareOfficeOperation,
  prepareOfficeOperationFromParsed,
  normalizeOfficeGeneration,
  isOfficeConversionRequest,
  isOfficeConversionTo,
  conversionTargetKind,
  extractOfficeFileReferences,
  resolveOfficeWorkflow,
  missingOfficeData,
  mergeOfficeDraft,
  validateOfficeRequest,
  createSmartOfficeFile,
  pythonCommand,
};
