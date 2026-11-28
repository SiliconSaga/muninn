// Stands in for Thunderbird so Muninn and Huginn can be tried together without
// a mail account. It runs Muninn's real handlers and link against a small
// made-up mail store, and starts the relay the way Thunderbird does: as a child
// process speaking native messaging on its pipes.
//
//   node scripts/fake-thunderbird.js <relay command> [args...]
//   node scripts/fake-thunderbird.js python -m huginn.relay
//
// One made-up message "arrives" two seconds after the relay connects.
const { spawn } = require("node:child_process");
const os = require("node:os");

const { createHandlers, toHeader } = require("../src/handlers.js");
const { createLink } = require("../src/link.js");
const { createFakeBrowser, message } = require("../tests/fake-browser.js");

const command = process.argv.slice(2);
if (command.length === 0) {
  console.error("usage: node scripts/fake-thunderbird.js <relay command> [args...]");
  process.exit(1);
}

const littleEndian = os.endianness() === "LE";
const readLength = (buffer) => (littleEndian ? buffer.readUInt32LE(0) : buffer.readUInt32BE(0));

function event() {
  const listeners = [];
  return { addListener: (fn) => listeners.push(fn), fire: (...args) => listeners.forEach((fn) => fn(...args)) };
}

function connectNative() {
  const child = spawn(command[0], command.slice(1), { stdio: ["pipe", "pipe", "inherit"] });
  const port = { onMessage: event(), onDisconnect: event() };
  let pending = Buffer.alloc(0);
  child.stdout.on("data", (chunk) => {
    pending = Buffer.concat([pending, chunk]);
    while (pending.length >= 4 && pending.length >= 4 + readLength(pending)) {
      const length = readLength(pending);
      port.onMessage.fire(JSON.parse(pending.subarray(4, 4 + length).toString("utf8")));
      pending = pending.subarray(4 + length);
    }
  });
  // A relay that cannot be started and one that exits both end the port, once.
  let ended = false;
  const end = (why) => {
    if (!ended) {
      ended = true;
      console.error(`relay ${why}; Muninn will retry`);
      port.onDisconnect.fire();
    }
  };
  child.on("error", (error) => end(`could not start (${error.code})`));
  child.on("exit", (code) => end(`exited (${code})`));
  child.stdin.on("error", () => {});
  port.postMessage = (payload) => {
    const body = Buffer.from(JSON.stringify(payload), "utf8");
    const header = Buffer.alloc(4);
    if (littleEndian) header.writeUInt32LE(body.length, 0);
    else header.writeUInt32BE(body.length, 0);
    child.stdin.write(Buffer.concat([header, body]));
  };
  return port;
}

const folders = createFakeBrowser();
const store = [
  message(folders.inbox, { headerMessageId: "invoice-1@example.org", subject: "Invoice 1" }),
  message(folders.receipts, { headerMessageId: "invoice-1@example.org", subject: "Invoice 1", read: true }),
  message(folders.inbox, { headerMessageId: "hello@example.org", subject: "Hello there" }),
];
const { browser } = createFakeBrowser({ messages: store });
browser.runtime.connectNative = connectNative;

const link = createLink({ browser, handlers: createHandlers(browser) });
link.ensure();
setInterval(() => link.ensure(), 60000);

setTimeout(() => {
  const arrived = message(folders.inbox, { headerMessageId: "new@example.org", subject: "Just arrived" });
  store.push(arrived);
  link.notify("mail.arrived", { messages: [toHeader(arrived)] });
  console.error("a made-up message arrived");
}, 2000);
