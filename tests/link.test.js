const test = require("node:test");
const assert = require("node:assert/strict");

const { createLink, RELAY_NAME, QUICK_RETRIES, QUICK_RETRY_MS } = require("../src/link.js");

function event() {
  const listeners = [];
  return { addListener: (fn) => listeners.push(fn), fire: (...args) => listeners.map((fn) => fn(...args)) };
}

function harness(handlers) {
  const ports = [];
  const timers = [];
  const browser = {
    runtime: {
      connectNative(name) {
        const port = { name, sent: [], onMessage: event(), onDisconnect: event() };
        port.postMessage = (message) => port.sent.push(message);
        ports.push(port);
        return port;
      },
    },
  };
  const logged = [];
  const link = createLink({
    browser,
    handlers,
    setTimer: (fn, ms) => timers.push({ fn, ms }),
    log: (line) => logged.push(line),
  });
  return { link, ports, timers, logged };
}

test("the reason the relay is out of reach is logged once, not on every retry", () => {
  const { link, ports, timers, logged } = harness({});
  link.ensure();
  for (let attempt = 0; attempt < 3; attempt += 1) {
    ports.at(-1).onDisconnect.fire({ error: { message: "No such native application huginn_relay" } });
    timers.at(-1).fn();
  }
  assert.equal(logged.length, 1);
  assert.match(logged[0], /No such native application huginn_relay/);
  ports.at(-1).onDisconnect.fire();
  assert.equal(logged.length, 2, "a different reason is logged");
});

const settle = () => new Promise((resolve) => setImmediate(resolve));

test("it connects to the relay by name and answers a request", async () => {
  const { link, ports } = harness({ info: async () => ({ version: "0.1.0" }) });
  link.ensure();
  assert.equal(ports[0].name, RELAY_NAME);
  ports[0].onMessage.fire({ id: "7", op: "info", params: {} });
  await settle();
  assert.deepEqual(ports[0].sent, [{ id: "7", result: { version: "0.1.0" } }]);
});

test("an operation that is not listed is refused", async () => {
  const { link, ports } = harness({ info: async () => ({}) });
  link.ensure();
  for (const op of ["messages.send", "toString", "constructor", "__proto__"]) {
    ports[0].onMessage.fire({ id: op, op, params: {} });
  }
  await settle();
  assert.equal(ports[0].sent.length, 4);
  for (const answer of ports[0].sent) {
    assert.equal(answer.error.code, "not_found");
  }
});

test("a handler's error keeps its code; an unexpected one becomes source_error", async () => {
  const coded = Object.assign(new Error("two copies"), { code: "ambiguous" });
  const { link, ports } = harness({
    coded: async () => {
      throw coded;
    },
    broken: async () => {
      throw new TypeError("oops");
    },
  });
  link.ensure();
  ports[0].onMessage.fire({ id: "1", op: "coded" });
  ports[0].onMessage.fire({ id: "2", op: "broken" });
  await settle();
  assert.deepEqual(ports[0].sent[0].error, { code: "ambiguous", message: "two copies" });
  assert.deepEqual(ports[0].sent[1].error, { code: "source_error", message: "oops" });
});

test("when the relay exits it retries every 15 seconds, then leaves it to the alarm", () => {
  const { link, ports, timers } = harness({});
  link.ensure();
  for (let attempt = 0; attempt < QUICK_RETRIES; attempt += 1) {
    ports.at(-1).onDisconnect.fire();
    assert.equal(link.connected, false);
    assert.equal(timers.at(-1).ms, QUICK_RETRY_MS);
    timers.at(-1).fn();
  }
  assert.equal(ports.length, QUICK_RETRIES + 1);
  const before = timers.length;
  ports.at(-1).onDisconnect.fire();
  assert.equal(timers.length, before, "no more quick retries are scheduled");
  link.ensure();
  assert.equal(ports.length, QUICK_RETRIES + 2, "the alarm's ensure() still reconnects");
});

test("a message from Huginn resets the quick retries", async () => {
  const { link, ports, timers } = harness({ info: async () => ({}) });
  link.ensure();
  for (let attempt = 0; attempt < QUICK_RETRIES; attempt += 1) {
    ports.at(-1).onDisconnect.fire();
    timers.at(-1).fn();
  }
  ports.at(-1).onMessage.fire({ id: "1", op: "info" });
  await settle();
  const before = timers.length;
  ports.at(-1).onDisconnect.fire();
  assert.equal(timers.length, before + 1);
});

test("an answer that finishes after a reconnect is dropped, not sent on the new port", async () => {
  let finish;
  const slow = new Promise((resolve) => {
    finish = resolve;
  });
  const { link, ports } = harness({ slow: () => slow });
  link.ensure();
  ports[0].onMessage.fire({ id: "1", op: "slow" });
  ports[0].onDisconnect.fire();
  link.ensure();
  assert.equal(ports.length, 2);
  finish({ late: true });
  await settle();
  assert.deepEqual(ports[0].sent, []);
  assert.deepEqual(ports[1].sent, []);
});

test("ensure does nothing while connected, and notices are dropped while not", () => {
  const { link, ports } = harness({});
  link.notify("mail.arrived", { messages: [] });
  link.ensure();
  link.ensure();
  assert.equal(ports.length, 1);
  link.notify("mail.arrived", { messages: [{ subject: "x" }] });
  assert.deepEqual(ports[0].sent, [{ event: "mail.arrived", messages: [{ subject: "x" }] }]);
});
