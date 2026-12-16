const test = require("node:test");
const assert = require("node:assert/strict");
const { DEFAULT_SETTINGS, withDefaults } = require("../lib/settings.js");

test("withDefaults fills a 1.1 store and merges autoDiscard one level deep", () => {
  const s = withDefaults({ keepSnapshots: 9, autoDiscard: { enabled: true, allowlist: ["*.example.com", 3] } });
  assert.equal(s.keepSnapshots, 9);
  assert.equal(s.badge, "total");
  assert.equal(s.recordClosed, true);
  assert.deepEqual(s.autoDiscard, { enabled: true, minutes: 60, keepPinned: true, allowlist: ["*.example.com"] });
  assert.deepEqual(withDefaults(undefined).autoDiscard, DEFAULT_SETTINGS.autoDiscard);
  assert.equal(withDefaults({ badge: "nope", autoDiscard: { minutes: 7 } }).badge, "total");
  assert.equal(withDefaults({ autoDiscard: { minutes: 7 } }).autoDiscard.minutes, 60);
  assert.equal(withDefaults({ autoDiscard: { minutes: 240, keepPinned: false } }).autoDiscard.keepPinned, false);
});

const { migrateIdleRules } = require("../lib/settings.js");

test("withDefaults: idleRules default to [] and bad rules are cleaned, never trusted", () => {
  assert.deepEqual(withDefaults({}).idleRules, []);
  const s = withDefaults({ idleRules: [
    { id: "r1", pattern: "news.example.com", idleMinutes: 60, action: "shelve", shelfId: "s1", enabled: true, previewedFor: "news.example.com|60" },
    { id: "r2", pattern: "x.example.com", idleMinutes: 7, action: "explode", enabled: "yes" },
    { id: "r3", pattern: "y.example.com", idleMinutes: 1440, action: "shelve", enabled: true },
    "junk", { pattern: "" },
  ] });
  assert.equal(s.idleRules.length, 3);
  assert.deepEqual(s.idleRules[0], { id: "r1", pattern: "news.example.com", idleMinutes: 60, action: "shelve", shelfId: "s1", enabled: true, previewedFor: "news.example.com|60" });
  assert.equal(s.idleRules[1].idleMinutes, 60);
  assert.equal(s.idleRules[1].action, "unload");
  assert.equal(s.idleRules[1].enabled, true);
  assert.equal(s.idleRules[2].enabled, false, "a shelving rule without a shelf is off");
});

test("the 1.2 allowlist migrates once into never rules; a 1.3 store is left alone", () => {
  const raw = { keepSnapshots: 9, autoDiscard: { enabled: true, minutes: 30, allowlist: ["*.tracker.example.com", "mail.example.com"] } };
  const m = migrateIdleRules(raw);
  assert.equal(m.changed, true);
  assert.deepEqual(m.settings.idleRules.map((r) => [r.pattern, r.action, r.enabled]), [["*.tracker.example.com", "never", true], ["mail.example.com", "never", true]]);
  assert.deepEqual(m.settings.autoDiscard.allowlist, raw.autoDiscard.allowlist, "the 1.2 key is kept one release for a downgrade");
  assert.equal(m.settings.keepSnapshots, 9);
  const again = migrateIdleRules(m.settings);
  assert.equal(again.changed, false, "idempotent");
  const mine = { idleRules: [{ id: "a", pattern: "x.com", idleMinutes: 15, action: "unload", enabled: true }], idleRulesVersion: 1, autoDiscard: { allowlist: ["y.com"] } };
  assert.equal(migrateIdleRules(mine).changed, false, "a 1.3 store is not touched");
  const fresh = migrateIdleRules({});
  assert.deepEqual(fresh.settings.idleRules, []);
  const savedByPageFirst = { idleRules: [], autoDiscard: { allowlist: ["z.example.com"] } };
  assert.deepEqual(migrateIdleRules(savedByPageFirst).settings.idleRules.map((r) => r.pattern), ["z.example.com"], "a page save before the worker ran does not lose the list");
});

const { ACTION_OPENS, actionBehavior } = require("../lib/settings.js");

test("actionOpens (1.5): defaults to page; a store without the key or with a bad value stays page", () => {
  assert.deepEqual(ACTION_OPENS, ["page", "panel"]);
  assert.equal(DEFAULT_SETTINGS.actionOpens, "page");
  assert.equal(withDefaults(undefined).actionOpens, "page");
  assert.equal(withDefaults({ keepSnapshots: 9, badge: "off" }).actionOpens, "page", "a 1.4 store has no key");
  assert.equal(withDefaults({ actionOpens: "popup" }).actionOpens, "page");
  assert.equal(withDefaults({ actionOpens: 1 }).actionOpens, "page");
  assert.equal(withDefaults({ actionOpens: "panel" }).actionOpens, "panel");
});

test("actionBehavior: the panel setting lets Chrome open the side panel on the click; page keeps the page", () => {
  assert.deepEqual(actionBehavior(withDefaults({})), { openPanelOnActionClick: false, title: "Open TabVault" });
  assert.deepEqual(actionBehavior(withDefaults({ actionOpens: "panel" })), { openPanelOnActionClick: true, title: "Open TabVault side panel" });
  assert.deepEqual(actionBehavior({ actionOpens: "nonsense" }), { openPanelOnActionClick: false, title: "Open TabVault" });
  assert.deepEqual(actionBehavior(undefined), { openPanelOnActionClick: false, title: "Open TabVault" });
});

test("actionBehavior (1.8.1): a tab in front with the notes badge turns Chrome's open-on-click off, so the click reaches the worker", () => {
  assert.deepEqual(actionBehavior(withDefaults({ actionOpens: "panel" }), true), { openPanelOnActionClick: false, title: "Open TabVault side panel" }, "the title stays the toolbar's");
  assert.deepEqual(actionBehavior(withDefaults({ actionOpens: "panel" }), false), { openPanelOnActionClick: true, title: "Open TabVault side panel" });
  assert.deepEqual(actionBehavior(withDefaults({}), true), { openPanelOnActionClick: false, title: "Open TabVault" }, "page mode never lets Chrome open the panel");
});

const { ACTION_MENU, ACTION_MENU_LIMIT } = require("../lib/settings.js");
test("the toolbar button's right-click menu (1.8.1): full page, side panel, Quick note, Focus, within Chrome's limit", () => {
  assert.deepEqual(ACTION_MENU.map((m) => [m.id, m.title]), [
    ["tabvault-open-page", "Open TabVault in a full page"],
    ["tabvault-open-panel", "Open TabVault in the side panel"],
    ["tabvault-quick-note", "Quick note for this site"],
    ["tabvault-focus", "Focus this window"],
  ]);
  assert.equal(ACTION_MENU_LIMIT, 6, "chrome.contextMenus.ACTION_MENU_TOP_LEVEL_LIMIT");
  assert.ok(ACTION_MENU.length <= ACTION_MENU_LIMIT);
  assert.equal(new Set(ACTION_MENU.map((m) => m.id)).size, ACTION_MENU.length, "no item twice");
  assert.equal(new Set(ACTION_MENU.map((m) => m.title)).size, ACTION_MENU.length);
  assert.ok(Object.isFrozen(ACTION_MENU) && Object.isFrozen(ACTION_MENU[0]));
});

test("bookmarks (1.6): off by default and only true turns it on; five backups kept unless 1 to 50 is stored", () => {
  assert.equal(DEFAULT_SETTINGS.bookmarks, false);
  assert.equal(withDefaults({}).bookmarks, false, "a 1.5 store has no key");
  assert.equal(withDefaults({ bookmarks: "yes" }).bookmarks, false);
  assert.equal(withDefaults({ bookmarks: true }).bookmarks, true);
  assert.equal(withDefaults({}).bookmarkBackupsKeep, 5);
  assert.equal(withDefaults({ bookmarkBackupsKeep: 12 }).bookmarkBackupsKeep, 12);
  for (const bad of [0, 51, 2.5, "7", null]) assert.equal(withDefaults({ bookmarkBackupsKeep: bad }).bookmarkBackupsKeep, 5, String(bad));
});
