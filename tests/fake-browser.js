// A stand-in for Thunderbird's `browser` object, holding a small mail store.
// Message ids here are deliberately meaningless numbers, as Thunderbird's are.

function folder(accountId, path, specialUse = [], subFolders = []) {
  return {
    id: `${accountId}:/${path}`,
    accountId,
    path,
    name: path.split("/").pop(),
    specialUse,
    subFolders,
  };
}

function createFakeBrowser({ messages = [], pageSize = 100, permissions, origins = [] } = {}) {
  const inbox = folder("account1", "/INBOX", ["inbox"]);
  const receipts = folder("account1", "/INBOX/Receipts");
  const trash = folder("account1", "/Trash", ["trash"]);
  inbox.subFolders = [receipts];
  const folders = [inbox, receipts, trash];
  const lists = new Map();
  const calls = [];
  let nextList = 1;

  function page(found) {
    const head = found.slice(0, pageSize);
    const rest = found.slice(pageSize);
    if (rest.length === 0) {
      return { id: null, messages: head };
    }
    const id = `list-${nextList++}`;
    lists.set(id, rest);
    return { id, messages: head };
  }

  const browser = {
    calls,
    folders: {
      async query(info) {
        return folders.filter(
          (item) => item.accountId === info.accountId && item.path.startsWith(info.path),
        );
      },
    },
    accounts: {
      async list() {
        return [
          {
            id: "account1",
            name: "Test",
            type: "imap",
            identities: [{ id: "id1", name: "Tester", email: "tester@example.org", label: "" }],
          },
        ];
      },
      async get(id) {
        if (id !== "account1") {
          return null;
        }
        return { id, name: "Test", type: "imap", rootFolder: { subFolders: [inbox, trash] } };
      },
    },
    messages: {
      async query(info) {
        calls.push(["query", info]);
        const found = messages.filter((message) => {
          if (info.accountId && message.folder.accountId !== info.accountId) return false;
          if (info.folderId && message.folder.id !== info.folderId) return false;
          if (info.headerMessageId && message.headerMessageId !== info.headerMessageId) {
            return false;
          }
          if (info.subject && !message.subject.includes(info.subject)) return false;
          if (info.read !== undefined && message.read !== info.read) return false;
          return true;
        });
        return page(found);
      },
      async continueList(id) {
        const rest = lists.get(id);
        lists.delete(id);
        return page(rest);
      },
      async abortList(id) {
        calls.push(["abortList", id]);
        lists.delete(id);
      },
      async listInlineTextParts(id) {
        return messages.find((message) => message.id === id).parts;
      },
      async listAttachments(id) {
        return messages.find((message) => message.id === id).attachments || [];
      },
    },
    permissions: {
      async getAll() {
        return {
          permissions: permissions || ["accountsRead", "alarms", "messagesRead", "nativeMessaging"],
          origins,
        };
      },
    },
    runtime: {
      getManifest: () => ({ version: "0.1.0" }),
      getBrowserInfo: async () => ({ name: "Thunderbird", version: "160.0" }),
    },
  };
  return { browser, inbox, receipts, trash };
}

let nextId = 1;
function message(folderObject, overrides = {}) {
  return {
    id: nextId++,
    headerMessageId: "a@example.org",
    date: new Date("2026-11-20T10:00:00Z"),
    author: "Sender <sender@example.org>",
    recipients: ["tester@example.org"],
    ccList: [],
    subject: "Hello",
    read: false,
    flagged: false,
    junk: false,
    tags: [],
    size: 1234,
    folder: folderObject,
    parts: [{ contentType: "text/plain", content: "plain body" }],
    ...overrides,
  };
}

module.exports = { createFakeBrowser, message };
