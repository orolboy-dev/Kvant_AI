const test = require("node:test");
const assert = require("node:assert/strict");
const { parseDecision, SYSTEM_PROMPT } = require("../ai");

test("Tanishuv faqat bevosita yaratuvchi savollarida ishlatiladi", () => {
  assert.match(SYSTEM_PROMPT, /FAQAT foydalanuvchi to'g'ridan-to'g'ri/);
  assert.match(SYSTEM_PROMPT, /"Yaratuvching kim\?"/);
  assert.match(SYSTEM_PROMPT, /"Kim yasagan\?"/);
  assert.match(SYSTEM_PROMPT, /Boshqa savol va buyruqlarga o'zingni yoki yaratuvchingni avtomatik tanishtirma/);
  assert.doesNotMatch(SYSTEM_PROMPT, /har doim "Meni Jumanazarov O'rolboy yaratgan"/);
});

test("Gemini computer rejasini operations bilan qaytaradi", () => {
  const decision = parseDecision(JSON.stringify({
    action: "computer",
    operations: [{
      type: "browser",
      browser: "chrome",
      profile: "O'rol",
      action: "play_first",
      site: "youtube",
      query: "o'zbekcha qo'shiq",
    }],
    reply: "Ochildi.",
  }));

  assert.equal(decision.action, "computer");
  assert.deepEqual(decision.operations, [{
    type: "browser",
    browser: "chrome",
    profile: "O'rol",
    action: "play_first",
    site: "youtube",
    query: "o'zbekcha qo'shiq",
  }]);
});

test("Fayl operatsiyalari kengaytma va limit cheklovlarini saqlaydi", () => {
  const decision = parseDecision(`{
    "action": "computer",
    "operations": [
      {"type":"find_files","query":"node json","directory":"Desktop","extensions":[".json",".JSON",".css"],"limit":999,"includeDirectories":true},
      {"type":"read_file","query":"package.json","directory":"Desktop/node"}
    ],
    "reply": "Topildi."
  }`);

  assert.equal(decision.operations.length, 2);
  assert.deepEqual(decision.operations[0].extensions, [".json", ".css"]);
  assert.equal(decision.operations[0].limit, 30);
  assert.equal(decision.operations[0].includeDirectories, true);
  assert.equal(decision.operations[1].type, "read_file");
});

test("create_file va aniq Desktop papkasi uchun create_folder qabul qilinadi", () => {
  const decision = parseDecision(JSON.stringify({
    action: "computer",
    operations: [
      { type: "create_folder", query: "yangi papka", directory: "Desktop", open: true },
      { type: "open_folder", query: "node", app: "VS Code" },
      { type: "create_file", query: "Test", directory: "Desktop/yangi papka", app: "word", open: true },
    ],
  }));

  assert.deepEqual(decision.operations, [
    { type: "create_folder", query: "yangi papka", directory: "Desktop", open: true },
    { type: "open_folder", query: "node", app: "VS Code" },
    { type: "create_file", query: "Test", directory: "Desktop/yangi papka", app: "word", open: true },
  ]);
  assert.match(SYSTEM_PROMPT, /type="create_folder"/);
  assert.match(SYSTEM_PROMPT, /barcha create_file operatsiyalarining directory maydoni shu yangi papka bo'lsin/);
  assert.equal(parseDecision(JSON.stringify({
    action: "computer",
    operations: [{ type: "create_file", query: "Test", directory: "Desktop", app: "word" }],
  })).operations.length, 1);
});

test("Ofis formati noaniq bo'lsa alohida kutish holati saqlanadi", () => {
  const decision = parseDecision(JSON.stringify({
    action: "ask_user",
    asked_for: "office_format",
    reply: "Qaysi ofis dastur yoki format kerak?",
  }));

  assert.equal(decision.action, "ask_user");
  assert.equal(decision.askedFor, "office_format");
});

test("Noma'lum operatsiya va xavfli argumentlar filtrlanadi", () => {
  const decision = parseDecision(JSON.stringify({
    action: "computer",
    operations: [
      { type: "delete_files", query: "C:\\Windows" },
      { type: "open_app", app: "PowerShell.exe", args: ["-Command\nRemove-Item"] },
      { type: "open_app", app: "Photoshop", args: ["C:\\Users\\User\\Pictures\\design.psd"] },
    ],
  }));

  assert.equal(decision.operations.length, 1);
  assert.equal(decision.operations[0].app, "Photoshop");
  assert.deepEqual(decision.operations[0].args, ["C:\\Users\\User\\Pictures\\design.psd"]);
});

test("Shartli Telegram xabari tayyorlangan action saqlanadi", () => {
  const decision = parseDecision(JSON.stringify({
    action: "send_message",
    recipient: "Iroda",
    message: "Kechikishim uchun uzr, tez orada yetib boraman.",
  }));

  assert.equal(decision.action, "send_message");
  assert.equal(decision.recipient, "Iroda");
  assert.match(decision.message, /uzr/);
});

test("Smart Office ma'lumotlari va formulas parse qilinadi", () => {
  const decision = parseDecision(JSON.stringify({
    action: "computer",
    operations: [{
      type: "create_file",
      app: "excel",
      query: "Mahsulotlar",
      directory: "Desktop",
      data: {
        title: "Mahsulotlar hisoboti",
        headers: ["Mahsulot", "Soni", "Narx", "Jami"],
        rows: [["Olma", 2, 12000]],
        formulas: [{ cell: "D5", formula: "=B5*C5" }],
      },
    }],
  }));

  assert.equal(decision.operations[0].data.title, "Mahsulotlar hisoboti");
  assert.deepEqual(decision.operations[0].data.rows, [["Olma", 2, 12000]]);
  assert.deepEqual(decision.operations[0].data.formulas, [{ cell: "D5", formula: "=B5*C5" }]);
});

test("Office aniqlashtirish savoli va draft saqlanadi", () => {
  const decision = parseDecision(JSON.stringify({
    action: "ask_user",
    asked_for: "office_details",
    office_draft: {
      app: "word",
      query: "Tilxat",
      directory: "Desktop",
      data: { document_type: "letter", sender: "O'rolboy" },
    },
    reply: "Kimga va nima sababdan yoziladi?",
  }));

  assert.equal(decision.action, "ask_user");
  assert.equal(decision.askedFor, "office_details");
  assert.equal(decision.officeDraft.app, "word");
  assert.equal(decision.officeDraft.data.sender, "O'rolboy");
});

test("Smart Office prompti fayl yaratishdan oldin ma'lumot so'rashni talab qiladi", () => {
  assert.match(SYSTEM_PROMPT, /asked_for="office_details"/);
  assert.match(SYSTEM_PROMPT, /HECh QANDAY fayl yaratma|HECH QANDAY fayl yaratma/);
  assert.match(SYSTEM_PROMPT, /Kirish, Asosiy qism, Faktlar, Xulosa/);
  assert.match(SYSTEM_PROMPT, /=SUM\(\), =AVERAGE\(\), =IF\(\)/);
  assert.match(SYSTEM_PROMPT, /ma'lumotlar 5-qatordan boshlanadi/);
  assert.match(SYSTEM_PROMPT, /Excel faylini FAQAT foydalanuvchi joriy so'rovda aniq/);
  assert.match(SYSTEM_PROMPT, /HAR BIR JAVOBDA FAQAT BITTASI ketma-ket so'ra/);
  assert.match(SYSTEM_PROMPT, /Ariza tartibi: recipient, sender, sender_address, reason/);
  assert.match(SYSTEM_PROMPT, /Tilxat tartibi: recipient, sender, sender_details, reason, amount_or_item, deadline/);
  assert.match(SYSTEM_PROMPT, /"Kimga:" yoki "Kimdan:" degan yorliqlar HECH QACHON bo'lmasin/);
  assert.match(SYSTEM_PROMPT, /T I L X A T/);
  assert.match(SYSTEM_PROMPT, /hatto AI ma'lumotlarni to'liq ko'rsa ham/);
  assert.match(SYSTEM_PROMPT, /branding=false/);
  assert.match(SYSTEM_PROMPT, /Word va Excel fayllarida Kvant AI footer, muallif yoki boshqa mualliflik belgisi HECH QACHON bo'lmasin/);
  assert.match(SYSTEM_PROMPT, /4 punktlik, deyarli ko'rinmaydigan xira matn/);
  assert.match(SYSTEM_PROMPT, /action=office_generate/);
  assert.match(SYSTEM_PROMPT, /FAQAT 25 tagacha to'liq savol/);
  assert.match(SYSTEM_PROMPT, /manba ma'lumotlarni qayta yozma yoki qisqartirma/);
});

test("office_generate va uning 25 talik partlari parse qilinadi", () => {
  const decision = parseDecision(JSON.stringify({
    action: "office_generate",
    office_draft: { app: "word", query: "Testlar", directory: "Desktop", extension: ".docx", data: { title: "Testlar" } },
    generation: {
      topic: "Biologiya",
      target_count: 103,
      batch_start: 26,
      questions: [{ number: 26, question: "Hujayra nima?", options: ["A) Tirik organizm", "B) Hayvon", "C) O'simlik", "D) Mineral"], answer: "A) Tirik organizm" }],
    },
  }));
  assert.equal(decision.action, "office_generate");
  assert.equal(decision.generation.target_count, 103);
  assert.equal(decision.generation.batch_start, 26);
  assert.equal(decision.generation.questions[0].number, 26);
  assert.equal(decision.officeDraft.app, "word");
});

test("Office branding=false va rasmiy hujjat turi parse qilinadi", () => {
  const decision = parseDecision(JSON.stringify({
    action: "computer",
    operations: [{
      type: "create_file",
      app: "word",
      query: "Ariza",
      data: { document_type: "ariza", sender: "Ozod", recipient: "Ahmad", reason: "Ta'til", body: "Ta'til olish uchun ariza.", branding: false },
    }],
  }));

  assert.equal(decision.operations[0].data.document_type, "ariza");
  assert.equal(decision.operations[0].data.branding, false);
});

test("Loyiha tahlili va to'liq fayl rejasi parse qilinadi", () => {
  const decision = parseDecision(JSON.stringify({
    action: "project_plan",
    project_draft: {
      directory: "Desktop\\my-site",
      stack: "Vanilla JS / HTML / CSS",
      summary: "Sahifa, savat holati va mahsulot ma'lumotlari alohida modullarga ajratiladi.",
      changes: [
        { type: "folder", path: "assets" },
        { type: "file", path: "index.html", kind: "page", content: "<!doctype html>\n<main>Salom</main>" },
      ],
    },
    reply: "Rozimisiz?",
  }));

  assert.equal(decision.action, "project_plan");
  assert.equal(decision.projectDraft.directory, "Desktop\\my-site");
  assert.equal(decision.projectDraft.stack, "Vanilla JS / HTML / CSS");
  assert.match(decision.projectDraft.summary, /savat holati/);
  assert.equal(decision.projectDraft.changes.length, 2);
  assert.match(decision.projectDraft.changes[1].content, /Salom/);
});

test("Loyiha prompti tasdiqlashni va Office'dan ajralishni talab qiladi", () => {
  assert.match(SYSTEM_PROMPT, /action=project_analyze/);
  assert.match(SYSTEM_PROMPT, /action=project_plan/);
  assert.match(SYSTEM_PROMPT, /"Rozimisiz\?"/);
  assert.match(SYSTEM_PROMPT, /qayta tahlil qilmaydi/);
  assert.match(SYSTEM_PROMPT, /Word\/Excel\/PowerPoint yaratishiga yo'naltirma/);
  assert.match(SYSTEM_PROMPT, /bo'sh fayl yoki generic shablon qoldirma/);
  assert.match(SYSTEM_PROMPT, /YANGI dinamik arxitektura/);
  assert.match(SYSTEM_PROMPT, /Qattiq shablon ishlatma/);
  assert.match(SYSTEM_PROMPT, /1–50 tagacha/);
  assert.match(SYSTEM_PROMPT, /project_draft\.summary/);
});
