const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const computer = require("../computer");

const NOT_FOUND = "Bunday nomdagi papka yoki fayl kompyuterdan topilmadi";

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "kvant-computer-test-"));
  const nodeDirectory = path.join(root, "Desktop", "node");
  fs.mkdirSync(nodeDirectory, { recursive: true });
  fs.mkdirSync(path.join(root, "Documents"), { recursive: true });
  fs.writeFileSync(path.join(nodeDirectory, "style.css"), "body { color: red; }\n");
  fs.writeFileSync(path.join(nodeDirectory, "package.json"), '{"name":"demo","private":true}');
  fs.writeFileSync(path.join(root, "Documents", "report.docx"), Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00]));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return { root, nodeDirectory };
}

test("node ichidagi JSON fayl topiladi", async (t) => {
  const { root } = fixture(t);
  const files = await computer.searchFiles({
    query: "node json",
    extensions: [".json"],
    roots: [root],
    includeDrives: false,
    limit: 10,
  });

  assert.equal(files.length, 1);
  assert.equal(files[0].name, "package.json");
  assert.match(files[0].path, /Desktop[\\/]node[\\/]package\.json$/);
});

test("aniq papkadagi CSS fayli topiladi va o'qiladi", async (t) => {
  const { root, nodeDirectory } = fixture(t);
  const files = await computer.searchFiles({
    query: "style.css",
    directory: nodeDirectory,
    roots: [root],
    includeDrives: false,
  });
  assert.equal(files.length, 1);

  const content = await computer.readFile("style.css", nodeDirectory);
  assert.match(content, /style\.css/);
  assert.match(content, /body \{ color: red; \}/);
});

test("JSON matni formatlanib chat uchun tayyorlanadi", async (t) => {
  const { nodeDirectory } = fixture(t);
  const content = await computer.readFile("package.json", nodeDirectory);
  assert.match(content, /```json/);
  assert.match(content, /"private": true/);
});

test("ikkilik fayl matn sifatida o'qilmaydi", async (t) => {
  const { root } = fixture(t);
  await assert.rejects(computer.readFile("report.docx", root), /matn/);
});

test("UNC yo'l va shell dasturlari bloklanadi", async () => {
  await assert.rejects(computer.searchFiles({ query: "x", directory: "\\\\server\\share" }), /UNC/);
  await assert.rejects(computer.openPath("\\\\server\\share\\file.txt"), /UNC/);
  await assert.rejects(computer.openApplication("cmd.exe"), /bevosita/);
  await assert.rejects(computer.openApplication("powershell.exe"), /bevosita/);
  await assert.rejects(computer.openApplication("powershell"), /bevosita/);
  if (process.env.ComSpec) {
    await assert.rejects(computer.openPath(process.env.ComSpec), /bevosita/);
  }
});

test("bir nechta operatsiya ketma-ket bajariladi va xatolar ajratiladi", async (t) => {
  const { root, nodeDirectory } = fixture(t);
  const result = await computer.executeOperations([
    { type: "find_files", query: "node json", directory: root, extensions: [".json"], limit: 5 },
    { type: "read_file", query: "package.json", directory: nodeDirectory },
    { type: "open_file", query: "yo'q.json", directory: nodeDirectory, app: "VS Code" },
  ]);

  assert.match(result, /package\.json/);
  assert.match(result, /"private": true/);
  assert.equal(result.split("\n\n").at(-1), NOT_FOUND);
});

test("mavjud fayl va papka tekshiruvlari o'z holatida ishlaydi", async (t) => {
  const { root, nodeDirectory } = fixture(t);
  const desktop = path.join(root, "Desktop");

  assert.equal(await computer.resolveFilePath("style.css", nodeDirectory), path.join(nodeDirectory, "style.css"));
  assert.equal(await computer.resolveFolderPath("node", desktop), nodeDirectory);
  assert.equal(await computer.resolveFolderPath(nodeDirectory), nodeDirectory);
});

test("mavjud bo'lmagan fayl ochilmaydi va yaratilmaydi", async (t) => {
  const { root } = fixture(t);
  const missing = path.join(root, "Documents", "yaratilmasligi-kerak.css");

  await assert.rejects(computer.openFile(missing), (error) => error.message === NOT_FOUND);
  await assert.rejects(computer.openPath(missing), (error) => error.message === NOT_FOUND);
  assert.equal(await computer.executeOperations([{ type: "open_file", query: missing }]), NOT_FOUND);
  assert.equal(fs.existsSync(missing), false);
});

test("mavjud bo'lmagan papka ochilmaydi va yaratilmaydi", async (t) => {
  const { root } = fixture(t);
  const missing = path.join(root, "Documents", "yaratilmasligi-kerak-papka");

  await assert.rejects(computer.openFolder(missing), (error) => error.message === NOT_FOUND);
  assert.equal(await computer.executeOperations([{ type: "open_folder", query: missing, app: "VS Code" }]), NOT_FOUND);
  assert.equal(fs.existsSync(missing), false);
});

test("dastur argumentidagi mavjud bo'lmagan yo'l ochishdan oldin to'xtatiladi", async (t) => {
  const { root } = fixture(t);
  const missing = path.join(root, "Documents", "yangi-bo'sh-fayl.txt");

  await assert.rejects(computer.openApplication("VS Code", { args: [missing] }), (error) => error.message === NOT_FOUND);
  assert.equal(fs.existsSync(missing), false);
});

test("bo'sh qidiruv va mavjud bo'lmagan papka aynan bir xil xabar beradi", async (t) => {
  const { root } = fixture(t);
  const missingDirectory = path.join(root, "Documents", "yo'q-papka");

  assert.equal(await computer.executeOperation({
    type: "find_files",
    query: "hech-qachon-mavjud-bo'lmagan-nom-74921",
    roots: [root],
    includeDrives: false,
  }), NOT_FOUND);
  await assert.rejects(computer.searchFiles({ query: "x", directory: missingDirectory }), (error) => error.message === NOT_FOUND);
});

test("noma'lum operatsiya xato qaytaradi", async () => {
  await assert.rejects(computer.executeOperation({ type: "delete_file", query: "x" }), /Qo'llab-quvvatlanmaydigan/);
});

function fakeHome(t, root) {
  const original = os.homedir;
  os.homedir = () => root;
  t.after(() => {
    os.homedir = original;
  });
}

test("Desktop ichidagi yangi papka avtomatik yaratilib, fayl shu yerga saqlanadi", async (t) => {
  const { root } = fixture(t);
  fakeHome(t, root);

  const result = await computer.createFile("hisobot.csv", "Desktop\\Kvant hisobotlari", null, "", false);
  const target = path.join(root, "Desktop", "Kvant hisobotlari", "hisobot.csv");
  assert.match(result, /Yaratildi:/);
  assert.equal(fs.existsSync(target), true);
  assert.equal(fs.statSync(path.dirname(target)).isDirectory(), true);
});

test("Desktop ichida ichma-ich papka yo'li ham xavfsiz yaratiladi", async (t) => {
  const { root } = fixture(t);
  fakeHome(t, root);

  await computer.createFolder("Loyiha\\hujjatlar", "Desktop", null, false);
  assert.equal(fs.existsSync(path.join(root, "Desktop", "Loyiha", "hujjatlar")), true);
});

test("Desktop tashqarisida va traversal yo'lida papka avtomatik yaratilmaydi", async (t) => {
  const { root } = fixture(t);
  fakeHome(t, root);
  const outside = path.join(root, "Outside", "papka");

  await assert.rejects(
    computer.createFile("x.csv", "Desktop\\..\\Outside\\papka", null, "", false),
    /xavfsiz emas|xavfsiz bo'lmagan/,
  );
  assert.equal(fs.existsSync(outside), false);

  await assert.rejects(
    computer.createFile("x.csv", outside, null, "", false),
    /mavjud papkani ko'rsating/,
  );
  assert.equal(fs.existsSync(outside), false);
  await assert.rejects(computer.createFolder("\\\\server\\share\\papka", "Desktop", null, false), /UNC/);
});

test("yangi papka nomli ochish oddiy mavjud papka ochishini yaratib yubormaydi", async (t) => {
  const { root } = fixture(t);
  fakeHome(t, root);
  const missing = path.join(root, "Desktop", "mavjud-emas");

  await assert.rejects(computer.openFolder(missing), (error) => error.message === NOT_FOUND);
  assert.equal(fs.existsSync(missing), false);

  const request = computer.extractDesktopFolderRequest("Desktop'da Yangi hisobotlar nomli papka och va ichida fayl yarat");
  assert.equal(request.name, "Yangi hisobotlar");
  assert.equal(request.open, true);
  assert.equal(computer.extractDesktopFolderRequest("Desktop'da node papkasini och"), null);
  assert.equal(computer.extractDesktopFolderRequest("Desktop\\node papkasini och"), null);
});
