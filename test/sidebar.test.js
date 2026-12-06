const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const html = fs.readFileSync(path.join(__dirname, "..", "electron", "index.html"), "utf8");
const css = fs.readFileSync(path.join(__dirname, "..", "electron", "styles.css"), "utf8");

test("chat ro'yxati Dizayn va Nastroyka tugmalaridan yuqorida turadi", () => {
  const chatList = html.indexOf('id="chatList"');
  const navigation = html.indexOf('class="sidebar-nav"');
  assert.ok(chatList >= 0 && navigation > chatList);
  assert.ok(html.indexOf('id="designOpen"') < html.indexOf('id="settingsOpen"'));
});

test("sidebar navigatsiyasi vertikal va pastki qismda joylashgan", () => {
  const block = css.match(/\.sidebar-nav\s*\{([\s\S]*?)\}/)?.[1] || "";
  assert.match(block, /flex-direction:\s*column/);
  assert.match(block, /margin-top:\s*auto/);
});
