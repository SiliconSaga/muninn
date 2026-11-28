// The operations Muninn answers. Each takes the request's params and returns a
// JSON-ready result, or throws a MuninnError.
//
// Thunderbird's own message ids change when a message moves and do not survive
// a restart, so they never leave this file: callers name a message by its
// account and its Message-ID header, and every answer carries that pair.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  } else {
    root.MuninnHandlers = api;
  }
})(globalThis, function () {
  "use strict";

  const MAX_PAGE = 100;
  const DEFAULT_PAGE = 50;
  const MAX_COPIES = 50;
  const MAX_BODY_CHARS = 200000;

  class MuninnError extends Error {
    constructor(code, message) {
      super(message);
      this.code = code;
    }
  }

  function requireString(params, key) {
    const value = params[key];
    if (typeof value !== "string" || value === "") {
      throw new MuninnError("bad_request", `'${key}' is required`);
    }
    return value;
  }

  // Thunderbird stores the Message-ID without its angle brackets. An id that is
  // empty once they are gone must be refused: an empty filter matches all mail.
  function messageIdParam(params) {
    const bare = requireString(params, "message_id").trim().replace(/^</, "").replace(/>$/, "");
    if (bare === "") {
      throw new MuninnError("bad_request", "'message_id' is empty");
    }
    return bare;
  }

  function toDate(params, key) {
    const date = new Date(params[key]);
    if (Number.isNaN(date.getTime())) {
      throw new MuninnError("bad_request", `'${key}' is not a date`);
    }
    return date;
  }

  function toHeader(message) {
    const header = {
      account: message.folder ? message.folder.accountId : null,
      folder: message.folder ? message.folder.path : null,
      date: message.date instanceof Date ? message.date.toISOString() : null,
      author: message.author || "",
      recipients: message.recipients || [],
      cc: message.ccList || [],
      subject: message.subject || "",
      read: Boolean(message.read),
      flagged: Boolean(message.flagged),
      junk: Boolean(message.junk),
      tags: message.tags || [],
      size: message.size || 0,
    };
    if (message.headerMessageId) {
      header.message_id = message.headerMessageId;
    } else {
      header.no_message_id = true;
    }
    return header;
  }

  function flattenFolders(folder, out) {
    for (const child of folder.subFolders || []) {
      out.push({
        path: child.path,
        name: child.name,
        special_use: child.specialUse || [],
      });
      flattenFolders(child, out);
    }
    return out;
  }

  function createHandlers(browser) {
    async function folderId(account, path) {
      const found = await browser.folders.query({ accountId: account, path });
      const exact = found.filter((folder) => folder.path === path);
      if (exact.length === 0) {
        throw new MuninnError("not_found", `no folder '${path}' in account '${account}'`);
      }
      return exact[0].id;
    }

    // Reads every page of a query, up to a limit, and releases the rest. Says
    // whether anything was left out.
    async function collect(list, limit) {
      const messages = [...list.messages];
      let id = list.id;
      while (id && messages.length <= limit) {
        const next = await browser.messages.continueList(id);
        messages.push(...next.messages);
        id = next.id;
      }
      if (id) {
        await browser.messages.abortList(id);
      }
      return { messages: messages.slice(0, limit), truncated: Boolean(id) || messages.length > limit };
    }

    async function body(messageId) {
      const parts = await browser.messages.listInlineTextParts(messageId);
      // Plain text if there is any, else HTML. Other inline text, such as a
      // calendar invitation, is never mixed into the body.
      const ofType = (type) => parts.filter((part) => part.contentType === type);
      const plain = ofType("text/plain");
      const chosen = plain.length > 0 ? plain : ofType("text/html");
      const text = chosen.map((part) => part.content).join("\n");
      return {
        content_type: chosen.length > 0 ? chosen[0].contentType : "text/plain",
        text: text.slice(0, MAX_BODY_CHARS),
        truncated: text.length > MAX_BODY_CHARS,
      };
    }

    const handlers = {
      async info() {
        const granted = await browser.permissions.getAll();
        const thunderbird = await browser.runtime.getBrowserInfo();
        return {
          name: "muninn",
          version: browser.runtime.getManifest().version,
          thunderbird: thunderbird.version,
          // Host permissions are listed too: Huginn refuses to work with any.
          permissions: [...(granted.permissions || []), ...(granted.origins || [])],
          ops: Object.keys(handlers),
        };
      },

      async "accounts.list"() {
        const accounts = await browser.accounts.list(false);
        return accounts.map((account) => ({
          id: account.id,
          name: account.name,
          type: account.type,
          identities: (account.identities || []).map((identity) => ({
            id: identity.id,
            name: identity.name || "",
            email: identity.email || "",
            label: identity.label || "",
          })),
        }));
      },

      async "folders.list"(params) {
        const id = requireString(params, "account");
        const account = await browser.accounts.get(id, true);
        if (!account) {
          throw new MuninnError("not_found", `no account '${id}'`);
        }
        return flattenFolders(account.rootFolder || {}, []);
      },

      async "messages.search"(params) {
        if (params.cursor !== undefined) {
          const next = await browser.messages.continueList(requireString(params, "cursor"));
          return { messages: next.messages.map(toHeader), cursor: next.id || null };
        }
        const query = {};
        if (params.account !== undefined) {
          query.accountId = requireString(params, "account");
        }
        if (params.folder !== undefined) {
          const account = requireString(params, "account");
          query.folderId = await folderId(account, requireString(params, "folder"));
          query.includeSubFolders = Boolean(params.include_subfolders);
        }
        if (params.message_id !== undefined) {
          query.headerMessageId = messageIdParam(params);
        }
        for (const [key, name] of [
          ["author", "author"],
          ["recipients", "recipients"],
          ["subject", "subject"],
          ["text", "fullText"],
        ]) {
          if (params[key] !== undefined) {
            query[name] = requireString(params, key);
          }
        }
        // Thunderbird compares these with the Date header: when a message was
        // sent, not when it arrived.
        if (params.from_date !== undefined) {
          query.fromDate = toDate(params, "from_date");
        }
        if (params.to_date !== undefined) {
          query.toDate = toDate(params, "to_date");
        }
        for (const key of ["read", "flagged"]) {
          if (params[key] !== undefined) {
            query[key] = Boolean(params[key]);
          }
        }
        if (params.tags !== undefined) {
          if (!Array.isArray(params.tags) || params.tags.some((tag) => typeof tag !== "string")) {
            throw new MuninnError("bad_request", "'tags' must be a list of tag keys");
          }
          query.tags = {
            mode: "all",
            tags: Object.fromEntries(params.tags.map((tag) => [tag, true])),
          };
        }
        const limit = params.limit === undefined ? DEFAULT_PAGE : Number(params.limit);
        if (!Number.isInteger(limit) || limit < 1) {
          throw new MuninnError("bad_request", "'limit' must be a whole number above zero");
        }
        query.messagesPerPage = Math.min(limit, MAX_PAGE);
        const list = await browser.messages.query(query);
        return { messages: list.messages.map(toHeader), cursor: list.id || null };
      },

      async "messages.get"(params) {
        const account = requireString(params, "account");
        const messageId = messageIdParam(params);
        const query = { accountId: account, headerMessageId: messageId };
        if (params.folder !== undefined) {
          query.folderId = await folderId(account, requireString(params, "folder"));
        }
        const found = await collect(await browser.messages.query(query), MAX_COPIES);
        const copies = found.messages;
        if (copies.length === 0) {
          throw new MuninnError("not_found", "no message with that Message-ID in that account");
        }
        const first = copies[0];
        const attachments = await browser.messages.listAttachments(first.id);
        return {
          message: toHeader(first),
          // The same message can sit in several folders; each copy has its own state.
          copies: copies.map((copy) => ({
            folder: copy.folder ? copy.folder.path : null,
            read: Boolean(copy.read),
            flagged: Boolean(copy.flagged),
            tags: copy.tags || [],
          })),
          // True when there are more copies than the 50 listed.
          copies_truncated: found.truncated,
          body: await body(first.id),
          attachments: attachments.map((attachment) => ({
            name: attachment.name,
            content_type: attachment.contentType,
            size: attachment.size,
          })),
        };
      },
    };

    return handlers;
  }

  return { createHandlers, MuninnError, toHeader };
});
