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

const { POPUP_PATH, migrateActionOpens, popupOfferShown, ACTION_VERSION } = require("../lib/settings.js");

test("actionOpens (1.9): the popup only once the migration marked a fresh install; a store it never reached keeps the full page", () => {
  assert.deepEqual(ACTION_OPENS, ["popup", "page", "panel"]);
  assert.equal(DEFAULT_SETTINGS.actionOpens, "popup");
  assert.equal(withDefaults({ actionVersion: ACTION_VERSION }).actionOpens, "popup", "a fresh install, marked by the migration");
  assert.equal(withDefaults({ actionVersion: ACTION_VERSION, actionOpens: 1 }).actionOpens, "popup");
  assert.equal(withDefaults(undefined).actionOpens, "page", "nothing read (a failed read) never switches the button");
  assert.equal(withDefaults({}).actionOpens, "page");
  assert.equal(withDefaults({ idleRulesVersion: 1, theme: "dark" }).actionOpens, "page", "a store the migration has not reached yet");
  assert.equal(withDefaults({ actionOpens: 1 }).actionOpens, "page");
  assert.equal(withDefaults({ actionOpens: "page" }).actionOpens, "page");
  assert.equal(withDefaults({ actionOpens: "panel" }).actionOpens, "panel");
  assert.equal(withDefaults({ actionOpens: "popup" }).actionOpens, "popup");
  assert.equal(POPUP_PATH, "app/index.html?popup=1", "the popup is the TabVault page in its popup layout");
});

test("actionBehavior: one mode at a time; the popup is set only in popup mode and the panel opens by itself only in panel mode", () => {
  const page = { openPanelOnActionClick: false, title: "Open TabVault", popup: "" };
  assert.deepEqual(actionBehavior(withDefaults({ actionOpens: "page" })), page);
  assert.deepEqual(actionBehavior(withDefaults({ actionOpens: "panel" })), { openPanelOnActionClick: true, title: "Open TabVault side panel", popup: "" });
  assert.deepEqual(actionBehavior(withDefaults({ actionOpens: "popup" })), { openPanelOnActionClick: false, title: "Open TabVault", popup: POPUP_PATH });
  assert.deepEqual(actionBehavior(withDefaults({ actionVersion: ACTION_VERSION })), { openPanelOnActionClick: false, title: "Open TabVault", popup: POPUP_PATH }, "a fresh install");
  assert.deepEqual(actionBehavior(withDefaults({})), page, "a store not migrated: the full page, as before 1.9");
  assert.deepEqual(actionBehavior({ actionOpens: "nonsense" }), page, "a raw bad value is never a popup or a panel");
  assert.deepEqual(actionBehavior(undefined), page);
  for (const mode of ACTION_OPENS) {
    for (const noted of [false, true]) {
      const b = actionBehavior(withDefaults({ actionOpens: mode }), noted);
      assert.ok(!(b.popup && b.openPanelOnActionClick), `${mode}: a popup and the panel never both claim the click`);
    }
  }
});

test("actionBehavior (1.8.1): a tab in front with the notes badge turns Chrome's open-on-click off, so the click reaches the worker", () => {
  assert.deepEqual(actionBehavior(withDefaults({ actionOpens: "panel" }), true), { openPanelOnActionClick: false, title: "Open TabVault side panel", popup: "" }, "the title stays the toolbar's");
  assert.deepEqual(actionBehavior(withDefaults({ actionOpens: "panel" }), false), { openPanelOnActionClick: true, title: "Open TabVault side panel", popup: "" });
  assert.deepEqual(actionBehavior(withDefaults({ actionOpens: "page" }), true), { openPanelOnActionClick: false, title: "Open TabVault", popup: "" }, "page mode never lets Chrome open the panel");
  assert.deepEqual(actionBehavior(withDefaults({ actionOpens: "popup" }), true), { openPanelOnActionClick: false, title: "Open TabVault", popup: POPUP_PATH }, "popup mode: the popup shows the site's notes itself, so nothing flips");
});

test("migrateActionOpens (1.9): only the onInstalled reason install makes a fresh install: the popup, no offer", () => {
  for (const raw of [undefined, null, {}, { idleRules: [], idleRulesVersion: 1 }]) {
    const m = migrateActionOpens(raw, { reason: "install" });
    assert.equal(m.changed, true);
    assert.equal(m.settings.actionVersion, ACTION_VERSION);
    assert.equal("actionOpens" in m.settings, false);
    assert.equal(withDefaults(m.settings).actionOpens, "popup");
    assert.equal(popupOfferShown(withDefaults(m.settings)), false);
  }
});

test("migrateActionOpens (1.9): at worker start, an empty store with no older data waits for onInstalled; it is never switched", () => {
  for (const raw of [undefined, null, {}]) {
    const m = migrateActionOpens(raw, { olderData: false });
    assert.equal(m.changed, false);
    assert.equal(withDefaults(m.settings).actionOpens, "page");
  }
});

test("migrateActionOpens (1.9): a 1.0 to 1.2 install with no settings but older data (snapshots, recently closed) is an existing install", () => {
  const m = migrateActionOpens({}, { olderData: true });
  assert.deepEqual(m.settings, { actionOpens: "page", popupOffer: "pending", actionVersion: ACTION_VERSION });
  const u = migrateActionOpens({}, { reason: "update" });
  assert.deepEqual(u.settings, { actionOpens: "page", popupOffer: "pending", actionVersion: ACTION_VERSION }, "an update with nothing stored");
});

test("migrateActionOpens (1.9): an existing install keeps what its click did and is offered the popup once", () => {
  const was = { idleRulesVersion: 1, theme: "dark" };
  const m = migrateActionOpens(was);
  assert.equal(m.changed, true);
  assert.deepEqual(m.settings, { idleRulesVersion: 1, theme: "dark", actionOpens: "page", popupOffer: "pending", actionVersion: ACTION_VERSION }, "no key stored meant the full page");
  assert.equal(popupOfferShown(withDefaults(m.settings)), true);
  assert.equal(migrateActionOpens({ idleRulesVersion: 1, actionOpens: "panel" }).settings.actionOpens, "panel", "a side panel user keeps the side panel");
  assert.equal(migrateActionOpens({ idleRulesVersion: 1, actionOpens: "nonsense" }).settings.actionOpens, "page");
  assert.deepEqual(was, { idleRulesVersion: 1, theme: "dark" }, "the stored object is not changed in place");
  const again = migrateActionOpens(m.settings);
  assert.equal(again.changed, false, "once only");
  assert.equal(again.settings, m.settings);
  assert.equal(migrateActionOpens(m.settings, { reason: "install" }).changed, false, "a late install signal never undoes it");
  const fresh = migrateActionOpens({}, { reason: "install" }).settings;
  assert.equal(migrateActionOpens({ ...fresh, idleRulesVersion: 1 }, { olderData: true }).changed, false, "a fresh install is not made existing later");
});

test("popupOfferShown: only while pending and only when the click does not already open the popup", () => {
  assert.equal(popupOfferShown(withDefaults({ actionOpens: "page", popupOffer: "pending" })), true);
  assert.equal(popupOfferShown(withDefaults({ actionOpens: "panel", popupOffer: "pending" })), true);
  assert.equal(popupOfferShown(withDefaults({ actionOpens: "popup", popupOffer: "pending" })), false);
  assert.equal(popupOfferShown(withDefaults({ actionOpens: "page", popupOffer: "done" })), false);
  assert.equal(popupOfferShown(withDefaults({ actionOpens: "page" })), false);
  assert.equal(withDefaults({ popupOffer: "maybe" }).popupOffer, "", "an unknown value is cleaned");
  assert.equal(popupOfferShown(undefined), false);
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
