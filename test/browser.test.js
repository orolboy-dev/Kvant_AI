const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  BROWSER_DEFINITIONS,
  resolveBrowserKey,
  resolveBrowserProfile,
  safeHttpUrl,
  findFirstYouTubeVideo,
  openBrowser,
} = require("../browser");
const appsApi = require("../apps");

function temporaryDirectory(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "kvant-browser-test-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return directory;
}

test("brauzer taxlari va xavfsiz HTTP havolalari tekshiriladi", () => {
  assert.equal(resolveBrowserKey("Google Chrome"), "chrome");
  assert.equal(resolveBrowserKey("Microsoft Edge"), "edge");
  assert.equal(resolveBrowserKey("Mozilla Firefox"), "firefox");
  assert.equal(safeHttpUrl("https://www.youtube.com/watch?v=abcdefghijk"), "https://www.youtube.com/watch?v=abcdefghijk");
  assert.throws(() => safeHttpUrl("file:///C:/Windows/system32/cmd.exe"), /http yoki https/);
  assert.throws(() => safeHttpUrl("https://user:pass@example.com"), /http yoki https/);
});

test("Chrome O'rol profili apostrof va faollik bo'yicha tanlanadi", (t) => {
  const root = temporaryDirectory(t);
  fs.mkdirSync(path.join(root, "Profile 2"));
  fs.mkdirSync(path.join(root, "Profile 3"));
  fs.writeFileSync(path.join(root, "Local State"), JSON.stringify({
    profile: {
      info_cache: {
        "Profile 2": { name: "Orol", last_active_time: 100 },
        "Profile 3": { name: "Oʻrol", last_active_time: 200 },
      },
    },
  }));

  const profile = resolveBrowserProfile("chrome", "O'rol", root);
  assert.equal(profile.dir, "Profile 3");
  assert.equal(profile.name, "Oʻrol");
  assert.equal(resolveBrowserProfile("chrome", "Profile 2", root).dir, "Profile 2");
});

test("Firefox profili va standart profil tanlanadi", (t) => {
  const root = temporaryDirectory(t);
  fs.mkdirSync(path.join(root, "abc.default-release"));
  fs.mkdirSync(path.join(root, "xyz.work"));
  fs.writeFileSync(path.join(root, "profiles.ini"), [
    "[Profile0]",
    "Name=default-release",
    "IsRelative=1",
    "Path=abc.default-release",
    "Default=1",
    "",
    "[Profile1]",
    "Name=Work",
    "IsRelative=1",
    "Path=xyz.work",
  ].join("\r\n"));

  assert.equal(resolveBrowserProfile("firefox", null, root).name, "default-release");
  assert.equal(resolveBrowserProfile("firefox", "Work", root).name, "Work");
  assert.throws(() => resolveBrowserProfile("firefox", "Missing", root), /topilmadi/);
});

test("YouTube ytInitialData dan birinchi video ajratiladi", async (t) => {
  const html = `<script>var ytInitialData = {"contents":{"videoRenderer":{"videoId":"abcdefghijk","title":{"runs":[{"text":"Birinchi video"}]}}}};</script>`;
  t.mock.method(globalThis, "fetch", async () => new Response(html, { status: 200 }));
  const video = await findFirstYouTubeVideo("o'zbekcha qo'shiq");
  assert.deepEqual(video, { id: "abcdefghijk", title: "Birinchi video" });
});

test("play_first tanlangan profil va autoplay bilan brauzeriga uzatiladi", async (t) => {
  const root = temporaryDirectory(t);
  fs.mkdirSync(path.join(root, "Profile 7"));
  fs.writeFileSync(path.join(root, "Local State"), JSON.stringify({
    profile: { info_cache: { "Profile 7": { name: "O'rol" } } },
  }));
  const originalRoot = BROWSER_DEFINITIONS.chrome.userDataRoot;
  BROWSER_DEFINITIONS.chrome.userDataRoot = root;
  t.after(() => { BROWSER_DEFINITIONS.chrome.userDataRoot = originalRoot; });

  let launched = null;
  t.mock.method(appsApi, "findApplication", () => "C:\\fake\\chrome.exe");
  t.mock.method(appsApi, "launch", async (resolved) => { launched = resolved; });
  t.mock.method(globalThis, "fetch", async () => new Response(
    '<script>var ytInitialData = {"videoRenderer":{"videoId":"abcdefghijk","title":{"simpleText":"Video"}}};</script>',
    { status: 200 },
  ));

  const result = await openBrowser({
    browser: "chrome",
    profile: "O'rol",
    action: "play_first",
    query: "video",
  });

  assert.ok(launched.args.includes("--profile-directory=Profile 7"));
  assert.ok(launched.args.includes("--autoplay-policy=no-user-gesture-required"));
  assert.ok(launched.args.some((argument) => argument.includes("youtube.com/watch?v=abcdefghijk&autoplay=1")));
  assert.match(result, /YouTube: Video/);
});
