const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const projectAgent = require("../project-agent");

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "kvant-project-agent-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

function write(root, relative, content = "") {
  const target = path.join(root, ...relative.split("/"));
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content);
}

test("React loyihasi skanerlanadi va AI tanlagan aniq yo'llar o'zgartirilmaydi", async (t) => {
  const root = fixture(t);
  write(root, "package.json", JSON.stringify({ dependencies: { react: "^19.0.0", "react-dom": "^19.0.0" } }));
  write(root, "src/App.jsx", "export default function App() {}");
  write(root, "src/components/.gitkeep");
  write(root, "public/index.html", "<div id=\"root\"></div>");
  write(root, "node_modules/react/index.js", "ignored");
  write(root, ".git/config", "ignored");

  const analysis = await projectAgent.scanProject(root);
  assert.equal(analysis.stack, "React");
  assert.equal(analysis.nodeModulesPresent, true);
  assert.equal(analysis.conventions.componentDirectory, "src/components");
  assert.ok(!analysis.files.some((file) => file.includes("node_modules") || file.includes(".git/")));

  const changes = projectAgent.normalizeProjectPlan(analysis, [
    { path: "ProductList.jsx", content: "export default function ProductList() { return null; }" },
    { path: "ProductList.css", content: ".product-list { display: grid; }" },
  ]);
  assert.deepEqual(changes.map((change) => change.path), [
    "ProductList.jsx",
    "ProductList.css",
  ]);
  assert.match(projectAgent.formatPlanConfirmation(analysis, changes), /rozimisiz\?/i);

  const applied = await projectAgent.applyProjectPlan({ directory: root, analysis, changes });
  assert.equal(applied.length, 2);
  assert.match(fs.readFileSync(path.join(root, "ProductList.jsx"), "utf8"), /ProductList/);
  assert.match(fs.readFileSync(path.join(root, "ProductList.css"), "utf8"), /display: grid/);
});

test("TypeScript React loyihasida AI fayl kengaytmasi majburan o'zgartirilmaydi", async (t) => {
  const root = fixture(t);
  write(root, "package.json", JSON.stringify({ dependencies: { react: "1" }, devDependencies: { typescript: "1" } }));
  write(root, "tsconfig.json", "{}");
  write(root, "src/components/App.tsx", "export default function App() {}");

  const analysis = await projectAgent.scanProject(root);
  assert.equal(analysis.stackLabel, "React + TypeScript");
  const [change] = projectAgent.normalizeProjectPlan(analysis, [{ path: "UserCard.js", kind: "component", content: "export const UserCard = () => null;" }]);
  assert.equal(change.path, "UserCard.js");
});

test("Vanilla JS va Python loyihalari uchun universal joylashuv ishlaydi", async (t) => {
  const vanillaRoot = fixture(t);
  write(vanillaRoot, "index.html", "<html></html>");
  write(vanillaRoot, "styles/main.css", "body {}");
  const vanilla = await projectAgent.scanProject(vanillaRoot);
  const vanillaChanges = projectAgent.normalizeProjectPlan(vanilla, [
    { path: "Alert.js", kind: "component", content: "export function Alert() {}" },
    { path: "theme.css", content: ":root { color-scheme: dark; }" },
  ]);
  assert.deepEqual(vanillaChanges.map((change) => change.path), ["Alert.js", "theme.css"]);

  const pythonRoot = fixture(t);
  write(pythonRoot, "pyproject.toml", "[project]\nname='demo'");
  write(pythonRoot, "mypackage/__init__.py");
  const python = await projectAgent.scanProject(pythonRoot);
  const [pythonChange] = projectAgent.normalizeProjectPlan(python, [{ path: "utils.py", content: "def answer():\n    return 42\n" }]);
  assert.equal(pythonChange.path, "utils.py");
});

test("Traversal, xavfli kengaytma va mavjud fayl ustidan yozish bloklanadi", async (t) => {
  const root = fixture(t);
  write(root, "existing.js", "original");
  const analysis = await projectAgent.scanProject(root);

  assert.throws(() => projectAgent.normalizeProjectPlan(analysis, [{ path: "../outside.js", content: "bad" }]), /tashqarisiga|nisbiy/);
  assert.throws(() => projectAgent.normalizeProjectPlan(analysis, [{ path: "tool.exe", content: "bad" }]), /kengaytmasi/);
  await assert.rejects(projectAgent.applyProjectPlan({
    directory: root,
    analysis,
    changes: [{ path: "existing.js", content: "changed" }],
  }), /allaqachon mavjud/);
  assert.equal(fs.readFileSync(path.join(root, "existing.js"), "utf8"), "original");
});

test("Rejadagi keyingi xato yangi yaratilgan faylni rollback qiladi", async (t) => {
  const root = fixture(t);
  write(root, "existing.js", "original");
  const analysis = await projectAgent.scanProject(root);

  await assert.rejects(projectAgent.applyProjectPlan({
    directory: root,
    analysis,
    changes: [
      { path: "new.js", content: "new" },
      { path: "existing.js", content: "changed" },
    ],
  }), /allaqachon mavjud/);
  assert.equal(fs.existsSync(path.join(root, "new.js")), false);
  assert.equal(fs.readFileSync(path.join(root, "existing.js"), "utf8"), "original");
});

test("Tasdiqlangan reja papka va universal matn fayllarini yaratadi", async (t) => {
  const root = fixture(t);
  const analysis = await projectAgent.scanProject(root);
  const changes = [
    { type: "folder", path: "scripts" },
    { path: "scripts/task.py", content: "print('ready')\n" },
    { path: "notes.md", content: "# Notes\n" },
  ];

  await projectAgent.applyProjectPlan({ directory: root, analysis, changes });
  assert.ok(fs.statSync(path.join(root, "scripts")).isDirectory());
  assert.equal(fs.readFileSync(path.join(root, "scripts", "task.py"), "utf8"), "print('ready')\n");
  assert.equal(fs.readFileSync(path.join(root, "notes.md"), "utf8"), "# Notes\n");
});

test("Yangi Desktop loyihasi tasdiqdan keyin haqiqiy papka va bo'sh bo'lmagan fayllar yaratadi", async (t) => {
  const parent = fixture(t);
  const directory = path.join(parent, "my-site");
  const analysis = await projectAgent.analyzeProjectTarget(directory, "Vanilla JS / HTML / CSS");
  assert.equal(analysis.exists, false);
  assert.equal(fs.existsSync(directory), false);
  const changes = projectAgent.normalizeProjectPlan(analysis, [
    { path: "index.html", content: "<!doctype html>\n<main>Salom</main>" },
    { path: "style.css", content: "body { margin: 0; }" },
    { path: "script.js", content: "console.log('ready');" },
    { path: "package.json", content: JSON.stringify({ name: "my-site", private: true }, null, 2) },
  ]);

  assert.ok(changes.every((change) => change.content.trim().length > 0));
  assert.match(projectAgent.formatPlanConfirmation(analysis, changes), /rozimisiz\?/i);
  assert.equal(fs.existsSync(directory), false);

  await projectAgent.applyProjectPlan({ directory, analysis, changes });
  assert.ok(fs.statSync(directory).isDirectory());
  for (const change of changes) {
    assert.ok(fs.readFileSync(path.join(directory, change.path), "utf8").trim().length > 0);
  }
  assert.equal(JSON.parse(fs.readFileSync(path.join(directory, "package.json"), "utf8")).name, "my-site");
  const report = projectAgent.formatCreatedReport(directory, changes);
  assert.match(report, /Bajarildi/);
  assert.ok(report.includes(path.join(directory, "index.html")));
});

test("Yangi loyiha uchun oldindan stack shabloni yoki papka tuzilmasi qo'yilmaydi", async (t) => {
  const parent = fixture(t);
  const directory = path.join(parent, "dynamic-game");
  const analysis = await projectAgent.analyzeProjectTarget(directory, "Phaser 3 + TypeScript");

  assert.equal(analysis.stack, "Phaser 3 + TypeScript");
  assert.deepEqual(analysis.directories, []);
  assert.equal(analysis.conventions.componentDirectory, "");
  assert.equal(analysis.conventions.styleDirectory, "");
  assert.equal(fs.existsSync(directory), false);
});

test("AI to'liq mazmun bermagan fayl rejasi rad etiladi", async (t) => {
  const parent = fixture(t);
  const directory = path.join(parent, "empty-content");
  const analysis = await projectAgent.analyzeProjectTarget(directory, "Bepul stack");

  assert.throws(
    () => projectAgent.normalizeProjectPlan(analysis, [{ path: "main.custom", content: "   " }]),
    /bo'sh bo'lmagan matn/,
  );
  await assert.rejects(
    projectAgent.applyProjectPlan({ directory, analysis, changes: [{ path: "main.custom", content: "" }] }),
    /bo'sh bo'lmagan matn/,
  );
  assert.equal(fs.existsSync(directory), false);
});

test("O'yin uchun AI tanlagan modulli arxitektura aniq yoziladi", async (t) => {
  const parent = fixture(t);
  const directory = path.join(parent, "space-game");
  const analysis = await projectAgent.analyzeProjectTarget(directory, "Phaser 3 + TypeScript");
  const changes = projectAgent.normalizeProjectPlan(analysis, [
    { type: "folder", path: "game/systems" },
    { path: "game/systems/collision.ts", content: "export function collides(a: number, b: number): boolean { return a === b; }" },
    { path: "game/entities/player.ts", content: "export class Player { health = 100; }" },
    { path: "assets/player.svg", content: "<svg xmlns=\"http://www.w3.org/2000/svg\"><rect width=\"16\" height=\"16\"/></svg>" },
    { path: "bootstrap.ts", content: "import { Player } from './game/entities/player'; console.log(new Player());" },
    { path: "Dockerfile", content: "FROM node:22-alpine\nWORKDIR /app\n" },
  ]);

  assert.ok(changes.every((change) => !change.path.startsWith("src/")));
  assert.equal(fs.existsSync(directory), false);
  await projectAgent.applyProjectPlan({ directory, analysis, changes });
  assert.equal(fs.existsSync(path.join(directory, "index.html")), false);
  assert.match(fs.readFileSync(path.join(directory, "game", "systems", "collision.ts"), "utf8"), /collides/);
  assert.match(fs.readFileSync(path.join(directory, "Dockerfile"), "utf8"), /node:22/);
});

test("Yangi loyihada yozish xatosi bo'lsa fayl va ildiz papka rollback qilinadi", async (t) => {
  const parent = fixture(t);
  const directory = path.join(parent, "rollback-site");
  const analysis = await projectAgent.analyzeProjectTarget(directory, "Universal loyiha");
  const changes = projectAgent.normalizeProjectPlan(analysis, [
    { path: "index.html", content: "<main>ready</main>" },
    { path: "script.js", content: "console.log('ready');" },
  ]);
  const writeFileSync = fs.writeFileSync;
  let writes = 0;
  t.mock.method(fs, "writeFileSync", (...args) => {
    writes += 1;
    if (writes === 2) throw new Error("Disk yozish xatosi");
    return writeFileSync(...args);
  });

  await assert.rejects(projectAgent.applyProjectPlan({ directory, analysis, changes }), /Disk yozish xatosi/);
  assert.equal(fs.existsSync(directory), false);
});
