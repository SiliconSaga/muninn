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

You need Thunderbird 128 or newer, and [Huginn](https://github.com/SiliconSaga/huginn) installed for your account: its `huginn install` registers the relay program Muninn connects to. Follow Huginn's README first.

**To keep it installed**

1. Build the add-on file. In a terminal in this repository, with Node 22.2 or newer:

   ```text
   node scripts/pack.mjs
   ```

   This writes `dist/muninn.xpi`.

2. In Thunderbird, open the menu (☰) and choose **Add-ons and Themes**.
3. Press the gear icon near the top of that page and choose **Install Add-on From File…**, then pick `dist/muninn.xpi`.
4. Thunderbird lists what Muninn asks for. It should name reading your mail and accounts and exchanging messages with other programs, and nothing about sending or deleting. Press **Add**.

**To try it without installing**

1. On the **Add-ons and Themes** page, press the gear icon and choose **Debug Add-ons**.
2. Press **Load Temporary Add-on…** and pick `manifest.json` in this repository.

A temporary add-on is gone when Thunderbird closes. The same page has an **Inspect** button that opens Muninn's console, where errors show.

**Check that it works**

With `huginn serve` running, ask Huginn from a terminal in the Huginn repository folder:

```text
.venv\Scripts\huginn health
.venv\Scripts\huginn call mail accounts.list
```

On Linux the program is `.venv/bin/huginn`.

`health` shows mail as `available` with Muninn's version and its granted permissions. Start order does not matter: if Huginn is not running when Thunderbird starts, Muninn tries again at least once a minute for as long as Thunderbird is open, so allow a minute.

**If mail stays unavailable**

| `reason` in `huginn health` | What to check |
|---|---|
| `Muninn has not connected` | Thunderbird is running and Muninn is enabled; `huginn install` was run by the same Windows or Linux account; wait a minute |
| Still `Muninn has not connected`, and Muninn's console (the **Inspect** button under **Debug Add-ons**) has a line starting `Muninn: no connection to Huginn's relay` | The line gives Thunderbird's reason. If Huginn is running, the usual cause is the relay registration, which names the add-on it accepts, `muninn@siliconsaga.net`. Update Huginn and, in the Huginn repository folder, run `.venv\Scripts\huginn install` again (`.venv/bin/huginn install` on Linux); it rewrites the registration and keeps your tokens |
| `Muninn holds permissions it must not have` | The installed add-on is not this one, or was changed; reinstall from this repository |

**To remove it**, open **Add-ons and Themes**, find Muninn under **Extensions** and choose **Remove**.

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
