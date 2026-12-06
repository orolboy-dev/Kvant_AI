const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { parseDecision } = require("../ai");
const { createAttachmentStore } = require("../electron/attachments");
const documentEditor = require("../document-editor");
const documentReader = require("../document-reader");
const officeAgent = require("../office-agent");
const { createKvantRuntime } = require("../runtime");

process.env.TELEGRAM_API_ID = "123456";
process.env.TELEGRAM_API_HASH = "0123456789abcdef0123456789abcdef";

function tempRoot(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "kvant-document-test-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

function runPython(script, ...args) {
  const python = officeAgent.pythonCommand();
  return execFileSync(python.command, [...python.prefixArgs, "-c", script, ...args], {
    encoding: "utf8",
    stdio: "pipe",
    windowsHide: true,
    timeout: 60_000,
    env: { ...process.env, PYTHONUTF8: "1", PYTHONIOENCODING: "utf-8" },
  }).trim();
}

test("AI edit_file va replacements ni xavfsiz parse qiladi", () => {
  const decision = parseDecision(JSON.stringify({
    action: "computer",
    operations: [{
      type: "edit_file",
      query: "Ariza.docx",
      directory: "Desktop",
      replacements: [
        { old: "Salom dunyo", new: "Salom, dunyo!", reason: "Imlo" },
        { old: "", new: "x" },
      ],
    }],
    reply: "Xatolar topildi.",
  }));
  assert.equal(decision.operations[0].type, "edit_file");
  assert.equal(decision.operations[0].replacements.length, 1);
  assert.equal(decision.operations[0].replacements[0].new, "Salom, dunyo!");
});

test("Attachment store faylni saqlaydi, cheklaydi va o'chiradi", (t) => {
  const root = tempRoot(t);
  const store = createAttachmentStore({ baseDirectory: path.join(root, "uploads") });
  const [saved] = store.save([{ name: "rasm.png", mime: "image/png", data: Buffer.from("image-bytes") }]);
  assert.equal(saved.kind, "image");
  assert.equal(fs.readFileSync(saved.path, "utf8"), "image-bytes");
  assert.equal(store.get(saved.id).id, saved.id);
  assert.equal(store.remove(saved.id), true);
  assert.equal(fs.existsSync(saved.path), false);
  assert.throws(() => store.save([{ name: "virus.exe", mime: "application/octet-stream", data: Buffer.from("x") }]), /Ruxsat etilmagan/);
});

test("Matn faylidagi aniq tuzatish zaxira nusxa bilan bajariladi", async (t) => {
  const root = tempRoot(t);
  const filePath = path.join(root, "matn.txt");
  fs.writeFileSync(filePath, "Salom dunyo. Salom dunyo.", "utf8");
  const result = await documentEditor.applyDocumentEdits(filePath, [{ old: "Salom dunyo", new: "Salom, dunyo!", reason: "Imlo" }]);
  assert.equal(result.changed, true);
  assert.equal(fs.readFileSync(filePath, "utf8"), "Salom, dunyo!. Salom, dunyo!.");
  assert.equal(result.applied[0].count, 2);
  assert.ok(result.backupPath && fs.existsSync(result.backupPath));
  assert.equal(path.basename(result.backupPath), "matn.txt.bak");
  assert.doesNotMatch(result.backupPath, /\.kvant-backup/);
});

test("Mavjud .bak fayli zaxira yaratilganda o'zgartirilmaydi", async (t) => {
  const root = tempRoot(t);
  const filePath = path.join(root, "matn.txt");
  const existingBackup = `${filePath}.bak`;
  fs.writeFileSync(filePath, "Eski matn", "utf8");
  fs.writeFileSync(existingBackup, "Avvalgi zaxira", "utf8");
  const result = await documentEditor.applyDocumentEdits(filePath, [{ old: "Eski", new: "Yangi" }]);
  assert.notEqual(result.backupPath, existingBackup);
  assert.match(result.backupPath, /\.bak$/);
  assert.equal(fs.readFileSync(existingBackup, "utf8"), "Avvalgi zaxira");
  assert.equal(fs.readFileSync(result.backupPath, "utf8"), "Eski matn");
});

test("Word faylidagi xato formatni saqlagan holda tuzatiladi", async (t) => {
  const root = tempRoot(t);
  const filePath = path.join(root, "Ariza.docx");
  const python = officeAgent.pythonCommand();
  execFileSync(python.command, [...python.prefixArgs, "-c", [
    "from docx import Document",
    "import sys",
    "d = Document()",
    "d.add_paragraph('Salom dunyo')",
    "d.save(sys.argv[1])",
  ].join("\n"), filePath], { stdio: "pipe" });
  const result = await documentEditor.applyDocumentEdits(filePath, [{ old: "Salom dunyo", new: "Salom, dunyo!", reason: "Imlo" }]);
  assert.equal(result.changed, true);
  const document = await documentReader.extractDocument(filePath, { mode: "full" });
  assert.match(document.text, /Salom, dunyo!/);
});

test("Runtime tuzatishdan oldin rozilik so'raydi va 'ha' dan keyin faylni yangilaydi", async (t) => {
  const root = tempRoot(t);
  const filePath = path.join(root, "Ariza.txt");
  fs.writeFileSync(filePath, "Salom dunyo. Bu yerda xato bor.", "utf8");
  let opened = 0;
  const runtime = createKvantRuntime({
    sessionPath: path.join(root, "missing.session"),
    askKvant: async () => ({
      action: "computer",
      operations: [{
        type: "edit_file",
        query: "Ariza.txt",
        directory: root,
        replacements: [{ old: "Salom dunyo", new: "Salom, dunyo!", reason: "Imlo" }],
      }],
      reply: "Bir imlo xatosi topildi.",
    }),
    computerApi: {
      resolveFilePath: async () => filePath,
      openFile: async () => { opened += 1; },
    },
  });
  const replies = [];
  await runtime.handleText("Ariza faylini tekshir", (text) => replies.push(text), "review");
  assert.equal(opened, 1);
  assert.match(replies[0], /Tuzatishga ruxsat berasizmi/);
  assert.equal(fs.readFileSync(filePath, "utf8"), "Salom dunyo. Bu yerda xato bor.");

  await runtime.handleText("Ha, roziman", (text) => replies.push(text), "review");
  assert.equal(fs.readFileSync(filePath, "utf8"), "Salom, dunyo!. Bu yerda xato bor.");
  assert.match(replies[1], /Fayl yangilandi/);
});

test("Runtime shartli javobda faqat AI tanlangan tuzatishni qo'llaydi", async (t) => {
  const root = tempRoot(t);
  const filePath = path.join(root, "hisobot.txt");
  fs.writeFileSync(filePath, "Salom dunyo. Yaxshi ish.", "utf8");
  let turn = 0;
  const runtime = createKvantRuntime({
    sessionPath: path.join(root, "missing.session"),
    askKvant: async () => {
      turn += 1;
      if (turn === 1) {
        return {
          action: "computer",
          operations: [{
            type: "edit_file",
            query: "hisobot.txt",
            directory: root,
            replacements: [
              { old: "Salom dunyo", new: "Salom, dunyo!", reason: "Imlo" },
              { old: "Yaxshi ish", new: "Ajoyib ish", reason: "Uslub" },
            ],
          }],
          reply: "Ikki xato topildi.",
        };
      }
      return {
        action: "computer",
        operations: [{
          type: "edit_file",
          query: "hisobot.txt",
          replacements: [{ old: "Salom dunyo", new: "Salom, dunyo!", reason: "Imlo" }],
        }],
      };
    },
    computerApi: { resolveFilePath: async () => filePath, openFile: async () => {} },
  });
  const replies = [];
  await runtime.handleText("Hisobotni tekshir", (text) => replies.push(text), "conditional");
  await runtime.handleText("Faqat imlo xatosini tuzat", (text) => replies.push(text), "conditional");
  assert.equal(fs.readFileSync(filePath, "utf8"), "Salom, dunyo!. Yaxshi ish.");
});

test("read_file analyze ikkinchi qadamda edit_file rejasini rozilik oqiga o'tkazadi", async (t) => {
  const root = tempRoot(t);
  const filePath = path.join(root, "Tahlil.txt");
  fs.writeFileSync(filePath, "Salom dunyo", "utf8");
  let turn = 0;
  const runtime = createKvantRuntime({
    sessionPath: path.join(root, "missing.session"),
    askKvant: async () => {
      turn += 1;
      if (turn === 1) {
        return { action: "computer", operations: [{ type: "read_file", query: "Tahlil.txt", directory: root, analyze: true }] };
      }
      return {
        action: "computer",
        operations: [{
          type: "edit_file",
          query: "Tahlil.txt",
          directory: root,
          replacements: [{ old: "Salom dunyo", new: "Salom, dunyo!", reason: "Imlo" }],
        }],
        reply: "Imlo xatosi topildi.",
      };
    },
    computerApi: {
      resolveFilePath: async () => filePath,
      readDocument: async () => documentReader.extractDocument(filePath, { mode: "full" }),
      openFile: async () => {},
    },
  });
  const replies = [];
  await runtime.handleText("Faylni och va xatolarimni tuzat", (text) => replies.push(text), "two-pass-review");
  assert.equal(turn, 2);
  assert.match(replies[0], /Tuzatishga ruxsat berasizmi/);
  assert.equal(fs.readFileSync(filePath, "utf8"), "Salom dunyo");
  await runtime.handleText("Ha", (text) => replies.push(text), "two-pass-review");
  assert.equal(fs.readFileSync(filePath, "utf8"), "Salom, dunyo!");
});

test("Bo'sh matnli yuklangan hujjat AI ga fileContext sifatida yuboriladi", async (t) => {
  const root = tempRoot(t);
  const filePath = path.join(root, "ma'lumot.txt");
  fs.writeFileSync(filePath, "Kvant hujjat tahlili", "utf8");
  let received = null;
  const runtime = createKvantRuntime({
    sessionPath: path.join(root, "missing.session"),
    askKvant: async (request) => {
      received = request;
      return { action: "chat", reply: "Hujjat tahlil qilindi." };
    },
  });
  const replies = [];
  await runtime.handleText("", (text) => replies.push(text), "attachment", [{ id: "test", name: "ma'lumot.txt", kind: "document", path: filePath }]);
  assert.equal(replies[0], "Hujjat tahlil qilindi.");
  assert.match(received.fileContext[0].text, /Kvant hujjat tahlili/);
});

test("AI rewrite operatsiyasi va bo'sh yangi matnni xavfsiz parse qiladi", () => {
  const rewrite = parseDecision(JSON.stringify({
    action: "computer",
    operations: [{ type: "edit_file", query: "Ariza.docx", mode: "rewrite", content: "Yangi matn" }],
  }));
  assert.equal(rewrite.operations[0].mode, "rewrite");
  assert.equal(rewrite.operations[0].content, "Yangi matn");

  const clear = parseDecision(JSON.stringify({
    action: "computer",
    operations: [{ type: "edit_file", query: "Ariza.docx", content: "" }],
  }));
  assert.equal(clear.operations[0].mode, "rewrite");
  assert.equal(clear.operations[0].content, "");
});

test("Matn fayli to'liq qayta yoziladi va zaxira nusxada eski matn saqlanadi", async (t) => {
  const root = tempRoot(t);
  const filePath = path.join(root, "matn.txt");
  fs.writeFileSync(filePath, "Eski matn\nEski jadval", "utf8");
  const result = await documentEditor.applyDocumentEdits(filePath, [], { rewrite: true, content: "Yangi matn\nIkkinchi band" });
  assert.equal(result.changed, true);
  assert.equal(fs.readFileSync(filePath, "utf8"), "Yangi matn\nIkkinchi band");
  assert.equal(fs.readFileSync(result.backupPath, "utf8"), "Eski matn\nEski jadval");
  assert.equal(path.basename(result.backupPath), "matn.txt.bak");
});

test("Bo'sh rewrite matni fayldagi barcha eski matnni o'chiradi", async (t) => {
  const root = tempRoot(t);
  const filePath = path.join(root, "matn.txt");
  fs.writeFileSync(filePath, "Butunlay o'chiriladigan matn", "utf8");
  const result = await documentEditor.applyDocumentEdits(filePath, [], { rewrite: true, content: "" });
  assert.equal(result.changed, true);
  assert.equal(fs.readFileSync(filePath, "utf8"), "");
  assert.equal(fs.readFileSync(result.backupPath, "utf8"), "Butunlay o'chiriladigan matn");
});

test("Word rewrite eski matn, jadval, sarlavha va tagni tozalaydi, sahifa sozlamasini saqlaydi", async (t) => {
  const root = tempRoot(t);
  const filePath = path.join(root, "Ariza.docx");
  runPython([
    "from docx import Document",
    "from docx.enum.section import WD_ORIENT",
    "import sys",
    "d = Document()",
    "d.sections[0].orientation = WD_ORIENT.LANDSCAPE",
    "d.add_paragraph('Eski hujjat matni')",
    "t = d.add_table(rows=1, cols=1)",
    "t.cell(0, 0).text = 'Eski jadval matni'",
    "d.sections[0].header.paragraphs[0].text = 'Eski sarlavha'",
    "d.sections[0].footer.paragraphs[0].text = 'Eski tag'",
    "d.save(sys.argv[1])",
  ].join("\n"), filePath);
  const result = await documentEditor.applyDocumentEdits(filePath, [], { rewrite: true, content: "Yangi hujjat matni\nIkkinchi band" });
  const inspected = JSON.parse(runPython([
    "from docx import Document",
    "from docx.enum.section import WD_ORIENT",
    "import json, sys",
    "d = Document(sys.argv[1])",
    "s = d.sections[0]",
    "print(json.dumps({",
    "  'paragraphs': [p.text for p in d.paragraphs if p.text],",
    "  'tables': len(d.tables),",
    "  'header': '\\n'.join(p.text for p in s.header.paragraphs),",
    "  'footer': '\\n'.join(p.text for p in s.footer.paragraphs),",
    "  'landscape': s.orientation == WD_ORIENT.LANDSCAPE,",
    "}, ensure_ascii=False))",
  ].join("\n"), filePath));
  assert.equal(result.changed, true);
  assert.deepEqual(inspected.paragraphs, ["Yangi hujjat matni", "Ikkinchi band"]);
  assert.equal(inspected.tables, 0);
  assert.doesNotMatch(`${inspected.header}\n${inspected.footer}`, /Eski/);
  assert.equal(inspected.landscape, true);
  assert.equal(path.basename(result.backupPath), "Ariza.docx.bak");
  assert.ok(fs.existsSync(result.backupPath));
});

test("Excel rewrite barcha varaqlardagi eski qiymatlarni va birlashmalarni tozalaydi", async (t) => {
  const root = tempRoot(t);
  const filePath = path.join(root, "jadval.xlsx");
  runPython([
    "from openpyxl import Workbook",
    "import sys",
    "w = Workbook()",
    "w.active['A1'] = 'Eski qiymat'",
    "w.active['B1'] = '=1+1'",
    "w.active.merge_cells('A2:B2')",
    "w.active['A2'] = 'Eski birlashma'",
    "w.create_sheet('Ikkinchi')['A1'] = 'Eski ikkinchi varaq'",
    "w.save(sys.argv[1])",
  ].join("\n"), filePath);
  const result = await documentEditor.applyDocumentEdits(filePath, [], { rewrite: true, content: "Yangi birinchi qator\nYangi ikkinchi qator" });
  const inspected = JSON.parse(runPython([
    "from openpyxl import load_workbook",
    "import json, sys",
    "w = load_workbook(sys.argv[1], data_only=False)",
    "print(json.dumps({",
    "  'sheet_names': w.sheetnames,",
    "  'merged': [str(r) for r in w.active.merged_cells.ranges],",
    "  'first': [w.worksheets[0]['A1'].value, w.worksheets[0]['A2'].value],",
    "  'second_has_old': any(c.value == 'Eski ikkinchi varaq' for row in w.worksheets[1].iter_rows() for c in row),",
    "}, ensure_ascii=False))",
  ].join("\n"), filePath));
  assert.equal(result.changed, true);
  assert.deepEqual(inspected.sheet_names, ["Sheet", "Ikkinchi"]);
  assert.deepEqual(inspected.merged, []);
  assert.deepEqual(inspected.first, ["Yangi birinchi qator", "Yangi ikkinchi qator"]);
  assert.equal(inspected.second_has_old, false);
  assert.equal(path.basename(result.backupPath), "jadval.xlsx.bak");
  assert.ok(fs.existsSync(result.backupPath));
});

test("PowerPoint rewrite slayd matnlari, jadval va eski izohlarni tozalaydi", async (t) => {
  const root = tempRoot(t);
  const filePath = path.join(root, "taqdimot.pptx");
  runPython([
    "from pptx import Presentation",
    "from pptx.util import Inches",
    "import sys",
    "p = Presentation()",
    "s = p.slides.add_slide(p.slide_layouts[6])",
    "s.shapes.add_textbox(Inches(1), Inches(1), Inches(4), Inches(1)).text_frame.text = 'Eski slayd matni'",
    "s.shapes.add_table(1, 1, Inches(1), Inches(2), Inches(3), Inches(1)).table.cell(0, 0).text = 'Eski jadval'",
    "s.notes_slide.notes_text_frame.text = 'Eski izoh'",
    "s2 = p.slides.add_slide(p.slide_layouts[6])",
    "s2.shapes.add_textbox(Inches(1), Inches(1), Inches(4), Inches(1)).text_frame.text = 'Eski ikkinchi slayd'",
    "p.save(sys.argv[1])",
  ].join("\n"), filePath);
  const result = await documentEditor.applyDocumentEdits(filePath, [], { rewrite: true, content: "Yangi taqdimot matni" });
  const inspected = JSON.parse(runPython([
    "from pptx import Presentation",
    "import json, sys",
    "p = Presentation(sys.argv[1])",
    "texts = []",
    "notes = []",
    "for slide in p.slides:",
    "  for shape in slide.shapes:",
    "    if getattr(shape, 'has_text_frame', False):",
    "      texts.append(shape.text)",
    "    if getattr(shape, 'has_table', False):",
    "      texts.extend(cell.text for row in shape.table.rows for cell in row.cells)",
    "  if slide.has_notes_slide:",
    "    notes.append(slide.notes_slide.notes_text_frame.text)",
    "print(json.dumps({'slides': len(p.slides), 'text': '\\n'.join(texts), 'notes': '\\n'.join(notes)}, ensure_ascii=False))",
  ].join("\n"), filePath));
  assert.equal(result.changed, true);
  assert.equal(inspected.slides, 2);
  assert.match(inspected.text, /Yangi taqdimot matni/);
  assert.doesNotMatch(inspected.text, /Eski/);
  assert.doesNotMatch(inspected.notes, /Eski izoh/);
  assert.equal(path.basename(result.backupPath), "taqdimot.pptx.bak");
  assert.ok(fs.existsSync(result.backupPath));
});

test("Buzilgan Office fayli rewrite paytida avvalgi holatiga qaytariladi", async (t) => {
  const root = tempRoot(t);
  const filePath = path.join(root, "buzilgan.docx");
  fs.writeFileSync(filePath, "OOXML emas", "utf8");
  await assert.rejects(documentEditor.applyDocumentEdits(filePath, [], { rewrite: true, content: "Yangi matn" }));
  assert.equal(fs.readFileSync(filePath, "utf8"), "OOXML emas");
  assert.deepEqual(fs.readdirSync(root), ["buzilgan.docx"]);
});

for (const command of [
  "Fayldagi matnni o'chirib, o'rniga tabriklash mavzusida matn yoz",
  "Faylni yangitdan yoz",
  "Eski matnni olib tashlab, yangi matn yoz",
]) {
  test(`Aniq rewrite buyrug'i rozilitsiz bajariladi: ${command}`, async (t) => {
    const root = tempRoot(t);
    const filePath = path.join(root, "matn.txt");
    fs.writeFileSync(filePath, "Eski matn", "utf8");
    let opened = 0;
    const runtime = createKvantRuntime({
      sessionPath: path.join(root, "missing.session"),
      askKvant: async () => ({
        action: "computer",
        operations: [{ type: "edit_file", query: "matn.txt", directory: root, mode: "rewrite", content: "Yangi matn" }],
      }),
      computerApi: {
        resolveFilePath: async () => filePath,
        openFile: async () => { opened += 1; },
      },
    });
    const replies = [];
    await runtime.handleText(command, (text) => replies.push(text), "direct-rewrite");
    assert.equal(fs.readFileSync(filePath, "utf8"), "Yangi matn");
    assert.equal(opened, 0);
    assert.equal(replies.length, 1);
    assert.match(replies[0], /Fayl yangilandi/);
    assert.match(replies[0], /Butun matn to'liq qayta yozildi/);
    assert.doesNotMatch(replies[0], /1 ta matn almashtirildi/i);
    assert.match(replies[0], /Zaxira nusxa/);
    assert.doesNotMatch(replies[0], /ruxsat berasizmi/i);
    const backups = fs.readdirSync(root).filter((name) => name.endsWith(".txt.bak"));
    assert.equal(backups.length, 1);
    assert.equal(fs.readFileSync(path.join(root, backups[0]), "utf8"), "Eski matn");
  });
}

test("Aniq o'chirish buyrug'i bo'sh rewrite ni rozilitsiz saqlaydi", async (t) => {
  const root = tempRoot(t);
  const filePath = path.join(root, "matn.txt");
  fs.writeFileSync(filePath, "O'chiriladigan matn", "utf8");
  const runtime = createKvantRuntime({
    sessionPath: path.join(root, "missing.session"),
    askKvant: async () => ({
      action: "computer",
      operations: [{ type: "edit_file", query: "matn.txt", directory: root, mode: "rewrite", content: "" }],
    }),
    computerApi: { resolveFilePath: async () => filePath, openFile: async () => {} },
  });
  const replies = [];
  await runtime.handleText("Fayldagi barcha matnni o'chirib, bo'sh fayl yoz", (text) => replies.push(text), "direct-clear");
  assert.equal(fs.readFileSync(filePath, "utf8"), "");
  assert.match(replies[0], /Fayl yangilandi/);
});

test("Rewrite rejimi aniq buyruq bo'lmasa rozilik so'raydi va rad javobida o'zgarmaydi", async (t) => {
  const root = tempRoot(t);
  const filePath = path.join(root, "matn.txt");
  fs.writeFileSync(filePath, "Eski matn", "utf8");
  const runtime = createKvantRuntime({
    sessionPath: path.join(root, "missing.session"),
    askKvant: async () => ({
      action: "computer",
      operations: [{ type: "edit_file", query: "matn.txt", directory: root, mode: "rewrite", content: "Yangi matn" }],
      reply: "Butun matnni almashtirish mumkin.",
    }),
    computerApi: { resolveFilePath: async () => filePath, openFile: async () => {} },
  });
  const replies = [];
  await runtime.handleText("Faylni ko'rib chiq", (text) => replies.push(text), "rewrite-consent");
  assert.equal(fs.readFileSync(filePath, "utf8"), "Eski matn");
  assert.match(replies[0], /Butun matnni almashtirishga ruxsat berasizmi/);
  await runtime.handleText("Yo'q", (text) => replies.push(text), "rewrite-consent");
  assert.equal(fs.readFileSync(filePath, "utf8"), "Eski matn");
  assert.match(replies[1], /Fayl o'zgartirilmadi/);
});

test("Aniq rewrite so'rovi AI replacements qaytarsa ham butun faylni rozilitsiz qayta yozadi", async (t) => {
  const root = tempRoot(t);
  const filePath = path.join(root, "matn.txt");
  fs.writeFileSync(filePath, "Eski birinchi band\nEski ikkinchi band\nO'chiriladigan uchinchi band", "utf8");
  let opened = 0;
  const runtime = createKvantRuntime({
    sessionPath: path.join(root, "missing.session"),
    askKvant: async () => ({
      action: "computer",
      operations: [{
        type: "edit_file",
        query: "matn.txt",
        directory: root,
        replacements: [
          { old: "Eski birinchi band", new: "Yangi birinchi band", reason: "Almashtirish" },
          { old: "Eski ikkinchi band", new: "Yangi ikkinchi band", reason: "Almashtirish" },
        ],
      }],
    }),
    computerApi: {
      resolveFilePath: async () => filePath,
      openFile: async () => { opened += 1; },
    },
  });
  const replies = [];
  await runtime.handleText("Fayl ichidagi ma'lumotni o'chir va o'rniga yangi matn yoz", (text) => replies.push(text), "rewrite-safety");
  assert.equal(fs.readFileSync(filePath, "utf8"), "Yangi birinchi band\nYangi ikkinchi band");
  assert.equal(opened, 0);
  assert.equal(replies.length, 1);
  assert.match(replies[0], /Butun matn to'liq qayta yozildi/);
  assert.doesNotMatch(replies[0], /1 ta matn almashtirildi/i);
  assert.doesNotMatch(replies[0], /ruxsat berasizmi/i);
});

test("Aniq rewrite buyrug'idagi qo'shtirnoqdagi yangi matn AI qisqa javobiga ustun kiradi", async (t) => {
  const root = tempRoot(t);
  const filePath = path.join(root, "matn.txt");
  fs.writeFileSync(filePath, "Eski matn\nEski qolgan ma'lumot", "utf8");
  const runtime = createKvantRuntime({
    sessionPath: path.join(root, "missing.session"),
    askKvant: async () => ({
      action: "computer",
      operations: [{
        type: "edit_file",
        query: "matn.txt",
        directory: root,
        replacements: [{ old: "Eski matn", new: "AI qisqa javobi", reason: "Almashtirish" }],
      }],
    }),
    computerApi: { resolveFilePath: async () => filePath, openFile: async () => {} },
  });
  const replies = [];
  await runtime.handleText("Fayl ichidagi ma'lumotni o'chir va o'rniga \"Foydalanuvchi bergan to'liq matn\nIkkinchi band\" yoz", (text) => replies.push(text), "rewrite-explicit-content");
  assert.equal(fs.readFileSync(filePath, "utf8"), "Foydalanuvchi bergan to'liq matn\nIkkinchi band");
  assert.doesNotMatch(replies[0], /ruxsat berasizmi/i);
});

test("Ikki qadamli tahlildagi aniq rewrite rozilitsiz va bir marta bajariladi", async (t) => {
  const root = tempRoot(t);
  const filePath = path.join(root, "Tahlil.txt");
  fs.writeFileSync(filePath, "Eski matn", "utf8");
  let turn = 0;
  const runtime = createKvantRuntime({
    sessionPath: path.join(root, "missing.session"),
    askKvant: async () => {
      turn += 1;
      if (turn === 1) return { action: "computer", operations: [{ type: "read_file", query: "Tahlil.txt", directory: root, analyze: true }] };
      return {
        action: "computer",
        operations: [{ type: "edit_file", query: "Tahlil.txt", directory: root, mode: "rewrite", content: "Yangi matn" }],
      };
    },
    computerApi: {
      resolveFilePath: async () => filePath,
      readDocument: async () => documentReader.extractDocument(filePath, { mode: "full" }),
      openFile: async () => {},
    },
  });
  const replies = [];
  await runtime.handleText("Faylni och va matnni yangitdan yoz", (text) => replies.push(text), "two-pass-rewrite");
  assert.equal(turn, 2);
  assert.equal(fs.readFileSync(filePath, "utf8"), "Yangi matn");
  assert.equal(replies.length, 1);
  assert.match(replies[0], /Fayl yangilandi/);
  assert.doesNotMatch(replies[0], /ruxsat berasizmi/i);
});
