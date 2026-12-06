const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const officeFiles = require("../office-files");
const computer = require("../computer");
const apps = require("../apps");

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "kvant-office-test-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

function readZip(buffer) {
  assert.equal(buffer.readUInt32LE(buffer.length - 22), 0x06054b50);
  const count = buffer.readUInt16LE(buffer.length - 14);
  let cursor = buffer.readUInt32LE(buffer.length - 6);
  const entries = new Map();
  for (let index = 0; index < count; index += 1) {
    assert.equal(buffer.readUInt32LE(cursor), 0x02014b50);
    const size = buffer.readUInt32LE(cursor + 20);
    const nameLength = buffer.readUInt16LE(cursor + 28);
    const extraLength = buffer.readUInt16LE(cursor + 30);
    const commentLength = buffer.readUInt16LE(cursor + 32);
    const localOffset = buffer.readUInt32LE(cursor + 42);
    const name = buffer.subarray(cursor + 46, cursor + 46 + nameLength).toString("utf8");
    assert.equal(buffer.readUInt32LE(localOffset), 0x04034b50);
    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    entries.set(name, buffer.subarray(dataStart, dataStart + size).toString("utf8"));
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

test("Word, Excel va PowerPoint uchun yaroqli bo'sh OOXML fayllar yaratiladi", async (t) => {
  const root = fixture(t);
  const cases = [
    ["word", "Test", ".docx", "word/document.xml", "<w:document"],
    ["excel", "Buxgalteriya", ".xlsx", "xl/workbook.xml", "<workbook"],
    ["powerpoint", "Taqdimot", ".pptx", "ppt/presentation.xml", "<p:presentation"],
  ];

  for (const [app, name, extension, mainPart, marker] of cases) {
    const target = await officeFiles.createOfficeFile({ name, app, directory: root });
    assert.equal(target, path.join(root, `${name}${extension}`));
    const entries = readZip(fs.readFileSync(target));
    assert.ok(entries.has("[Content_Types].xml"));
    assert.ok(entries.has("_rels/.rels"));
    assert.match(entries.get(mainPart), new RegExp(marker));
    if (app === "excel") assert.ok(entries.has("xl/worksheets/sheet1.xml"));
    if (app === "powerpoint") {
      assert.ok(entries.has("ppt/slides/slide1.xml"));
      assert.ok(entries.has("ppt/slideMasters/slideMaster1.xml"));
      assert.ok(entries.has("ppt/theme/theme1.xml"));
    }
  }
});

test("create_file operatsiyasi faylni aniq papkaga saqlaydi va ochilishini o'chirib sinash mumkin", async (t) => {
  const root = fixture(t);
  const result = await computer.executeOperation({
    type: "create_file",
    query: "Hisobot",
    directory: root,
    app: "word",
    open: false,
    data: {
      document_type: "report",
      title: "Loyiha hisoboti",
      body: "Loyiha bo'yicha bajarilgan ishlar va natijalar.",
    },
  });

  const target = path.join(root, "Hisobot.docx");
  assert.equal(result, `Yaratildi: ${target}`);
  assert.ok(fs.statSync(target).isFile());
  assert.ok(fs.statSync(target).size > 10_000);
  assert.deepEqual(fs.readFileSync(target).subarray(0, 2), Buffer.from([0x50, 0x4b]));
});

test("Yaratilgan fayl tanlangan Office ilovasiga avtomatik uzatiladi", async (t) => {
  const root = fixture(t);
  const originalFindApplication = apps.findApplication;
  const originalLaunch = apps.launch;
  const launches = [];
  apps.findApplication = (key) => key === "word" ? "C:\\Office\\WINWORD.EXE" : originalFindApplication(key);
  apps.launch = async (target) => launches.push(target);
  t.after(() => {
    apps.findApplication = originalFindApplication;
    apps.launch = originalLaunch;
  });

  const result = await computer.executeOperation({
    type: "create_file",
    query: "Avtomatik",
    directory: root,
    app: "word",
    data: {
      document_type: "report",
      title: "Avtomatik hisobot",
      body: "Bu hujjat avtomatik ochish sinovi uchun tayyorlangan.",
    },
  });

  const target = path.join(root, "Avtomatik.docx");
  assert.equal(result, `Yaratildi va ochildi: ${target}`);
  assert.equal(launches.length, 1);
  assert.deepEqual(launches[0].args, [target]);
});

test("Fayl nomidagi kengaytma va Publisher formati aniqlanadi", async (t) => {
  const root = fixture(t);
  const target = await officeFiles.createOfficeFile({ name: "Hisobot.docx", directory: root });
  assert.equal(target, path.join(root, "Hisobot.docx"));
  assert.equal(officeFiles.resolveOfficeFormat("publisher", "", "Nashr").extension, ".pub");
  assert.equal(apps.resolveApplicationKey("Microsoft Publisher"), "publisher");
});

test("Mavjud fayl ustidan yozilmaydi", async (t) => {
  const root = fixture(t);
  const target = await officeFiles.createOfficeFile({ name: "Test", app: "word", directory: root });
  const original = fs.readFileSync(target);

  await assert.rejects(
    officeFiles.createOfficeFile({ name: "Test", app: "word", directory: root }),
    /allaqachon mavjud/,
  );
  assert.deepEqual(fs.readFileSync(target), original);
});

test("Xavfli nom, mos kelmaydigan format va noaniq format rad etiladi", async (t) => {
  const root = fixture(t);
  await assert.rejects(officeFiles.createOfficeFile({ name: "../Test", app: "word", directory: root }), /nomi noto'g'ri/);
  await assert.rejects(officeFiles.createOfficeFile({ name: "Test", app: "word", extension: ".xlsx", directory: root }), /mos emas/);
  await assert.rejects(officeFiles.createOfficeFile({ name: "Test", directory: root }), /aniqlashtiring/);
  assert.deepEqual(fs.readdirSync(root), []);
});

test("Mavjud bo'lmagan papka yaratilmaydi", async (t) => {
  const root = fixture(t);
  const missing = path.join(root, "yangi-papka");
  await assert.rejects(officeFiles.createOfficeFile({ name: "Test", app: "excel", directory: missing }), /mavjud papka/);
  assert.equal(fs.existsSync(missing), false);
});

test("Smart Office ma'lumotlari to'liq bo'lmasa fayl yaratilmaydi", async (t) => {
  const root = fixture(t);
  await assert.rejects(computer.executeOperation({
    type: "create_file",
    query: "Tilxat",
    directory: root,
    app: "word",
    open: false,
    data: { document_type: "letter", sender: "O'rolboy" },
  }), /Kimga yozyapsiz/i);
  assert.deepEqual(fs.readdirSync(root), []);
});
