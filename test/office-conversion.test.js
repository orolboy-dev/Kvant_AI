const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const officeAgent = require("../office-agent");
const computer = require("../computer");
const { createKvantRuntime } = require("../runtime");

process.env.TELEGRAM_API_ID = "123456";
process.env.TELEGRAM_API_HASH = "0123456789abcdef0123456789abcdef";

const PYTHON = path.join(__dirname, "..", "smart-office", "runtime", "python", "python.exe");

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "kvant-office-conversion-test-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

function runPython(script, target) {
  return JSON.parse(execFileSync(PYTHON, ["-c", script, target], {
    encoding: "utf8",
    windowsHide: true,
    timeout: 60_000,
    env: { ...process.env, PYTHONUTF8: "1", PYTHONIOENCODING: "utf-8" },
  }).trim());
}

function inspectWord(target) {
  return runPython(`
import json, sys
from docx import Document
from docx.enum.section import WD_ORIENT
doc = Document(sys.argv[1])
section = doc.sections[0]
tables = []
for table in doc.tables:
  repeat = bool(table.rows[0]._tr.xpath('./w:trPr/w:tblHeader'))
  tables.append({"rows": len(table.rows), "columns": len(table.columns), "repeat": repeat, "first": [cell.text for cell in table.rows[0].cells]})
print(json.dumps({
  "title": doc.core_properties.title,
  "author": doc.core_properties.author,
  "orientation": int(section.orientation),
  "landscape": section.orientation == WD_ORIENT.LANDSCAPE,
  "paragraphs": [p.text for p in doc.paragraphs],
  "tables": tables,
}, ensure_ascii=False))`, target);
}

function inspectExcel(target) {
  return runPython(`
import json, sys
from openpyxl import load_workbook
book = load_workbook(sys.argv[1], read_only=False, data_only=False)
sheet = book.active
print(json.dumps({
  "title": sheet["A1"].value,
  "creator": book.properties.creator,
  "rows": sheet.max_row,
  "columns": sheet.max_column,
  "headers": [sheet.cell(4, column).value for column in range(1, sheet.max_column + 1)],
  "last": [sheet.cell(654, column).value for column in range(1, min(sheet.max_column, 3) + 1)],
  "freeze": sheet.freeze_panes,
  "filter": sheet.auto_filter.ref,
  "widths": [sheet.column_dimensions[__import__('openpyxl').utils.get_column_letter(column)].width for column in range(1, sheet.max_column + 1)],
}, ensure_ascii=False))`, target);
}

function inspectPowerpoint(target) {
  return runPython(`
import json, sys
from pptx import Presentation
presentation = Presentation(sys.argv[1])
slides = []
for slide in presentation.slides:
  text = []
  tables = 0
  for shape in slide.shapes:
    if getattr(shape, "has_text_frame", False):
      text.append(shape.text)
    if getattr(shape, "has_table", False):
      tables += 1
      text.extend(cell.text for row in shape.table.rows for cell in row.cells)
  slides.append({"text": "\\n".join(text), "tables": tables})
print(json.dumps({"title": presentation.core_properties.title, "author": presentation.core_properties.author, "slides": slides}, ensure_ascii=False))`, target);
}

const sourceRows = [
  ["Mahsulot", "Soni", "Narx", "Shahar", "Izoh"],
  ["Olma", "2", "12000", "Toshkent", "yangi"],
  ["Banan", "3", "15000", "Samarqand", "yetkazilgan"],
];
const sourceTsv = sourceRows.map((row) => row.join("\t")).join("\n");

function largeTable() {
  const headers = Array.from({ length: 12 }, (_, index) => `Ustun ${index + 1}`);
  const rows = Array.from({ length: 650 }, (_, rowIndex) => headers.map((_, columnIndex) => columnIndex === 0 ? `Qator ${rowIndex + 1}` : columnIndex === 1 ? rowIndex + 1 : `Qiymat ${rowIndex + 1}-${columnIndex + 1}`));
  return { headers, rows };
}

test("Clipboard TSV, CSV, Markdown, JSON va oddiy matn to'g'ri tahlil qilinadi", () => {
  assert.deepEqual(officeAgent.parseOfficeSource(sourceTsv).rows, sourceRows.slice(1));
  const csv = 'Ism,Miqdor,Izoh\n"Olma, qizil",2,"yangi va mazali"\nBanan,3,"yetkazilgan"';
  assert.deepEqual(officeAgent.parseOfficeSource(csv).rows, [["Olma, qizil", "2", "yangi va mazali"], ["Banan", "3", "yetkazilgan"]]);
  const markdown = "| Ism | Soni |\n| --- | --- |\n| Olma | 2 |\n| Banan | 3 |";
  assert.deepEqual(officeAgent.parseOfficeSource(markdown).headers, ["Ism", "Soni"]);
  assert.equal(officeAgent.parseOfficeSource(markdown).rows.length, 2);
  const json = '[{"Ism":"Olma","Soni":2},{"Ism":"Banan","Soni":3}]';
  assert.deepEqual(officeAgent.parseOfficeSource(json).rows, [["Olma", "2"], ["Banan", "3"]]);
  const text = "Birinchi band.\nIkkinchi band.\nUchinchi band.";
  assert.deepEqual(officeAgent.parseOfficeSource(text).rows, [["Birinchi band."], ["Ikkinchi band."], ["Uchinchi band."]]);
  assert.equal(officeAgent.extractOfficeSourceText(`Word matnini Excel'ga o'tkaz\n${sourceTsv}`), sourceTsv);
});

test("Word matni Excel'ga va Excel jadvali Word'ga to'liq ma'lumot bilan o'tkaziladi", async (t) => {
  const root = fixture(t);
  const text = "Word matnini Excel'ga o'tkaz\nMahsulot\tSoni\nOlma\t2\nBanan\t3";
  const excelPath = await officeAgent.createSmartOfficeFile({
    type: "create_file",
    app: "excel",
    query: "Matndan jadval",
    directory: root,
    data: { source_text: text },
  });
  const excel = inspectExcel(excelPath);
  assert.equal(excel.title, "Matndan jadval");
  assert.deepEqual(excel.headers, ["Mahsulot", "Soni"]);
  assert.equal(excel.rows, 9);
  assert.equal(excel.creator, null);

  const wordPath = await officeAgent.createSmartOfficeFile({
    type: "create_file",
    app: "word",
    query: "Jadvaldan hujjat",
    directory: root,
    data: { source_text: `Excel jadvalini Word'ga o'tkaz\n${sourceTsv}` },
  });
  const word = inspectWord(wordPath);
  assert.equal(word.title, "Jadvaldan hujjat");
  assert.equal(word.author, "");
  assert.equal(word.tables.length, 1);
  assert.deepEqual(word.tables[0].first, sourceRows[0]);
  assert.equal(word.tables[0].rows, 3);
  assert.equal(word.tables[0].columns, 5);
  assert.equal(word.tables[0].repeat, true);
});

test("Excel va Word ma'lumotlari mantiqiy PowerPoint slaydlariga aylantiriladi", async (t) => {
  const root = fixture(t);
  const fromExcel = await officeAgent.createSmartOfficeFile({
    type: "create_file",
    app: "powerpoint",
    query: "Mahsulotlar taqdimoti",
    directory: root,
    data: { source_text: `Excel jadvalini PowerPoint'ga o'tkaz\n${sourceTsv}` },
  });
  const presentation = inspectPowerpoint(fromExcel);
  const allText = presentation.slides.map((slide) => slide.text).join("\n");
  assert.equal(presentation.author, "");
  assert.match(allText, /Soni jami: 5/);
  assert.match(allText, /Soni o'rtacha: 2\.5/);
  assert.match(allText, /KIRISH/);
  assert.match(allText, /ASOSIY QISM/);
  assert.match(allText, /FAKTLAR/);
  assert.match(allText, /XULOSA/);
  assert.ok(presentation.slides.some((slide) => slide.tables === 1));

  const fromWord = await officeAgent.createSmartOfficeFile({
    type: "create_file",
    app: "powerpoint",
    query: "Matn taqdimoti",
    directory: root,
    data: { source_text: "Word matnini PowerPoint'ga o'tkaz\nSun'iy intellekt ma'lumotlarni tahlil qiladi.\nMashina o'rganishi asosiy texnologiyadir.\nNatijalar tekshirilishi kerak." },
  });
  const textPresentation = inspectPowerpoint(fromWord);
  const text = textPresentation.slides.map((slide) => slide.text).join("\n");
  assert.match(text, /Sun'iy intellekt ma'lumotlarni tahlil qiladi/);
  assert.match(text, /Mashina o'rganishi/);
  assert.match(text, /XULOSA/);
});

test("650 qator va 12 ustunli Excel jadvali qisqartirilmay yaratiladi", async (t) => {
  const root = fixture(t);
  const table = largeTable();
  const target = await officeAgent.createSmartOfficeFile({
    type: "create_file",
    app: "excel",
    query: "Katta jadval",
    directory: root,
    data: { title: "Katta jadval", ...table },
  });
  const result = inspectExcel(target);
  assert.equal(result.rows, 657);
  assert.equal(result.columns, 12);
  assert.deepEqual(result.headers, table.headers);
  assert.deepEqual(result.last, ["Qator 650", 650, "Qiymat 650-3"]);
  assert.equal(result.freeze, "B5");
  assert.equal(result.filter, "A4:L654");
  assert.ok(result.widths.every((width) => width >= 12 && width <= 42));
});

test("650 qator va 12 ustunli Word jadvali landscape va takrorlanuvchi sarlavhada yaratiladi", async (t) => {
  const root = fixture(t);
  const table = largeTable();
  const target = await officeAgent.createSmartOfficeFile({
    type: "create_file",
    app: "word",
    query: "Katta Word jadvali",
    directory: root,
    data: { title: "Katta Word jadvali", document_type: "report", ...table },
  });
  const result = inspectWord(target);
  assert.equal(result.landscape, true);
  assert.equal(result.tables.length, 1);
  assert.equal(result.tables[0].rows, 651);
  assert.equal(result.tables[0].columns, 12);
  assert.equal(result.tables[0].repeat, true);
  assert.deepEqual(result.tables[0].first, table.headers);
});

test("125 ta to'liq savol-javob Word faylida va alohida javoblar kalitida saqlanadi", async (t) => {
  const root = fixture(t);
  const questions = Array.from({ length: 125 }, (_, index) => ({
    number: index + 1,
    question: `${index + 1}-savol: Python'da ${index + 1} + ${index + 2} nechchi?`,
    options: ["A) 1", "B) 2", "C) 3", "D) 4"],
    answer: `C) ${index * 2 + 3}`,
  }));
  const target = await officeAgent.createSmartOfficeFile({
    type: "create_file",
    app: "word",
    query: "Python testlari",
    directory: root,
    data: { document_type: "test", title: "Python testlari", topic: "Python", questions },
  });
  const result = inspectWord(target);
  const numbered = result.paragraphs.filter((paragraph) => /^\d+\. /.test(paragraph));
  assert.equal(numbered.length, 125);
  assert.match(result.paragraphs.join("\n"), /125-savol/);
  assert.ok(result.paragraphs.includes("JAVOBLAR KALITI"));
  assert.equal(result.tables[0].rows, 63);
  assert.equal(result.tables[0].columns, 4);
  assert.ok(result.tables[0].first.includes("C) 3"));
  assert.ok(!result.paragraphs.join("\n").includes("Kvant AI"));
});

test("Runtime 103 ta testni ketma-ket API partlaridan yig'ib bir fayl yaratadi", async (t) => {
  const root = fixture(t);
  const nextNumbers = [];
  let executions = 0;
  let created = null;
  const runtime = createKvantRuntime({
    sessionPath: path.join(root, "missing.session"),
    askKvant: async ({ pending }) => {
      if (!pending?.officeGeneration) {
        return {
          action: "office_generate",
          officeDraft: { app: "word", query: "103 ta test", directory: root, extension: ".docx", data: { title: "103 ta test" } },
          generation: {
            topic: "Matematika",
            target_count: 103,
            batch_start: 1,
            questions: Array.from({ length: 25 }, (_, index) => ({ number: index + 1, question: `Savol ${index + 1}?`, options: ["A) 1", "B) 2"], answer: "A) 1" })),
          },
        };
      }
      const start = pending.officeGeneration.questions.length + 1;
      nextNumbers.push(start);
      const count = Math.min(25, 104 - start);
      return {
        action: "office_generate",
        generation: {
          topic: "Matematika",
          target_count: 103,
          batch_start: start,
          questions: Array.from({ length: count }, (_, index) => ({ number: start + index, question: `Savol ${start + index}?`, options: ["A) 1", "B) 2"], answer: "A) 1" })),
        },
      };
    },
    computerApi: {
      executeOperations: async (operations) => {
        executions += 1;
        assert.equal(operations.length, 1);
        assert.equal(operations[0].data.questions.length, 103);
        assert.equal(operations[0].data.questions[102].number, 103);
        created = await officeAgent.createSmartOfficeFile({ ...operations[0], open: false });
        return `Yaratildi: ${created}`;
      },
    },
  });
  const replies = [];
  await runtime.handleText("100 tadan ortiq test tuz va Word'ga yoz", (content) => replies.push(content), "large-tests");
  assert.equal(executions, 1);
  assert.deepEqual(nextNumbers, [26, 51, 76, 101]);
  assert.equal(replies.length, 1);
  assert.match(replies[0], /Yaratildi/);
  const result = inspectWord(created);
  assert.equal(result.paragraphs.filter((paragraph) => /^\d+\. /.test(paragraph)).length, 103);
});

test("Runtime clipboard konversiyasini AI qisqartirsa ham manba jadvalni saqlaydi", async (t) => {
  const root = fixture(t);
  const table = largeTable();
  const pasted = [table.headers, ...table.rows].map((row) => row.join("\t")).join("\n");
  let executed = null;
  const runtime = createKvantRuntime({
    sessionPath: path.join(root, "missing.session"),
    askKvant: async () => ({
      action: "ask_user",
      askedFor: "office_details",
      officeDraft: { app: "excel", query: "Clipboard jadvali", directory: root, extension: ".xlsx", data: { title: "Clipboard jadvali", rows: [["AI qisqartmasi"]] } },
      reply: "Ma'lumotlarni ayting.",
    }),
    computerApi: {
      executeOperations: async (operations) => {
        executed = operations[0];
        return "Yaratildi.";
      },
    },
  });
  const replies = [];
  await runtime.handleText(`Excel jadvalini Word'ga o'tkaz\n${pasted}`, (content) => replies.push(content), "clipboard-conversion");
  assert.equal(replies.length, 1);
  assert.equal(replies[0], "Yaratildi.");
  assert.equal(executed.app, "word");
  assert.equal(executed.data.table.rows.length, 650);
  assert.equal(executed.data.table.headers.length, 12);
});

test("Clipboard'dagi xavfli Excel formulasi rad etiladi va fayl qoldirilmaydi", async (t) => {
  const root = fixture(t);
  await assert.rejects(officeAgent.createSmartOfficeFile({
    type: "create_file",
    app: "excel",
    query: "Xavfli clipboard",
    directory: root,
    data: { source_text: "Word matnini Excel'ga o'tkaz\nIsm\tHavola\nOlma\t=HYPERLINK(\"bad\",\"x\")" },
  }), /formulasi|funksiyasi/);
  assert.deepEqual(fs.readdirSync(root), []);
});

test("Ikki nomli Office buyrug'ida manba va maqsad formatlari ajratiladi", () => {
  const references = officeAgent.extractOfficeFileReferences("sankim nomli pptx yarat, ma'lumotlarni sankimmankim worddan ol");
  assert.equal(references.length, 2);
  assert.deepEqual(references.map((item) => ({ name: item.name, kind: item.kind, role: item.role })), [
    { name: "sankim", kind: "powerpoint", role: "destination" },
    { name: "sankimmankim", kind: "word", role: "source" },
  ]);

  const operations = officeAgent.resolveOfficeWorkflow("sankim nomli pptx yarat, ma'lumotlarni sankimmankim worddan ol", [{
    type: "create_file",
    app: "word",
    extension: ".docx",
    query: "sankimmankim",
    source_file: "sankim",
  }]);
  assert.equal(operations.length, 1);
  assert.equal(operations[0].query, "sankim");
  assert.equal(operations[0].app, "powerpoint");
  assert.equal(operations[0].extension, ".pptx");
  assert.equal(operations[0].source_file, "sankimmankim");
});

function fileWorkComputer(executed) {
  return {
    ...computer,
    executeOperation: async (operation) => {
      executed.push(operation);
      if (operation.type !== "create_file") return computer.executeOperation(operation);
      const target = await officeAgent.createSmartOfficeFile({ ...operation, open: false });
      return `Yaratildi: ${target}`;
    },
  };
}

test("Runtime noto'g'ri birlashtirilgan nomni tuzatib Word ma'lumotini aniq PowerPoint nomiga o'tkazadi", async (t) => {
  const root = fixture(t);
  const source = await officeAgent.createSmartOfficeFile({
    type: "create_file",
    app: "word",
    query: "sankimmankim",
    directory: root,
    open: false,
    data: { title: "Manba", document_type: "report", body: "Sankim manbasidagi yagona ma'lumot." },
  });
  const executed = [];
  const runtime = createKvantRuntime({
    sessionPath: path.join(root, "missing.session"),
    askKvant: async () => ({
      action: "computer",
      operations: [{
        type: "create_file",
        app: "word",
        extension: ".docx",
        query: "sankimmankim",
        directory: root,
        source_file: "sankim",
        open: false,
      }],
    }),
    computerApi: fileWorkComputer(executed),
  });
  const replies = [];
  await runtime.handleText("sankim nomli pptx yarat, ma'lumotlarni sankimmankim worddan ol", (content) => replies.push(content), "separate-entities");

  const destination = path.join(root, "sankim.pptx");
  assert.equal(fs.existsSync(destination), true);
  assert.equal(fs.existsSync(path.join(root, "sankimmankim.pptx")), false);
  assert.equal(fs.existsSync(source), true);
  const presentation = inspectPowerpoint(destination);
  assert.match(presentation.slides.map((slide) => slide.text).join("\n"), /Sankim manbasidagi yagona ma'lumot/);
  assert.equal(replies.length, 1);
  assert.match(replies[0], /Yaratildi/);
});

test("Runtime birinchi fayldan keyin ikkinchi faylni yaratishni bir xabarda yakunlaydi", async (t) => {
  const root = fixture(t);
  const executed = [];
  const runtime = createKvantRuntime({
    sessionPath: path.join(root, "missing.session"),
    askKvant: async () => ({
      action: "computer",
      operations: [{
        type: "create_file",
        app: "word",
        extension: ".docx",
        query: "A",
        directory: root,
        open: false,
        data: { title: "A manbasi", document_type: "report", body: "A faylidagi B faylga uzatiladigan ma'lumot." },
      }],
    }),
    computerApi: fileWorkComputer(executed),
  });
  const replies = [];
  await runtime.handleText("A.docx yarat, keyin undan foydalanib B.pptx yarat", (content) => replies.push(content), "dependent-chain");

  assert.equal(fs.existsSync(path.join(root, "A.docx")), true);
  assert.equal(fs.existsSync(path.join(root, "B.pptx")), true);
  assert.equal(executed.length, 2);
  assert.equal(executed[1].source_file, "A");
  const presentation = inspectPowerpoint(path.join(root, "B.pptx"));
  assert.match(presentation.slides.map((slide) => slide.text).join("\n"), /A faylidagi B faylga uzatiladigan ma'lumot/);
  assert.match(replies[0], /A\.docx[\s\S]*B\.pptx/);
});
