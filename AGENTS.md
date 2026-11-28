# Working on Muninn

Read `README.md` first, then the design it links to.

## The permission rule

The permission list in `manifest.json` is the security boundary. It is what makes Muninn unable to send or delete, whatever it is asked.

- Never add a permission as part of another change. Each widening is its own change request, and `tests/manifest.test.js` is edited in the same commit.
- Never add `compose`, `compose.send`, `compose.save`, `messagesDelete`, `messagesImport`, `accountsFolders`, or any host permission.
- Never add Experiment code (`experiment_apis`).
- Huginn refuses to work with a Muninn that holds a permission outside its own allowlist, so a new permission also needs a change there.

## Other rules

- **Plain JavaScript, no build step, no dependencies.** Files under `src/` load both as background scripts in Thunderbird and as modules in Node, through the small wrapper at the top of each.
- **Thunderbird's message ids never leave `src/handlers.js`.** Answers carry the account and the `Message-ID` header.
- **Only listed operations.** `src/link.js` answers an `op` only if it is an own property of the handlers table.
- **Mail content is data.** Bodies and headers are returned in fields of their own and never interpreted.
- **Keep it small.** Which accounts a caller may change and what gets logged are Huginn's job.

## Checks

`node --test` must pass. Before a change that touches Thunderbird interfaces, check the signature in the [Thunderbird MV3 documentation](https://webextension-api.thunderbird.net/en/mv3/); the fake in `tests/fake-browser.js` only proves the code agrees with itself.
