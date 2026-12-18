const test = require("node:test");
const assert = require("node:assert/strict");
const { SHORTCUTS, HINTS, findShortcut, hintText } = require("../lib/shortcuts.js");

test("every shortcut has key caps and a label; no key or action is bound twice", () => {
  for (const s of SHORTCUTS) {
    assert.ok(Array.isArray(s.display) && s.display.length > 0 && s.display.every((k) => typeof k === "string" && k.trim()), `bad display in ${JSON.stringify(s)}`);
    assert.ok(typeof s.label === "string" && s.label.trim(), `missing label in ${JSON.stringify(s)}`);
    assert.ok(Array.isArray(s.keys), `keys must be an array in ${JSON.stringify(s)}`);
    if (s.action) assert.ok(s.keys.length > 0, `action ${s.action} has no key`);
  }
  const keys = SHORTCUTS.flatMap((s) => s.keys);
  assert.equal(new Set(keys).size, keys.length, `a key is bound twice: ${JSON.stringify(keys)}`);
  const actions = SHORTCUTS.filter((s) => s.action).map((s) => s.action);
  assert.equal(new Set(actions).size, actions.length, `an action appears twice: ${JSON.stringify(actions)}`);
});

test("every 1.0 binding is still in the table, plus j k x g d", () => {
  for (const key of ["/", "ArrowDown", "ArrowUp", "ArrowRight", "ArrowLeft", "Enter", " ", "Delete", "Escape", "?", "j", "k", "x", "g", "d"]) {
    assert.ok(findShortcut(key), `no shortcut for ${JSON.stringify(key)}`);
  }
  assert.equal(findShortcut("j").action, findShortcut("ArrowDown").action);
  assert.equal(findShortcut("k").action, findShortcut("ArrowUp").action);
  assert.equal(findShortcut("x").action, findShortcut(" ").action);
  assert.equal(findShortcut("q"), null);
});

test("the hint strip reads exactly as the spec says and names only bound keys", () => {
  assert.equal(hintText(), "/ search · j k move · x select · g group · d duplicates · ? all shortcuts");
  for (const [keys] of HINTS) for (const k of keys.split(" ")) assert.ok(findShortcut(k), `hint key ${k} is not bound`);
});

// 1.8.1: the browser-level commands. Chrome gives a key only when it is free, so the page shows
// the live binding (chrome.commands.getAll()), never a key from memory.
const fs = require("node:fs");
const path = require("node:path");
const { SHORTCUTS_PAGE, NO_KEY, commandKey, liveShortcuts, noNotesHint } = require("../lib/shortcuts.js");
const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "manifest.json"), "utf8"));

test("a command row's default is the manifest's suggested key; Quick note is Alt+N, and Alt+Shift+N only on a Mac", () => {
  const rows = SHORTCUTS.filter((s) => s.command);
  assert.deepEqual(rows.map((s) => s.command).sort(), ["open-tabvault", "quick-note"]);
  for (const s of rows) {
    assert.equal(s.action, null);
    assert.deepEqual(s.display, [manifest.commands[s.command].suggested_key.default], `${s.command} differs from manifest.json`);
  }
  // Alt+N everywhere but a Mac: there Option+N is the keyboard's tilde dead key, and Option+Shift+N
  // (free in Chrome for Mac, and the key 1.8.0 gave Mac users) stays.
  assert.deepEqual(manifest.commands["quick-note"].suggested_key, { default: "Alt+N", mac: "Alt+Shift+N" });
  // Chrome's own Alt+Shift keys on Windows and Linux (split view is N); a suggested key that is
  // one of them is never bound. T is known and reported, and left for the owner to rule on.
  const taken = ["A", "B", "C", "D", "I", "N", "P", "R", "W", "X", "Z"].map((k) => `Alt+Shift+${k}`).concat(["Alt+D", "Alt+E", "Alt+F"]);
  for (const [name, c] of Object.entries(manifest.commands)) {
    if (name === "open-tabvault" || !c.suggested_key) continue;
    assert.ok(!taken.includes(c.suggested_key.default), `${name}: ${c.suggested_key.default} is one of Chrome's own shortcuts`);
  }
});

test("commandKey reads the live key and answers an empty string for anything else", () => {
  const commands = [{ name: "quick-note", shortcut: "Alt+N" }, { name: "open-tabvault", shortcut: "" }, null, { name: "focus-window" }];
  assert.equal(commandKey(commands, "quick-note"), "Alt+N");
  assert.equal(commandKey(commands, "open-tabvault"), "");
  assert.equal(commandKey(commands, "focus-window"), "");
  assert.equal(commandKey(commands, "missing"), "");
  assert.equal(commandKey(undefined, "quick-note"), "");
});

test("liveShortcuts shows the live key, or says there is none and where to set one", () => {
  const live = liveShortcuts([{ name: "quick-note", shortcut: "Ctrl+Shift+9" }, { name: "open-tabvault", shortcut: "" }]);
  assert.equal(live.length, SHORTCUTS.length);
  const note = live.find((s) => s.command === "quick-note");
  assert.deepEqual(note.display, ["Ctrl+Shift+9"]);
  assert.equal(note.unbound, undefined);
  const open = live.find((s) => s.command === "open-tabvault");
  assert.deepEqual(open.display, [NO_KEY]);
  assert.equal(open.unbound, true);
  assert.equal(open.label, `Open TabVault (browser shortcut). No key is set: choose one at ${SHORTCUTS_PAGE}`);
  // Rows that are not commands are the table's own objects, untouched; the table itself is not changed.
  assert.equal(live[0], SHORTCUTS[0]);
  assert.deepEqual(SHORTCUTS.find((s) => s.command === "quick-note").display, ["Alt+N"]);
  for (const s of liveShortcuts(undefined).filter((x) => x.command)) assert.equal(s.unbound, true);
});

test("the no-notes toast names the live key, or the way to set one", () => {
  assert.equal(noNotesHint("Alt+N"), "No notes yet: press Alt+N on any page, or New note in the ⋯ menu");
  assert.equal(noNotesHint(""), "No notes yet: use New note in the ⋯ menu. The Quick note shortcut has no key: set one at chrome://extensions/shortcuts");
});

test("no text of the product names a browser-level key from memory", () => {
  // The pages read chrome.commands.getAll(); only the manifest, the table's defaults and the
  // <kbd data-command> placeholders (replaced at start) may carry the keys.
  const root = path.join(__dirname, "..");
  for (const file of ["app/app.js", "app/notes.js", "app/dialogs.js", "app/quick-note.js", "app/quick-note-frame.js", "app/quick-note-frame.html", "background.js"]) {
    const text = fs.readFileSync(path.join(root, file), "utf8");
    assert.equal(/Alt\+Shift\+[A-Z]|Alt\+N(?![a-z])/.test(text), false, `${file} names a browser shortcut`);
  }
  const html = fs.readFileSync(path.join(root, "app", "index.html"), "utf8");
  const bare = html.replace(/<kbd data-command="[a-z-]+">Alt\+(Shift\+)?[A-Z]<\/kbd>/g, "");
  assert.equal(/Alt\+Shift\+[A-Z]|Alt\+N(?![a-z])/.test(bare), false, "app/index.html names a browser shortcut outside a <kbd data-command>");
  for (const m of html.matchAll(/<kbd data-command="([a-z-]+)">([^<]+)<\/kbd>/g)) {
    assert.equal(m[2], manifest.commands[m[1]].suggested_key.default, `the placeholder of ${m[1]} differs from manifest.json`);
  }
});

test("1 2 3 (1.9) open the Tabs, Notes and Recently closed sections, from the one table", () => {
  assert.equal(findShortcut("1").action, "sectionTabs");
  assert.equal(findShortcut("2").action, "sectionNotes");
  assert.equal(findShortcut("3").action, "sectionRecent");
  for (const k of ["1", "2", "3"]) assert.ok(/section/i.test(findShortcut(k).label), k);
});
