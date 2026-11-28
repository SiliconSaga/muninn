const test = require("node:test");
const assert = require("node:assert/strict");

const { createHandlers } = require("../src/handlers.js");
const { createFakeBrowser, message } = require("./fake-browser.js");

function setup(build, options) {
  const fake = createFakeBrowser(options);
  const messages = build ? build(fake) : [];
  const rebuilt = createFakeBrowser({ ...options, messages });
  // Reuse the first fake's folder objects so folder ids match.
  return { ...fake, handlers: createHandlers(rebuilt.browser), browser: rebuilt.browser };
}

test("info reports the version, Thunderbird and every granted permission", async () => {
  const { handlers } = setup(null, { origins: ["https://example.org/*"] });
  const info = await handlers.info();
  assert.equal(info.name, "muninn");
  assert.equal(info.thunderbird, "160.0");
  assert.ok(info.permissions.includes("messagesRead"));
  assert.ok(info.permissions.includes("https://example.org/*"), "host permissions are reported");
  assert.deepEqual(info.ops, [
    "info",
    "accounts.list",
    "folders.list",
    "messages.search",
    "messages.get",
  ]);
});

test("accounts.list returns identities and nothing secret", async () => {
  const { handlers } = setup();
  const accounts = await handlers["accounts.list"]({});
  assert.deepEqual(Object.keys(accounts[0]).sort(), ["id", "identities", "name", "type"]);
  assert.equal(accounts[0].identities[0].email, "tester@example.org");
});

test("folders.list flattens the tree and keeps special-use marks", async () => {
  const { handlers } = setup();
  const folders = await handlers["folders.list"]({ account: "account1" });
  assert.deepEqual(
    folders.map((folder) => folder.path),
    ["/INBOX", "/INBOX/Receipts", "/Trash"],
  );
  assert.deepEqual(folders[2].special_use, ["trash"]);
});

test("folders.list on an unknown account is not_found", async () => {
  const { handlers } = setup();
  await assert.rejects(handlers["folders.list"]({ account: "nope" }), { code: "not_found" });
});

test("search answers carry account and Message-ID, never Thunderbird's id", async () => {
  const { handlers } = setup(({ inbox }) => [message(inbox)]);
  const found = await handlers["messages.search"]({ account: "account1" });
  assert.equal(found.cursor, null);
  const [header] = found.messages;
  assert.equal(header.account, "account1");
  assert.equal(header.folder, "/INBOX");
  assert.equal(header.message_id, "a@example.org");
  assert.equal(header.date, "2026-11-20T10:00:00.000Z");
  assert.equal(header.id, undefined);
});

test("a message without a Message-ID is marked, not given an invented one", async () => {
  const { handlers } = setup(({ inbox }) => [message(inbox, { headerMessageId: "" })]);
  const [header] = (await handlers["messages.search"]({})).messages;
  assert.equal(header.no_message_id, true);
  assert.equal(header.message_id, undefined);
});

test("search narrows by folder path and strips angle brackets from the Message-ID", async () => {
  const { handlers, browser } = setup(({ inbox, receipts }) => [
    message(inbox),
    message(receipts, { headerMessageId: "b@example.org" }),
  ]);
  const found = await handlers["messages.search"]({
    account: "account1",
    folder: "/INBOX/Receipts",
    message_id: "<b@example.org>",
  });
  assert.equal(found.messages.length, 1);
  const query = browser.calls.find(([name]) => name === "query")[1];
  assert.equal(query.headerMessageId, "b@example.org");
  assert.equal(query.folderId, "account1://INBOX/Receipts");
});

test("search pages with a cursor", async () => {
  const { handlers } = setup(
    ({ inbox }) => [1, 2, 3].map((n) => message(inbox, { headerMessageId: `${n}@x` })),
    { pageSize: 2 },
  );
  const first = await handlers["messages.search"]({ account: "account1" });
  assert.equal(first.messages.length, 2);
  assert.ok(first.cursor);
  const second = await handlers["messages.search"]({ cursor: first.cursor });
  assert.deepEqual(
    second.messages.map((header) => header.message_id),
    ["3@x"],
  );
  assert.equal(second.cursor, null);
});

test("search rejects bad dates, limits and tags", async () => {
  const { handlers } = setup();
  const search = handlers["messages.search"];
  await assert.rejects(search({ from_date: "soon" }), { code: "bad_request" });
  await assert.rejects(search({ limit: 0 }), { code: "bad_request" });
  await assert.rejects(search({ tags: "important" }), { code: "bad_request" });
  await assert.rejects(search({ folder: "/INBOX" }), { code: "bad_request" });
  await assert.rejects(search({ account: "account1", folder: "/Nope" }), { code: "not_found" });
});

test("get returns the body, attachment names and every copy", async () => {
  const { handlers } = setup(({ inbox, receipts }) => [
    message(inbox, { attachments: [{ name: "a.pdf", contentType: "application/pdf", size: 9 }] }),
    message(receipts, { read: true, tags: ["$label1"] }),
  ]);
  const got = await handlers["messages.get"]({ account: "account1", message_id: "a@example.org" });
  assert.equal(got.message.message_id, "a@example.org");
  assert.deepEqual(got.body, { content_type: "text/plain", text: "plain body", truncated: false });
  assert.deepEqual(got.attachments, [{ name: "a.pdf", content_type: "application/pdf", size: 9 }]);
  assert.deepEqual(got.copies, [
    { folder: "/INBOX", read: false, flagged: false, tags: [] },
    { folder: "/INBOX/Receipts", read: true, flagged: false, tags: ["$label1"] },
  ]);
});

test("get prefers the plain-text part and falls back to HTML", async () => {
  const both = [
    { contentType: "text/html", content: "<p>html</p>" },
    { contentType: "text/plain", content: "plain" },
  ];
  const htmlOnly = [{ contentType: "text/html", content: "<p>html</p>" }];
  const { handlers } = setup(({ inbox }) => [
    message(inbox, { headerMessageId: "both@x", parts: both }),
    message(inbox, { headerMessageId: "html@x", parts: htmlOnly }),
  ]);
  const get = handlers["messages.get"];
  assert.equal((await get({ account: "account1", message_id: "both@x" })).body.text, "plain");
  const html = (await get({ account: "account1", message_id: "html@x" })).body;
  assert.deepEqual(html, { content_type: "text/html", text: "<p>html</p>", truncated: false });
});

test("a Message-ID that is empty without its brackets is refused, not treated as no filter", async () => {
  const { handlers } = setup(({ inbox }) => [message(inbox)]);
  for (const empty of ["<>", " <> ", "<"]) {
    await assert.rejects(handlers["messages.search"]({ message_id: empty }), { code: "bad_request" });
    await assert.rejects(handlers["messages.get"]({ account: "account1", message_id: empty }), {
      code: "bad_request",
    });
  }
});

test("other inline text, such as an invitation, is never mixed into the body", async () => {
  const parts = [
    { contentType: "text/calendar", content: "BEGIN:VCALENDAR" },
    { contentType: "text/html", content: "<p>html</p>" },
  ];
  const calendarOnly = [{ contentType: "text/calendar", content: "BEGIN:VCALENDAR" }];
  const { handlers } = setup(({ inbox }) => [
    message(inbox, { headerMessageId: "invite@x", parts }),
    message(inbox, { headerMessageId: "bare@x", parts: calendarOnly }),
  ]);
  const get = handlers["messages.get"];
  const invite = (await get({ account: "account1", message_id: "invite@x" })).body;
  assert.deepEqual(invite, { content_type: "text/html", text: "<p>html</p>", truncated: false });
  const bare = (await get({ account: "account1", message_id: "bare@x" })).body;
  assert.deepEqual(bare, { content_type: "text/plain", text: "", truncated: false });
});

test("get says when there are more copies than it lists", async () => {
  const many = ({ inbox }) => Array.from({ length: 51 }, () => message(inbox));
  const { handlers } = setup(many, { pageSize: 20 });
  const got = await handlers["messages.get"]({ account: "account1", message_id: "a@example.org" });
  assert.equal(got.copies.length, 50);
  assert.equal(got.copies_truncated, true);

  const few = setup(({ inbox }) => [message(inbox), message(inbox)]);
  const fewer = await few.handlers["messages.get"]({ account: "account1", message_id: "a@example.org" });
  assert.equal(fewer.copies_truncated, false);
});

test("get truncates a very long body and says so", async () => {
  const long = [{ contentType: "text/plain", content: "x".repeat(200001) }];
  const { handlers } = setup(({ inbox }) => [message(inbox, { parts: long })]);
  const got = await handlers["messages.get"]({ account: "account1", message_id: "a@example.org" });
  assert.equal(got.body.text.length, 200000);
  assert.equal(got.body.truncated, true);
});

test("get needs an account and a Message-ID, and reports a missing message", async () => {
  const { handlers } = setup();
  const get = handlers["messages.get"];
  await assert.rejects(get({ message_id: "a@x" }), { code: "bad_request" });
  await assert.rejects(get({ account: "account1" }), { code: "bad_request" });
  await assert.rejects(get({ account: "account1", message_id: "a@x" }), { code: "not_found" });
});
