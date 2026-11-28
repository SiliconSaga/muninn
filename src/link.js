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

  function createLink({ browser, handlers, setTimer = setTimeout }) {
    let port = null;
    let failures = 0;

    function send(message) {
      if (port) {
        try {
          port.postMessage(message);
        } catch (error) {
          // The port closed under us; onDisconnect handles the rest.
        }
      }
    }

    async function onMessage(request) {
      failures = 0;
      if (!request || typeof request !== "object" || request.id === undefined) {
        return;
      }
      // Only the listed operations exist, whatever is asked.
      const handler = Object.prototype.hasOwnProperty.call(handlers, request.op)
        ? handlers[request.op]
        : null;
      if (!handler) {
        send({
          id: request.id,
          error: { code: "not_found", message: `Muninn has no operation '${request.op}'` },
        });
        return;
      }
      try {
        const params = request.params && typeof request.params === "object" ? request.params : {};
        send({ id: request.id, result: await handler(params) });
      } catch (error) {
        send({
          id: request.id,
          error: {
            code: typeof error.code === "string" ? error.code : "source_error",
            message: String(error.message || error),
          },
        });
      }
    }

    function connect() {
      let opened;
      try {
        opened = browser.runtime.connectNative(RELAY_NAME);
      } catch (error) {
        onDisconnect(null);
        return;
      }
      port = opened;
      opened.onMessage.addListener(onMessage);
      opened.onDisconnect.addListener(() => onDisconnect(opened));
    }

    function onDisconnect(closed) {
      if (closed !== null && closed !== port) {
        return;
      }
      port = null;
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
