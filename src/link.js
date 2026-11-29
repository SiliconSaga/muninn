// Muninn's end of the connection to Huginn.
//
// Muninn opens a native-messaging port; Thunderbird starts the relay, which
// connects to the running Huginn. If Huginn is not running the relay exits at
// once and the port disconnects, so Muninn tries again: every 15 seconds for
// the first few minutes, then whenever `ensure()` is called (the background
// script calls it once a minute from an alarm).
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  } else {
    root.MuninnLink = api;
  }
})(globalThis, function () {
  "use strict";

  const RELAY_NAME = "huginn_relay";
  const QUICK_RETRY_MS = 15000;
  const QUICK_RETRIES = 12;

  function createLink({ browser, handlers, setTimer = setTimeout, log = console.warn }) {
    let port = null;
    let failures = 0;
    let lastReported = null;

    // Says why the relay could not be reached, in the extension's console. The
    // same reason is said once, not on every retry.
    function report(error) {
      const reason = error ? String(error.message || error) : "the relay closed the connection";
      if (reason !== lastReported) {
        lastReported = reason;
        log(`Muninn: no connection to Huginn's relay: ${reason}`);
      }
    }

    // An answer goes only to the port its request came in on. If that port has
    // gone, the answer is dropped: on a new connection it could be mistaken for
    // the answer to another request with the same id.
    function send(message, origin = port) {
      if (origin && origin === port) {
        try {
          origin.postMessage(message);
        } catch (error) {
          // The port closed under us; onDisconnect handles the rest.
        }
      }
    }

    async function onMessage(request, origin) {
      failures = 0;
      lastReported = null;
      if (!request || typeof request !== "object" || request.id === undefined) {
        return;
      }
      // Only the listed operations exist, whatever is asked.
      const handler = Object.prototype.hasOwnProperty.call(handlers, request.op)
        ? handlers[request.op]
        : null;
      if (!handler) {
        const message = `Muninn has no operation '${request.op}'`;
        send({ id: request.id, error: { code: "not_found", message } }, origin);
        return;
      }
      try {
        const params = request.params && typeof request.params === "object" ? request.params : {};
        send({ id: request.id, result: await handler(params) }, origin);
      } catch (error) {
        const code = typeof error.code === "string" ? error.code : "source_error";
        send({ id: request.id, error: { code, message: String(error.message || error) } }, origin);
      }
    }

    function connect() {
      let opened;
      try {
        opened = browser.runtime.connectNative(RELAY_NAME);
      } catch (error) {
        onDisconnect(null, error);
        return;
      }
      port = opened;
      opened.onMessage.addListener((request) => onMessage(request, opened));
      // Thunderbird hands the listener the port, with the reason in its `error`.
      opened.onDisconnect.addListener((gone) => onDisconnect(opened, gone && gone.error));
    }

    function onDisconnect(closed, error) {
      if (closed !== null && closed !== port) {
        return;
      }
      port = null;
      report(error);
      failures += 1;
      if (failures <= QUICK_RETRIES) {
        setTimer(ensure, QUICK_RETRY_MS);
      }
    }

    function ensure() {
      if (!port) {
        connect();
      }
    }

    return {
      ensure,
      notify(event, payload) {
        send({ event, ...payload });
      },
      get connected() {
        return port !== null;
      },
    };
  }

  return { createLink, RELAY_NAME, QUICK_RETRY_MS, QUICK_RETRIES };
});
