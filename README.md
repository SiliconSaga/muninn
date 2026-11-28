# Muninn

A Thunderbird extension that lets agents and scripts on your own machine read your mail through the [Huginn](https://github.com/SiliconSaga/huginn) service. It cannot send mail and cannot delete mail: the manifest does not ask Thunderbird for either permission, so no request can make it do so.

Thunderbird already holds the credentials and the synced mail. No token for any mail account is given to an agent.

The design, including the filing and draft operations still to come, is in the [Muninn design](https://github.com/SiliconSaga/realm-siliconsaga/blob/main/docs/plans/2026-11-27-muninn-design.md).

## Permissions

| Permission | Why |
|---|---|
| `accountsRead` | List accounts, identities and folders |
| `messagesRead` | Search and read messages; hear about new mail |
| `nativeMessaging` | Talk to Huginn through its relay |
| `alarms` | Wake once a minute to retry the connection while Huginn is not running |

Never requested: anything that sends (`compose`, `compose.send`), deletes (`messagesDelete`), imports, changes folders, or reaches the network (no host permission). `tests/manifest.test.js` fails if the list changes, so widening it always shows up in review.

## Install

1. Install and start Huginn; its `huginn install` registers the relay that Muninn connects to.
2. Run `node scripts/pack.mjs` to write `dist/muninn.xpi`.
3. In Thunderbird: **Add-ons and Themes → gear menu → Install Add-on From File**, and pick the `.xpi`. While developing, **Debug Add-ons → Load Temporary Add-on** and pick `manifest.json` instead.

Needs Thunderbird 128 or newer.

Start order does not matter. If Huginn is not running, Muninn tries again every 15 seconds for the first few minutes, then once a minute for as long as Thunderbird is open.

## Operations

Huginn sends `{id, op, params}` and Muninn answers `{id, result}` or `{id, error: {code, message}}`. Callers reach these through Huginn, for example `huginn call mail messages.search account=account1 subject=invoice`.

| Op | Params | Returns |
|---|---|---|
| `info` | none | Version, Thunderbird version, granted permissions, the list of ops |
| `accounts.list` | none | Accounts with their identities |
| `folders.list` | `account` | Every folder: `path`, `name`, `special_use` |
| `messages.search` | Any of `account`, `folder` (with `account`), `include_subfolders`, `message_id`, `author`, `recipients`, `subject`, `text`, `from_date`, `to_date`, `read`, `flagged`, `tags`, `limit`; or `cursor` alone for the next page | `messages` (headers) and `cursor` |
| `messages.get` | `account`, `message_id`, optional `folder` | `message` (headers), `copies`, `body`, `attachments` (names and sizes) |

- **Naming a message.** Thunderbird's own message ids change when a message moves and do not survive a restart, so they never leave the extension. A message is named by its account id and its `Message-ID` header, written with or without angle brackets.
- **Copies.** The same message can sit in several folders. `messages.get` returns the content once and lists each copy with its folder and state, up to 50; `copies_truncated` says when there are more.
- **No `Message-ID`.** Such a message appears in search results with `no_message_id: true` and cannot be fetched.
- **Dates** in `from_date` and `to_date` are compared with the date written in the message when it was sent, not the time it arrived.
- **Bodies** are plain text when the message has a plain-text part and HTML otherwise; `content_type` says which. Other inline text, such as a calendar invitation, is left out. A body longer than 200,000 characters is cut and marked `truncated`.
- **Paging.** `limit` is at most 100 per page. A `cursor` is good only while Thunderbird keeps running.

Besides answering, Muninn sends one thing unprompted: `{event: "mail.arrived", messages: [...]}` when Thunderbird reports new mail in an inbox or ordinary folder.

## Developing

```text
node --test                                             # no dependencies to install
node scripts/pack.mjs
node scripts/fake-thunderbird.js python -m huginn.relay # try it with Huginn, no mail account needed
```

Testing and packing need Node 22.2 or newer; the extension itself needs no Node. Tests run the handlers against a stand-in for Thunderbird's `browser` object in `tests/fake-browser.js`.

## Licence

Apache 2.0.
