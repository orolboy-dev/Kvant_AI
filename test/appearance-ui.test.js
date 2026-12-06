const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const electronDirectory = path.join(__dirname, "..", "electron");
const html = fs.readFileSync(path.join(electronDirectory, "index.html"), "utf8");
const css = fs.readFileSync(path.join(electronDirectory, "styles.css"), "utf8");
const renderer = fs.readFileSync(path.join(electronDirectory, "renderer.js"), "utf8");

test("Interfeysda rejim va rang tanlovi mavjud", () => {
  assert.match(html, /id="modeToggle"/);
  assert.match(html, /id="modeGrid"/);
  assert.match(html, /id="themeGrid"/);
  assert.ok(html.indexOf('id="modeGrid"') < html.indexOf('id="themeGrid"'));
  assert.match(html, /class="mode-icon mode-auto"/);
  assert.match(html, /class="mode-icon mode-light"/);
  assert.match(html, /class="mode-icon mode-dark"/);
});

test("Avtomatik rejim ertalab oq, kechqurun qora bo'ladi", () => {
  assert.match(renderer, /hour >= 6 && hour < 18 \? "light" : "dark"/);
  assert.match(renderer, /STORAGE_MODE = "kvant\.mode\.v1"/);
  assert.match(renderer, /function refreshAutoMode\(\)/);
  assert.match(renderer, /setInterval\(refreshAutoMode, 30 \* 1000\)/);
  assert.match(renderer, /function cycleMode\(\)/);
  assert.match(renderer, /const order = \["auto", "light", "dark"\]/);
  assert.match(renderer, /modeToggle\.addEventListener\("click", cycleMode\)/);
});

test("Rang tanlovi butun fon va elementlarga qo'llanadi", () => {
  assert.match(css, /\[data-mode="light"\]\s*\{[\s\S]*?color-scheme:\s*light/);
  assert.match(css, /:root\s*\{[\s\S]*?color-scheme:\s*dark/);
  assert.match(css, /--bg:\s*color-mix\(in srgb, var\(--bg-base\) var\(--bg-percent\), var\(--accent\)\)/);
  assert.match(css, /--surface-2:\s*color-mix\(in srgb, var\(--surface-2-base\) var\(--surface-2-percent\), var\(--accent\)\)/);
  assert.match(css, /body\s*\{[\s\S]*?radial-gradient[\s\S]*?--bg-glow/);
  assert.match(css, /\[data-accent="red"\]\s*\{[\s\S]*?--accent:\s*#eb002d/);
  assert.match(css, /\[data-accent="pink"\]\s*\{[\s\S]*?--accent:\s*#ff006e/);
  assert.match(css, /\[data-accent="soft-mint"\]/);
  assert.match(css, /\[data-accent="soft-lavender"\]/);
  assert.match(renderer, /label: "Yumshoq va tinchlantiruvchi ranglar"/);
  assert.doesNotMatch(css, /#ff4d5e/);
});

test("Titlebar rangi rejim va palitradan hex formatida hisoblanadi", () => {
  assert.match(renderer, /function titleBarColors\(\)/);
  assert.match(renderer, /mixHex\(base\.background, accent\.color, base\.tint\)/);
  assert.match(renderer, /api\.setTitleBarColor\(colors\.color, colors\.symbolColor\)/);
  assert.doesNotMatch(renderer, /getComputedStyle\(document\.documentElement\)/);
});
