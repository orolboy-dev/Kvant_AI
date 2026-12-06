const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const electronDirectory = path.join(__dirname, "..", "electron");

test("Chat composer skripka, strelka va fayl inputlarini o'z ichiga oladi", () => {
  const html = fs.readFileSync(path.join(electronDirectory, "index.html"), "utf8");
  const attachButton = html.match(/<button id="attachButton"[\s\S]*?<\/button>/)?.[0] || "";
  const sendButton = html.match(/<button id="sendButton"[\s\S]*?<\/button>/)?.[0] || "";
  assert.match(html, /id="attachMenu"/);
  assert.match(html, /id="attachmentPreviews"/);
  assert.match(html, /id="imageInput"[^>]*accept="image\/\*"/);
  assert.match(html, /id="documentInput"[^>]*accept="\.docx,\.xlsx,\.pptx,\.pdf/);
  assert.ok(html.indexOf('id="attachmentPreviews"') < html.indexOf('class="composer-row"'));
  assert.match(attachButton, /21\.44 11\.05 12\.25 20\.24/);
  assert.match(sendButton, /M12 19V5M5 12l7-7 7 7/);
  assert.match(sendButton, /class="visually-hidden">Yuborish</);
});

const css = fs.readFileSync(path.join(electronDirectory, "styles.css"), "utf8");

test("Kompozitor chegarasiz, yumaloq va ichki silliq scrollbar bilan yozilgan", () => {
  const composer = css.match(/\.composer\s*\{([\s\S]*?)\}/)?.[1] || "";
  const input = css.match(/#input\s*\{([\s\S]*?)\}/)?.[1] || "";
  assert.match(composer, /border:\s*0/);
  assert.match(composer, /border-radius:\s*28px/);
  assert.match(input, /scrollbar-gutter:\s*stable/);
  assert.match(css, /#input::-webkit-scrollbar-thumb/);
  assert.match(css, /background-clip:\s*padding-box/);
  assert.match(css, /\.attachment-remove\s*\{/);
});

test("Renderer drag & drop, Ctrl+V va olib tashlash tugmasini ulaydi", () => {
  const renderer = fs.readFileSync(path.join(electronDirectory, "renderer.js"), "utf8");
  assert.match(renderer, /chatView\.addEventListener\("drop"/);
  assert.match(renderer, /document\.addEventListener\("paste"/);
  assert.match(renderer, /attachment-remove/);
  assert.match(renderer, /api\.removeAttachment/);
  assert.match(renderer, /attachments: sentAttachments/);
});

test("Preload attachment IPC va obyektli send shaklini taqdim etadi", () => {
  const preload = fs.readFileSync(path.join(electronDirectory, "preload.js"), "utf8");
  assert.match(preload, /saveAttachments/);
  assert.match(preload, /removeAttachment/);
  assert.match(preload, /ipcRenderer\.invoke\("kvant:send", request\)/);
});
