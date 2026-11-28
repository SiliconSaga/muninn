// Wires the pieces together. Everything here runs each time Thunderbird starts
// the background script, including when an alarm wakes it, so listeners are
// registered at the top level.
"use strict";

const handlers = MuninnHandlers.createHandlers(browser);
const link = MuninnLink.createLink({ browser, handlers });

const RECONNECT_ALARM = "muninn-reconnect";

// An open native-messaging port keeps the background script alive. Without one
// (Huginn is not running) Thunderbird may stop the script, and timers stop
// with it; the alarm starts it again once a minute to retry.
browser.alarms.create(RECONNECT_ALARM, { periodInMinutes: 1 });
browser.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === RECONNECT_ALARM) {
    link.ensure();
  }
});

// New mail, after filters and junk classification have run. Covers inboxes and
// ordinary folders; Drafts, Sent, Trash and Junk are left out.
browser.messages.onNewMailReceived.addListener(async (folder, list) => {
  let page = list;
  for (;;) {
    const messages = page.messages.map((message) => ({
      ...MuninnHandlers.toHeader(message),
      account: folder.accountId,
      folder: folder.path,
    }));
    link.notify("mail.arrived", { messages });
    if (!page.id) {
      break;
    }
    page = await browser.messages.continueList(page.id);
  }
});

link.ensure();
