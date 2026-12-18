const test = require("node:test");
const assert = require("node:assert/strict");
const { shouldRecord, closedEntry, appendClosed, removeEntries, sections, RECENT_CAP } = require("../lib/recent.js");

const own = "chrome-extension://abc/";

test("chrome:// pages, TabVault itself and empty URLs are not recorded", () => {
  assert.equal(shouldRecord("https://a.com/", own), true);
  assert.equal(shouldRecord("file:///C:/notes.txt", own), true);
  assert.equal(shouldRecord("chrome://newtab/", own), false);
  assert.equal(shouldRecord("chrome://settings", own), false);
  assert.equal(shouldRecord(own + "app/index.html", own), false);
  assert.equal(shouldRecord("about:blank", own), false);
  assert.equal(shouldRecord("", own), false);
});

test("append puts the newest first and caps the list at 200", () => {
  let list = [];
  for (let i = 0; i < 205; i++) list = appendClosed(list, [closedEntry({ url: `https://a.com/${i}`, windowId: 1 }, { closedAt: i })]);
  assert.equal(list.length, RECENT_CAP);
  assert.equal(list[0].url, "https://a.com/204");
  assert.equal(list[199].url, "https://a.com/5");
});

test("an entry keeps url, title, favicon, window and group; a huge data: favicon is dropped", () => {
  const e = closedEntry({ url: "https://a.com/", title: "A", favIconUrl: "https://a.com/f.ico", windowId: 3 }, { groupTitle: "Work", closedAt: 9 });
  assert.equal(typeof e.id, "string");
  assert.deepEqual({ ...e, id: "x" }, { id: "x", url: "https://a.com/", title: "A", favIconUrl: "https://a.com/f.ico", windowId: 3, groupTitle: "Work", closedAt: 9 });
  assert.equal(closedEntry({ url: "https://a.com/", favIconUrl: "data:" + "x".repeat(3000) }).favIconUrl, "");
});

test("sections group one window close; remove drops entries by id", () => {
  const a = closedEntry({ url: "https://a.com/" }, { batch: "w1-5" });
  const b = closedEntry({ url: "https://b.com/" }, { batch: "w1-5" });
  const c = closedEntry({ url: "https://c.com/" });
  const s = sections([a, b, c]);
  assert.equal(s.length, 2);
  assert.equal(s[0].entries.length, 2);
  assert.equal(s[1].batch, "");
  assert.deepEqual(removeEntries([a, b, c], [a.id, c.id]).map((e) => e.url), ["https://b.com/"]);
});

test("a shelved tab is recorded once, tagged with its shelf (1.3)", () => {
  const e = closedEntry({ url: "https://a.com/", title: "A" }, { shelf: { id: "s1", name: "Reading later", extra: 1 } });
  assert.deepEqual(e.shelf, { id: "s1", name: "Reading later" });
  assert.equal("shelf" in closedEntry({ url: "https://b.com/" }), false);
});

test("a snoozed tab's entry (1.7) carries its wake time", () => {
  const e = closedEntry({ url: "https://a.com/", windowId: 1 }, { closedAt: 5, snooze: { wakeAt: 99 } });
  assert.deepEqual(e.snooze, { wakeAt: 99 });
  assert.equal(closedEntry({ url: "https://a.com/" }, { snooze: { wakeAt: "x" } }).snooze, undefined);
});

// ---- the Recently closed section (1.9) --------------------------------------------------------------
const { filterRecent } = require("../lib/recent.js");
test("filterRecent: every word must be in the title or the address, any case; no query keeps the list", () => {
  const list = [
    { id: "1", title: "Release checklist", url: "https://wiki.example.com/release" },
    { id: "2", title: "Inbox (12)", url: "https://mail.example.com/inbox" },
    { id: "3", title: "", url: "https://news.example.com/weekly" },
  ];
  assert.deepEqual(filterRecent(list, "").map((e) => e.id), ["1", "2", "3"]);
  assert.deepEqual(filterRecent(list, "  ").map((e) => e.id), ["1", "2", "3"]);
  assert.deepEqual(filterRecent(list, "RELEASE").map((e) => e.id), ["1"]);
  assert.deepEqual(filterRecent(list, "example inbox").map((e) => e.id), ["2"]);
  assert.deepEqual(filterRecent(list, "weekly").map((e) => e.id), ["3"], "the address counts when the title is empty");
  assert.deepEqual(filterRecent(list, "nothing here"), []);
  assert.deepEqual(filterRecent(undefined, "x"), []);
  assert.notEqual(filterRecent(list, ""), list, "a copy, never the stored list");
});

const { keepClosed } = require("../lib/recent.js");
test("keepClosed (1.9): a private (incognito) tab is never recorded, nor anything shouldRecord refuses", () => {
  assert.equal(keepClosed({ url: "https://a.com/", incognito: false }, own), true);
  assert.equal(keepClosed({ url: "https://a.com/" }, own), true, "a cached tab without the flag is a normal tab");
  assert.equal(keepClosed({ url: "https://a.com/", incognito: true }, own), false);
  assert.equal(keepClosed({ url: "chrome://newtab/", incognito: false }, own), false);
  assert.equal(keepClosed({ url: own + "app/index.html" }, own), false);
  assert.equal(keepClosed(null, own), false);
});

test("the list stays capped at 200, newest first, whatever arrives at once", () => {
  const old = Array.from({ length: 199 }, (_, i) => ({ id: `o${i}`, url: "https://a.com/" + i }));
  const fresh = Array.from({ length: 5 }, (_, i) => ({ id: `n${i}`, url: "https://b.com/" + i }));
  const out = appendClosed(old, fresh);
  assert.equal(out.length, RECENT_CAP);
  assert.deepEqual(out.slice(0, 5).map((e) => e.id), ["n0", "n1", "n2", "n3", "n4"]);
  assert.equal(out[out.length - 1].id, "o194");
});
