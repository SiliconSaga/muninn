// The permission list is the security boundary. This test fails whenever the
// list changes, so widening it always means changing this file in the same
// commit, where a reviewer sees it.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));

const EXPECTED = ["accountsRead", "alarms", "messagesRead", "nativeMessaging"];

const NEVER = [
  "compose",
  "compose.send",
  "compose.save",
  "messagesDelete",
  "messagesImport",
  "accountsFolders",
  "webRequest",
  "<all_urls>",
];

test("the manifest asks for exactly the expected permissions", () => {
  assert.deepEqual([...manifest.permissions].sort(), EXPECTED);
});

test("the manifest asks for nothing that can send, delete or reach the network", () => {
  for (const key of ["optional_permissions", "host_permissions", "optional_host_permissions"]) {
    assert.equal(manifest[key], undefined, `${key} must not be declared`);
  }
  for (const permission of manifest.permissions) {
    assert.ok(!NEVER.includes(permission), `${permission} must never be requested`);
    assert.ok(!permission.includes("://"), `${permission} looks like a host permission`);
  }
});

test("no Experiment code is declared", () => {
  assert.equal(manifest.experiment_apis, undefined);
});

test("the extension id is the one Huginn's relay allows", () => {
  assert.equal(manifest.browser_specific_settings.gecko.id, "muninn@siliconsaga.github.io");
});

test("no source file calls an interface that sends or deletes", () => {
  const files = ["background.js", "src/handlers.js", "src/link.js"];
  const banned = /\.(sendMessage|beginNew|beginReply|beginForward|delete|archive|import)\s*\(/;
  for (const file of files) {
    const source = fs.readFileSync(path.join(root, file), "utf8");
    assert.ok(!banned.test(source), `${file} calls a banned interface`);
  }
});
