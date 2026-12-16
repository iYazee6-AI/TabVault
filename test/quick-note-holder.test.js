const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

// app/quick-note.js run against a stand-in page: just enough DOM, chrome.runtime and timers to
// walk every way the holder goes away, and what it lets through before the box has drawn.
const SOURCE = fs.readFileSync(path.join(__dirname, "..", "app", "quick-note.js"), "utf8");

function fakeNode(tag, world) {
  const style = new Map();
  const listeners = {};
  const node = {
    tagName: String(tag).toUpperCase(), children: [], attributes: [], parent: null, title: "", src: "", focused: 0,
    style: { setProperty: (k, v, priority) => { style.set(k, { v, priority }); } },
    css: (k) => (style.has(k) ? style.get(k).v : undefined),
    append: (...kids) => { for (const k of kids) { node.children.push(k); k.parent = node; } },
    remove: () => { if (node.parent) { node.parent.children = node.parent.children.filter((x) => x !== node); node.parent = null; } },
    attachShadow: (opts) => { if (world.attachShadowThrows) throw new Error("NotSupportedError"); node.shadow = fakeNode("#shadow", world); node.shadowMode = opts.mode; return node.shadow; },
    addEventListener: (type, fn) => { (listeners[type] = listeners[type] || []).push(fn); },
    fire: (type) => { for (const fn of listeners[type] || []) fn({ type }); },
    focus: () => { node.focused++; },
  };
  return node;
}

function world({ init = { nonce: "0123456789abcdef0123456789abcdef" }, attachShadowThrows = false } = {}) {
  const w = { attachShadowThrows, created: [], timeouts: [], intervals: [], listeners: [], sent: [], runtimeId: "ext-id" };
  const root = fakeNode("html", w);
  w.root = root;
  const chrome = { runtime: {
    getURL: (p) => "chrome-extension://session-guid/" + p,
    sendMessage: (m) => { w.sent.push(m); return Promise.resolve({ ok: true }); },
    onMessage: { addListener: (fn) => w.listeners.push(fn), removeListener: (fn) => { w.listeners = w.listeners.filter((x) => x !== fn); } },
  } };
  Object.defineProperty(chrome.runtime, "id", { get: () => { if (w.runtimeId === "throws") throw new Error("Extension context invalidated."); return w.runtimeId; } });
  const sandbox = {
    chrome,
    document: { createElement: (tag) => { const n = fakeNode(tag, w); w.created.push(n); return n; }, documentElement: root },
    setTimeout: (fn, ms) => { w.timeouts.push({ fn, ms, cleared: false }); return w.timeouts.length; },
    clearTimeout: (id) => { if (w.timeouts[id - 1]) w.timeouts[id - 1].cleared = true; },
    setInterval: (fn, ms) => { w.intervals.push({ fn, ms, cleared: false }); return w.intervals.length; },
    clearInterval: (id) => { if (w.intervals[id - 1]) w.intervals[id - 1].cleared = true; },
    Object, Boolean, Error,
  };
  sandbox.globalThis = sandbox;
  sandbox.tabvaultNoteInit = init;
  w.sandbox = sandbox;
  w.run = () => vm.runInNewContext(SOURCE, sandbox);
  w.host = () => root.children[0] || null;
  w.frame = () => (w.host() ? w.host().shadow.children[0] : null);
  w.fromWorker = (msg, sender = { id: "ext-id" }) => { let reply; for (const fn of w.listeners.slice()) fn(msg, sender, (r) => { reply = r; }); return reply; };
  w.tick = (list) => { for (const t of list) if (!t.cleared) t.fn(); };
  return w;
}

test("the holder is a plain div with a closed shadow root and a frame of the extension's page; the file's value is true", () => {
  const w = world();
  assert.equal(w.run(), true);
  const host = w.host();
  assert.equal(host.tagName, "DIV", "never a custom element a page could define");
  assert.equal(host.shadowMode, "closed");
  assert.deepEqual(host.attributes, [], "no id, class or attribute");
  assert.equal(w.frame().tagName, "IFRAME");
  assert.equal(w.frame().src, "chrome-extension://session-guid/app/quick-note-frame.html#0123456789abcdef0123456789abcdef");
  assert.equal([host.css("width"), host.css("height")].join(), "380px,480px", "one size whatever the box shows");
  assert.equal(w.sandbox.tabvaultNoteInit, null, "the word is not left lying in the isolated world");
});

test("until the box has drawn the holder lets clicks through and shows nothing; then it takes them", () => {
  const w = world();
  w.run();
  assert.equal(w.host().css("pointer-events"), "none");
  assert.equal(w.frame().css("opacity"), "0");
  assert.equal(w.fromWorker({ type: "tabvaultNoteShown" }).ok, true);
  assert.equal(w.host().css("pointer-events"), "auto");
  assert.equal(w.frame().css("opacity"), "1");
  assert.equal(w.sandbox.tabvaultNoteBox.isShown(), true);
  w.tick(w.timeouts);
  assert.ok(w.host(), "a drawn box is not removed by the draw timer");
  assert.deepEqual(w.sent, [], "a drawn box tells the worker nothing");
});

test("a box that has not drawn within the time removes its holder", () => {
  const w = world();
  w.run();
  assert.equal(w.timeouts.length, 1);
  assert.equal(w.timeouts[0].ms, 8000);
  w.tick(w.timeouts);
  assert.equal(w.host(), null);
  assert.equal(w.sandbox.tabvaultNoteBox, null);
  assert.equal(w.listeners.length, 0);
  assert.ok(w.intervals.every((t) => t.cleared));
  assert.equal(JSON.stringify(w.sent), JSON.stringify([{ type: "noteBoxNotDrawn", nonce: "0123456789abcdef0123456789abcdef" }]), "the worker is told, with the word and nothing of the page (1.8.1)");
});

test("the frame's second load removes the holder (refused, closed or reloaded: the frame left its page)", () => {
  const w = world();
  w.run();
  const frame = w.frame();
  frame.fire("load");
  assert.ok(w.host(), "the first load is the box's page");
  assert.ok(frame.focused >= 2, "the keyboard goes into the frame");
  frame.fire("load");
  assert.equal(w.host(), null);
  const shown = world();
  shown.run();
  shown.frame().fire("load");
  shown.fromWorker({ type: "tabvaultNoteShown" });
  shown.frame().fire("load");
  assert.equal(shown.host(), null, "also after it had drawn");
});

test("the worker's close removes the holder; a message from anywhere else does nothing", () => {
  const w = world();
  w.run();
  assert.equal(w.fromWorker({ type: "tabvaultNoteClose" }, { id: "another-extension" }), undefined);
  assert.equal(w.fromWorker({ type: "tabvaultNoteClose" }, { id: "ext-id", tab: { id: 5 } }), undefined, "a page or a frame of a tab is not the worker");
  assert.equal(w.fromWorker({ type: "tabvaultNoteShown" }, { id: "another-extension" }), undefined);
  assert.equal(w.host().css("pointer-events"), "none");
  assert.ok(w.host());
  assert.equal(w.fromWorker({ type: "tabvaultNoteClose" }).ok, true);
  assert.equal(w.host(), null);
  assert.equal(w.fromWorker({ type: "tabvaultNoteShown" }), undefined, "it no longer listens");
});

test("the extension updated or reloaded while a box is open: the holder notices and removes itself", () => {
  for (const gone of [undefined, "throws"]) {
    const w = world();
    w.run();
    w.fromWorker({ type: "tabvaultNoteShown" });
    assert.equal(w.intervals.length, 1);
    w.tick(w.intervals);
    assert.ok(w.host(), "alive: it stays");
    w.runtimeId = gone;
    w.tick(w.intervals);
    assert.equal(w.host(), null, `runtime id ${String(gone)}`);
  }
});

test("a second press replaces the holder; nothing is placed without the word; a failure is not reported as placed", () => {
  const w = world();
  w.run();
  const first = w.host();
  w.sandbox.tabvaultNoteInit = { nonce: "fedcba9876543210fedcba9876543210" };
  assert.equal(w.run(), true);
  assert.equal(w.root.children.length, 1);
  assert.notEqual(w.host(), first);
  assert.ok(w.frame().src.endsWith("#fedcba9876543210fedcba9876543210"));

  for (const init of [null, {}, { nonce: "" }, { nonce: 5 }]) {
    const none = world({ init });
    assert.equal(none.run(), false);
    assert.equal(none.host(), null);
  }
  const broken = world({ attachShadowThrows: true });
  assert.throws(() => broken.run());
  assert.equal(broken.host(), null, "nothing is left on the page when the holder cannot be built");
});

test("a holder closed another way (the frame left, the worker closed it) does not tell the worker its box never drew", () => {
  const w = world();
  w.run();
  const frame = w.frame();
  frame.fire("load");
  frame.fire("load");
  w.tick(w.timeouts);
  assert.deepEqual(w.sent, []);
  const w2 = world();
  w2.run();
  w2.fromWorker({ type: "tabvaultNoteClose" });
  w2.tick(w2.timeouts);
  assert.deepEqual(w2.sent, []);
});
