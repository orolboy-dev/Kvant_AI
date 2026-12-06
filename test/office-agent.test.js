const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const officeAgent = require("../office-agent");

const PYTHON = path.join(__dirname, "..", "smart-office", "runtime", "python", "python.exe");

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "kvant-smart-office-test-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

function inspect(target, kind) {
  const scripts = {
    word: `
import json, sys
from docx import Document
doc = Document(sys.argv[1])
print(json.dumps({
  "title": doc.core_properties.title,
  "author": doc.core_properties.author,
  "header": "\\n".join(p.text for p in doc.sections[0].header.paragraphs),
  "footer": "\\n".join(p.text for p in doc.sections[0].footer.paragraphs),
  "paragraphs": [p.text for p in doc.paragraphs],
  "layout": [{"text": p.text, "alignment": int(p.alignment) if p.alignment is not None else 0, "right_indent": p.paragraph_format.right_indent.cm if p.paragraph_format.right_indent else None} for p in doc.paragraphs],
  "normal_font": doc.styles["Normal"].font.name,
  "normal_size": doc.styles["Normal"].font.size.pt,
  "normal_color": str(doc.styles["Normal"].font.color.rgb),
  "first_line_indents": [p.paragraph_format.first_line_indent.cm if p.paragraph_format.first_line_indent else None for p in doc.paragraphs],
  "runs": [[{"text": run.text, "name": run.font.name, "size": run.font.size.pt if run.font.size else None, "color": str(run.font.color.rgb) if run.font.color.type else None} for run in p.runs] for p in doc.paragraphs],
}, ensure_ascii=False))`,
    excel: `
import json, sys
from openpyxl import load_workbook
book = load_workbook(sys.argv[1], data_only=False)
sheet = book.active
formulas = {cell.coordinate: cell.value for row in sheet.iter_rows() for cell in row if isinstance(cell.value, str) and cell.value.startswith("=")}
print(json.dumps({
  "title": sheet["A1"].value,
  "creator": book.properties.creator,
  "headers": [sheet.cell(4, column).value for column in range(1, sheet.max_column + 1)],
  "formulas": formulas,
  "freeze": sheet.freeze_panes,
}, ensure_ascii=False))`,
    powerpoint: `
import json, sys
from pptx import Presentation
presentation = Presentation(sys.argv[1])
texts = []
watermarks = []
for slide in presentation.slides:
  texts.append("\\n".join(shape.text for shape in slide.shapes if hasattr(shape, "text_frame")))
  for shape in slide.shapes:
    if not hasattr(shape, "text_frame") or shape.text != "Kvant AI":
      continue
    paragraph = shape.text_frame.paragraphs[0]
    watermarks.append({
      "size": paragraph.font.size.pt if paragraph.font.size else None,
      "left": shape.left / 914400,
      "top": shape.top / 914400,
      "color": str(paragraph.font.color.rgb) if paragraph.font.color.type else None,
    })
print(json.dumps({
  "title": presentation.core_properties.title,
  "author": presentation.core_properties.author,
  "slides": texts,
  "watermarks": watermarks,
}, ensure_ascii=False))`,
  };
  return JSON.parse(execFileSync(PYTHON, ["-c", scripts[kind], target], {
    encoding: "utf8",
    windowsHide: true,
    timeout: 30_000,
    env: { ...process.env, PYTHONUTF8: "1", PYTHONIOENCODING: "utf-8" },
  }).trim());
}

const wordOperation = (directory) => ({
  type: "create_file",
  app: "word",
  query: "Kechikish tilxati",
  directory,
  extension: ".docx",
  data: {
    document_type: "tilxat",
    sender: "O'rolboy Jumanazarov",
    sender_details: "Toshkent shahri, Yunusobod tumani, muhandis",
    recipient: "IIB Innovatsion banki",
    reason: "qarzni qaytarish",
    amount_or_item: "5 000 000 so'm miqdoridagi pul mablag'i",
    deadline: "2027-yil 1-martga",
    body: "Qarzni qaytaraman.",
    signature: "O'rolboy",
  },
});

test("Tilxat bloksiz, to'liq rasmiy matn, sana va imzo bilan yaratiladi", async (t) => {
  const root = fixture(t);
  const target = await officeAgent.createSmartOfficeFile(wordOperation(root));
  const result = inspect(target, "word");
  const layout = result.layout;
  const indexOf = (text) => layout.findIndex((paragraph) => paragraph.text === text);

  assert.equal(result.header, "");
  assert.equal(result.footer, "");
  assert.equal(result.author, "O'rolboy Jumanazarov");
  assert.equal(result.normal_font, "Times New Roman");
  assert.equal(result.normal_size, 14);
  assert.equal(result.normal_color, "000000");
  assert.equal(result.title, "T I L X A T");
  assert.equal(layout[0].text, "T I L X A T");
  assert.equal(layout[0].alignment, 1);
  assert.ok(!layout.slice(0, 1).some((paragraph) => /Kimga|Kimdan|IIB Innovatsion/i.test(paragraph.text)));
  assert.ok(!result.paragraphs.some((paragraph) => /Mavzu:|Hurmatli|Hurmat bilan|Kvant AI/i.test(paragraph)));
  const bodyIndex = layout.findIndex((paragraph) => paragraph.text.startsWith("Men, Toshkent shahri"));
  assert.equal(bodyIndex, 1, JSON.stringify(result.paragraphs));
  assert.match(layout[bodyIndex].text, /ushbu tilxatni shu haqda yozib beramanki/);
  assert.match(layout[bodyIndex].text, /5 000 000 so'm/);
  assert.ok(layout.some((paragraph) => paragraph.text.includes("Bajarish muddati: 2027-yil 1-martga.")));
  assert.ok(layout.some((paragraph) => /o'z vaqtida va to'liq bajarishga va'dam beraman/.test(paragraph.text)));
  assert.ok(layout.some((paragraph) => /o'z zimmamga olaman, bajarilmagan taqdirda qonun oldida javob beraman/.test(paragraph.text)));
  assert.ok(Math.abs(result.first_line_indents[bodyIndex] - 1.25) < 0.001);
  const dateIndex = layout.findIndex((paragraph) => /^\d{2}\.\d{2}\.\d{4}$/.test(paragraph.text));
  const signatureLabelIndex = indexOf("Imzo: ____________");
  const signatureIndex = indexOf("O'rolboy");
  assert.ok(dateIndex > bodyIndex);
  assert.equal(layout[dateIndex].alignment, 2);
  assert.equal(layout[signatureLabelIndex].alignment, 2);
  assert.equal(layout[signatureIndex].alignment, 2);
  assert.ok(signatureLabelIndex > dateIndex);
  assert.ok(signatureIndex > signatureLabelIndex);
  const headingRuns = result.runs[indexOf("T I L X A T")];
  assert.ok(headingRuns.every((run) => run.color === "000000" && run.size === 14 && run.name === "Times New Roman"));
});

test("Ariza va tushuntirish xati labelsiz o'ng blok va to'liq matn bilan yaratiladi", async (t) => {
  const root = fixture(t);
  for (const [type, query, heading] of [
    ["ariza", "Ishga qabul qilish arizasi", "ARIZA"],
    ["tushuntirish", "Kechikish tushuntirish xati", "TUSHUNTIRISH XATI"],
  ]) {
    const operation = wordOperation(root);
    operation.query = query;
    operation.data = {
      ...operation.data,
      document_type: type,
      sender: "Ozodbek Karimov, 2-kurs talabasi",
      sender_address: "Toshkent viloyati, Zangiota tumani, Qipchoq MFY, Navoiy ko'chasi, 12-uy",
      recipient: "Ahmadjon Aliyev, kafedra mudiri",
      reason: "o'qish davomida ta'til olish",
      explanation: "Tadbirkorlik faoliyati bilan bog'liq sabablar tufayli dars qoldirilgan.",
      title: "Noto'g'ri sarlavha",
      date: "01.01.2000",
    };
    const result = inspect(await officeAgent.createSmartOfficeFile(operation), "word");
    const titleIndex = result.layout.findIndex((paragraph) => paragraph.text === heading);
    assert.equal(result.title, heading);
    assert.equal(result.layout[titleIndex].alignment, 1);
    assert.deepEqual(result.layout.slice(0, 3).map((paragraph) => paragraph.text), [
      "Ahmadjon Aliyev, kafedra mudiri",
      "Ozodbek Karimov, 2-kurs talabasi",
      "Toshkent viloyati, Zangiota tumani, Qipchoq MFY, Navoiy ko'chasi, 12-uy",
    ]);
    for (const paragraph of result.layout.slice(0, 3)) {
      assert.equal(paragraph.alignment, 0);
      assert.ok(Math.abs(paragraph.right_indent - 8) < 0.001);
    }
    assert.ok(!result.paragraphs.some((paragraph) => /Kimga:|Kimdan:|Mavzu:|Hurmatli|Kvant AI/i.test(paragraph)));
    assert.ok(!result.paragraphs.includes("01.01.2000"));
    assert.ok(result.paragraphs.some((paragraph) => paragraph.includes("Zangiota tumani, Qipchoq MFY")));
    assert.ok(result.paragraphs.some((paragraph) => paragraph.includes("o'qish davomida ta'til olish")));
    if (type === "ariza") {
      assert.ok(result.paragraphs.some((paragraph) => /mening iltimosimni ijobiy hal etishingizni so'rayman/.test(paragraph)));
    } else {
      assert.ok(result.paragraphs.some((paragraph) => paragraph.includes("Tadbirkorlik faoliyati")));
    }
  }
});

test("Arizaning to'rt javobi qo'shimcha matn so'ramasdan to'liq hujjat yaratadi", async (t) => {
  const root = fixture(t);
  const operation = wordOperation(root);
  operation.query = "Ariza";
  operation.data = {
    document_type: "ariza",
    sender: "Ozodbek Karimov, 2-kurs talabasi",
    sender_address: "Toshkent viloyati, Zangiota tumani, Qipchoq MFY, Navoiy ko'chasi, 12-uy",
    recipient: "Ahmadjon Aliyev, kafedra mudiri",
    reason: "Ta'til olish uchun ariza.",
  };
  const result = inspect(await officeAgent.createSmartOfficeFile(operation), "word");

  assert.equal(result.title, "ARIZA");
  assert.ok(result.paragraphs.some((paragraph) => paragraph.includes("quyidagi maqsad bilan yuboraman: Ta'til olish uchun ariza.")));
  assert.ok(result.paragraphs.some((paragraph) => paragraph.includes("ijobiy hal etishingizni so'rayman")));
  assert.ok(!result.paragraphs.some((paragraph) => /Mavzu:|Hurmatli|Kvant AI/i.test(paragraph)));
});

test("Word mualliflik belgisi hech qachon bo'lmaydi", async (t) => {
  const root = fixture(t);
  const operation = wordOperation(root);
  operation.data.branding = true;
  const result = inspect(await officeAgent.createSmartOfficeFile(operation), "word");

  assert.equal(result.footer, "");
  assert.equal(result.author, "O'rolboy Jumanazarov");
  assert.ok(!result.paragraphs.some((paragraph) => paragraph.includes("Kvant AI")));
});

test("Excel jadvaliga haqiqiy SUM, AVERAGE va IF formulalari qo'shiladi", async (t) => {
  const root = fixture(t);
  const target = await officeAgent.createSmartOfficeFile({
    type: "create_file",
    app: "excel",
    query: "Mahsulotlar",
    directory: root,
    data: {
      title: "Mahsulotlar hisoboti",
      headers: ["Mahsulot", "Soni", "Narx", "Jami", "Holat"],
      rows: [["Olma", 2, 12000], ["Banan", 3, 15000]],
      formulas: [
        { cell: "D5", formula: "=B5*C5" },
        { cell: "D6", formula: "=B6*C6" },
        { cell: "E5", formula: '=IF(B5>0,"Bor","Yo‘q")' },
      ],
    },
  });
  const result = inspect(target, "excel");

  assert.equal(result.title, "Mahsulotlar hisoboti");
  assert.equal(result.creator, null);
  assert.deepEqual(result.headers, ["Mahsulot", "Soni", "Narx", "Jami", "Holat"]);
  assert.equal(result.formulas.D5, "=B5*C5");
  assert.equal(result.formulas.E5, '=IF(B5>0,"Bor","Yo‘q")');
  assert.equal(result.formulas.B8, "=SUM(B5:B6)");
  assert.equal(result.formulas.B9, "=AVERAGE(B5:B6)");
  assert.equal(result.freeze, "A5");
});

test("PowerPoint dizayni va to'rt asosiy bo'limi yaratiladi", async (t) => {
  const root = fixture(t);
  const target = await officeAgent.createSmartOfficeFile({
    type: "create_file",
    app: "powerpoint",
    query: "Sun'iy intellekt",
    directory: root,
    data: {
      topic: "Sun'iy intellekt",
      subtitle: "Texnologiya va amaliy qo'llanish",
      theme: "navy",
      slides: [
        { section: "Kirish", title: "AI nima?", bullets: ["Ma'lumotlarni o'rganuvchi tizimlar"] },
        { section: "Asosiy qism", title: "Texnologiya", bullets: ["Mashina o'rganishi", "Tabiiy tilni qayta ishlash"] },
        { section: "Faktlar", title: "Muhim faktlar", bullets: ["Ma'lumot sifati muhim"] },
        { section: "Xulosa", title: "Xulosa", bullets: ["Mas'uliyatli foydalanish"] },
      ],
    },
  });
  const result = inspect(target, "powerpoint");
  const allText = result.slides.join("\n");

  assert.equal(result.title, "Sun'iy intellekt");
  assert.equal(result.author, "");
  assert.equal(result.slides.length, 5);
  assert.equal(result.watermarks.length, 5);
  for (const watermark of result.watermarks) {
    assert.equal(watermark.size, 4);
    assert.ok(watermark.left >= 11);
    assert.ok(watermark.top >= 7);
  }
  for (const section of ["KIRISH", "ASOSIY QISM", "FAKTLAR", "XULOSA"]) {
    assert.match(allText, new RegExp(section));
  }
  assert.match(allText, /Mashina o'rganishi/);
  assert.doesNotMatch(allText, /KVANT AI\s+•\s+TAQDIMOT/);
});

test("PowerPoint mualliflik belgisi so'ralsa watermark va meta ma'lumotdan olib tashlanadi", async (t) => {
  const root = fixture(t);
  const target = await officeAgent.createSmartOfficeFile({
    type: "create_file",
    app: "powerpoint",
    query: "Watermarksiz taqdimot",
    directory: root,
    data: {
      topic: "Watermarksiz taqdimot",
      branding: false,
      slides: [{ section: "Kirish", title: "Kirish", bullets: ["Mavzu"] }],
    },
  });
  const result = inspect(target, "powerpoint");

  assert.equal(result.author, "");
  assert.deepEqual(result.watermarks, []);
  assert.ok(!result.slides.join("\n").includes("Kvant AI"));
});

test("Excel mualliflik meta ma'lumoti so'ralsa Kvant AI belgisini olib tashlaydi", async (t) => {
  const root = fixture(t);
  const target = await officeAgent.createSmartOfficeFile({
    type: "create_file",
    app: "excel",
    query: "Watermarksiz jadval",
    directory: root,
    data: {
      title: "Watermarksiz jadval",
      headers: ["Mahsulot", "Soni"],
      rows: [["Olma", 2]],
      branding: false,
    },
  });
  const result = inspect(target, "excel");

  assert.equal(result.creator, null);
});

test("Smart Office mavjud fayl ustidan yozmaydi", async (t) => {
  const root = fixture(t);
  const operation = wordOperation(root);
  const target = await officeAgent.createSmartOfficeFile(operation);
  const original = fs.readFileSync(target);

  await assert.rejects(officeAgent.createSmartOfficeFile(operation), /allaqachon mavjud/);
  assert.deepEqual(fs.readFileSync(target), original);
});

test("Xavfsiz bo'lmagan Excel formulasi rad etiladi va bo'sh fayl qoldirilmaydi", async (t) => {
  const root = fixture(t);
  await assert.rejects(officeAgent.createSmartOfficeFile({
    type: "create_file",
    app: "excel",
    query: "Xavfli",
    directory: root,
    data: {
      title: "Xavfli formula",
      headers: ["A", "B"],
      rows: [[1, 2]],
      formulas: [{ cell: "C5", formula: '=HYPERLINK("bad","x")' }],
    },
  }), /formulasi|funksiyasi/);
  assert.deepEqual(fs.readdirSync(root), []);
});

test("Yetishmayotgan Office ma'lumotlari aniqlanadi", () => {
  const result = officeAgent.validateOfficeRequest({
    type: "create_file",
    app: "word",
    query: "Tilxat",
    data: { document_type: "letter", sender: "O'rolboy" },
  });

  assert.equal(result.complete, false);
  assert.deepEqual(result.missing, ["recipient", "reason"]);
  assert.match(result.question, /Kimga yozyapsiz/);
  assert.doesNotMatch(result.question, /matn|asosiy matn|Kimdan/);
});

test("Ariza savollari ketma-ket beriladi va to'liq manzil talab qilinadi", () => {
  const data = { document_type: "ariza" };
  const expected = [
    ["recipient", "Arizani kimga yubormoqchisiz"],
    ["sender", "Ariza beruvchining F.I.Sh."],
    ["sender_address", "doimiy yashash manzili"],
    ["reason", "Arizaning aniq sababi"],
  ];
  for (const [field, question] of expected) {
    const item = officeAgent.formalWordQuestionItem(data);
    assert.equal(item.field, field);
    assert.match(item.text, new RegExp(question));
    assert.match(officeAgent.formalWordQuestion(data), new RegExp(question));
    data[field] = "To'ldirildi";
  }

  assert.equal(officeAgent.formalWordQuestionItem(data), null);
  assert.equal(officeAgent.formalWordQuestion(data), "");
  assert.equal(officeAgent.validateOfficeRequest({
    type: "create_file",
    app: "word",
    query: "Ariza",
    data,
  }).complete, true);
  assert.deepEqual(officeAgent.missingOfficeData("word", {
    document_type: "ariza",
    organization: "Universitet",
  }), ["recipient", "sender", "sender_address", "reason"]);
});

test("Tilxat savollari summa, buyum va muddatni ham ketma-ket oladi", () => {
  const data = { document_type: "tilxat" };
  const expected = [
    ["recipient", "Tilxat kimga yoki qaysi tashkilotga"],
    ["sender", "Tilxat beruvchining F.I.Sh."],
    ["sender_details", "yashash manzili, ish joyi va lavozimi"],
    ["reason", "qanday majburiyat yoki holat"],
    ["amount_or_item", "Qancha summa yoki qaysi buyum"],
    ["deadline", "qaysi sana yoki muddatgacha"],
  ];
  for (const [field, question] of expected) {
    assert.match(officeAgent.formalWordQuestion(data), new RegExp(question));
    data[field] = "To'ldirildi";
  }

  assert.equal(officeAgent.formalWordQuestion(data), "");
  assert.equal(officeAgent.validateOfficeRequest({
    type: "create_file",
    app: "word",
    query: "Tilxat",
    data,
  }).complete, true);
});
