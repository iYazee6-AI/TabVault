importScripts("lib/session.js", "lib/snapshots.js", "lib/settings.js", "lib/snapstore.js", "lib/badge.js", "lib/discard-rule.js", "lib/recent.js", "lib/save-close.js", "lib/shelves.js", "lib/focus.js", "lib/bookmarks.js", "lib/dedupe.js", "lib/snooze.js", "lib/group-rules.js", "lib/tidy.js", "lib/notes.js");

const PAGE_URL = chrome.runtime.getURL("app/index.html");
const OWN_PREFIX = chrome.runtime.getURL("");
const ALARM = "tabvault-snapshot";
const TV = self.TabVault;

async function getSettings() {
  const { settings = {} } = await chrome.storage.local.get("settings");
  return TV.withDefaults(settings);
}

// Snapshot storage version 2 (lib/snapstore.js): moved over once from 1.x's single "snapshots"
// key. Every snapshot read or write waits for this, so nothing sees a half-migrated store.
// A failed migration leaves storageReady false: snapshots still go on (migrate merges them in
// on the next try), but save and close refuses, since it closes tabs on the strength of a
// snapshot (see saveAndClose).
let storageReady = false;
function runMigration() {
  return getSettings().then((s) => TV.migrate(chrome.storage.local, s.keepSnapshots)).then(() => { storageReady = true; });
}
const ready = runMigration().catch((e) => console.warn("TabVault storage migration failed", e));

// The settings, once, in one read and one write (lib/settings.js): 1.9's toolbar choice
// (migrateActionOpens: a fresh install opens the popup; an install from before keeps its click and
// is offered the popup once), then 1.3's idle rules (the 1.2 allowlist becomes never rules). It
// runs before anything reads the toolbar setting: the click's memory and applyActionBehavior wait
// for it, so an install from before 1.9 never shows the popup for a moment while it migrates.
// A fresh install is known only from onInstalled's reason "install" (1.9 review); at a worker start
// an empty store with no older data decides nothing and the button stays the full page until
// onInstalled says. Every run goes through one queue, so the start and onInstalled never write over
// each other. A read that fails changes nothing (withDefaults gives the full page to a store the
// migration has not marked). self.migrateSettings(reason) is for the e2e harness.
const OLDER_KEYS = ["snapIndex", "snapshots", "recentlyClosed", "shelfIndex", "notes"];
let settingsQueue = Promise.resolve();
function migrateSettings(reason) {
  const run = settingsQueue.then(() => chrome.storage.local.get(["settings", ...OLDER_KEYS]).then((got) => {
    const olderData = OLDER_KEYS.some((k) => got[k] !== undefined && !(Array.isArray(got[k]) && got[k].length === 0));
    const a = TV.migrateActionOpens(got.settings || {}, { reason, olderData });
    const m = TV.migrateIdleRules(a.settings);
    if (a.changed || m.changed) return chrome.storage.local.set({ settings: m.settings });
  }));
  settingsQueue = run.catch(() => {});
  return run;
}
self.migrateSettings = migrateSettings;
const settingsReady = migrateSettings().catch((e) => console.warn("TabVault settings migration failed", e));
chrome.runtime.onInstalled.addListener((details) => {
  migrateSettings(details && details.reason).catch((e) => console.warn("TabVault settings migration failed", e));
});

// ---- open the page -------------------------------------------------------
async function openPage() {
  const existing = await chrome.tabs.query({ url: PAGE_URL + "*" });
  if (existing.length) {
    const t = existing[0];
    await chrome.tabs.update(t.id, { active: true });
    await chrome.windows.update(t.windowId, { focused: true });
    return;
  }
  await chrome.tabs.create({ url: PAGE_URL });
}

// sidePanel.open must run inside the user gesture (a click, a command, a menu item), so it is
// called synchronously from the handler and nothing is awaited before it. False: no panel API or
// no window to open it in.
function openPanelIn(windowId) {
  if (!chrome.sidePanel || typeof windowId !== "number") return false;
  chrome.sidePanel.open({ windowId }).catch((e) => console.warn("TabVault side panel failed", e));
  return true;
}

// ---- the toolbar button (1.5) ---------------------------------------------------
// settings.actionOpens: "page" (the default) or "panel" (lib/settings.js actionBehavior). With
// "panel", setPanelBehavior lets Chrome open the side panel itself inside the click's gesture, and
// Chrome then sends no action.onClicked; with "page" the behaviour is off and onClicked opens the
// page. Applied at every worker start (which covers install, update and browser startup), at
// onInstalled and onStartup, and whenever the stored setting changes.
//
// The click and the notes (1.8.1): on a tab that shows the notes badge the click opens the Quick
// note box there (lib/notes.js actionClickPlan). Chrome's open-on-click would never tell the
// worker about the click, so in panel mode it is on only while the tab in front of the focused
// window has no notes badge (actionBehavior's frontNoted): there Chrome opens the panel itself,
// which needs no worker at all, so a click that finds the worker asleep still opens the panel. On
// a tab with the badge it is off, the click reaches onClicked, and the worker opens the box (an
// injection needs no gesture: the click's activeTab grant lasts until the tab navigates). The
// setting is one for the whole browser, so it follows the tab in front: on activation, focus,
// navigation, and every change of notes, settings or focus. applyActionBehavior runs one pass at a
// time; a request during a pass makes one more pass, which reads everything again.
let actionRunning = null;
let actionWanted = false;
function applyActionBehavior() {
  if (actionRunning) { actionWanted = true; return actionRunning; }
  actionRunning = (async () => {
    let b;
    do {
      actionWanted = false;
      const ctx = await loadClickCtx();
      const [front] = await chrome.tabs.query({ active: true, lastFocusedWindow: true }).catch(() => []);
      const frontNoted = Boolean(TV.noteBadge({ tab: front, notes: ctx.notes, show: ctx.settings.notesBadge, focusOn: ctx.focusOn }));
      b = TV.actionBehavior(ctx.settings, frontNoted);
      // 1.9: the popup is set or cleared here and only here, in the same pass as the panel's
      // open-on-click, so the three modes never claim the click together (actionBehavior gives a
      // popup only in popup mode and open-on-click only in panel mode). Whatever claims the click
      // is let go first: leaving popup mode the popup is cleared before the panel is switched on.
      if (!b.popup) await chrome.action.setPopup({ popup: "" });
      if (chrome.sidePanel) await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: b.openPanelOnActionClick });
      lastPanelOnClick = b.openPanelOnActionClick;
      if (b.popup) await chrome.action.setPopup({ popup: b.popup });
      await chrome.action.setTitle({ title: b.title });
    } while (actionWanted);
    return b;
  })().finally(() => { actionRunning = null; });
  return actionRunning;
}
self.applyActionBehavior = applyActionBehavior;
const applyAction = () => { applyActionBehavior().catch((e) => console.warn("TabVault toolbar setting failed", e)); };

// What a click needs to know at once, kept in memory: the settings, the notes and whether the
// focus is on. null after the worker starts until the first read ends: a click that wakes the
// worker finds it cold (MV3 stops an idle worker after about 30 seconds). Every change is copied in
// as it is reported and read again in full; the newest read wins.
let clickCtx = null;
let clickCtxGen = 0;
function loadClickCtx() {
  const gen = ++clickCtxGen;
  return settingsReady.then(() => Promise.all([getSettings(), TV.readNotes(chrome.storage.local).catch(() => []), getFocus()]).then(([settings, notes, focus]) => {
    const ctx = { settings, notes, focusOn: Boolean(focus && focus.on) };
    if (gen === clickCtxGen) clickCtx = ctx;
    return ctx;
  }));
}
function patchClickCtx(changes, area) {
  if (!clickCtx) return false;
  let touched = false;
  if (area === "local" && changes.settings) { clickCtx = { ...clickCtx, settings: TV.withDefaults(changes.settings.newValue) }; touched = true; }
  if (area === "local" && changes[TV.NOTES_KEY]) { clickCtx = { ...clickCtx, notes: TV.cleanNotes(changes[TV.NOTES_KEY].newValue) }; touched = true; }
  if (area === "session" && changes[TV.FOCUS_KEY]) { clickCtx = { ...clickCtx, focusOn: Boolean(changes[TV.FOCUS_KEY].newValue && changes[TV.FOCUS_KEY].newValue.on) }; touched = true; }
  return touched;
}
self.loadClickCtx = loadClickCtx;
self.coldClickCtx = () => { clickCtx = null; clickCtxGen++; }; // the e2e harness plays a worker the click has just woken

// The click. Decided from the tab Chrome hands over and the memory above, with nothing awaited, so
// the side panel can still be opened inside the click's gesture. A cold worker reads first and
// decides then; by that time the gesture is spent, so a panel it wants is tried once and, refused,
// the full page opens instead. The click never does nothing. The reply names what was done (the
// e2e harness calls it as self.onActionClick; Playwright cannot click the toolbar button).
function onActionClick(tab) {
  const plan = TV.actionClickPlan({ tab, ctx: clickCtx, ownPrefix: OWN_PREFIX });
  if (plan.do !== "wait") return runClickPlan(plan, tab, true);
  return loadClickCtx().then(
    (ctx) => runClickPlan(TV.actionClickPlan({ tab, ctx, ownPrefix: OWN_PREFIX }), tab, false),
    (e) => openPage().then(() => ({ ok: true, did: "page", late: true, why: "the notes could not be read: " + String((e && e.message) || e) })));
}
self.onActionClick = onActionClick;
// inGesture: still synchronous inside the click (sidePanel.open is allowed). A panel asked for
// after the gesture is tried anyway and falls back to the full page when Chrome refuses it.
function clickPanel(windowId, inGesture, fallback) {
  if (!chrome.sidePanel || !chrome.sidePanel.open || typeof windowId !== "number") return fallback("no window to open the side panel in");
  return chrome.sidePanel.open({ windowId }).then(
    () => ({ ok: true, did: "panel", late: !inGesture }),
    (e) => fallback("the side panel did not open: " + String((e && e.message) || e)));
}
// Popup mode, but the click reached the worker: Chrome had no popup set yet (the instant the
// browser starts, before applyActionBehavior ran). The setting is put in place first, so the next
// click is Chrome's own, then Chrome is asked to open the popup (chrome.action.openPopup, Chrome
// 127 and later); refused or missing, the full page opens. The click never does nothing.
function clickPopup(windowId, fallback) {
  if (!chrome.action.openPopup) { applyAction(); return fallback("this Chrome cannot open the popup from the worker"); }
  // The popup must be set before Chrome can open it (review, 1.9): the pass runs first.
  return applyActionBehavior().then(() => chrome.action.openPopup(typeof windowId === "number" ? { windowId } : {})).then(
    () => ({ ok: true, did: "popup" }),
    (e) => fallback("the popup did not open: " + String((e && e.message) || e)));
}
function runClickPlan(plan, tab, inGesture) {
  const windowId = tab && typeof tab.windowId === "number" ? tab.windowId : undefined;
  const late = !inGesture;
  const page = (why) => openPage().then(() => ({ ok: true, did: "page", late, why: why || "" }));
  const notesPage = (why) => showNotes({ host: plan.host, target: "page" }).then(() => ({ ok: true, did: "notes-page", host: plan.host, late, why: why || "" }));
  if (plan.do === "open") {
    if (plan.where === "panel") return clickPanel(windowId, inGesture, page);
    if (plan.where === "popup") return clickPopup(windowId, page);
    return page();
  }
  if (plan.do === "notes") {
    if (plan.where === "panel") {
      notesShowRequest({ host: plan.host, target: "panel", windowId });
      return clickPanel(windowId, inGesture, notesPage).then((r) => (r.did === "panel" ? { ...r, did: "notes-panel", host: plan.host } : r));
    }
    return notesPage();
  }
  // The box. The tab may have moved on during the awaits (injectNoteBox checks again): on a page
  // that can take the box it opens there; anywhere else the click opens the full page. A page that
  // refuses the script (a PDF viewer, an error page) gets the Notes section for its site.
  const t = TV.quickNoteTarget(tab, OWN_PREFIX);
  return injectNoteBox(tab, t).then(
    (r) => (r.mode === "inject" ? { ok: true, did: "box", host: r.host, late } : page("the tab moved on")),
    (e) => notesPage("the page refused the box: " + String((e && e.message) || e)));
}
chrome.action.onClicked.addListener((tab) => {
  onActionClick(tab).catch((e) => { console.warn("TabVault toolbar click failed", e); openPage().catch(() => {}); });
});
// The side panel (the same page with ?panel=1) also opens from the page's menu, the palette, the
// toolbar button's right-click menu, or this command (bind it at chrome://extensions/shortcuts).
chrome.commands.onCommand.addListener((command, tab) => {
  if (command === "open-tabvault") openPage().catch(() => {});
  if (command === "focus-window") runFocusCommand(tab && typeof tab.windowId === "number" ? tab.windowId : undefined).catch((e) => console.warn("TabVault focus failed", e));
  if (command === "open-side-panel") openPanelIn(tab && tab.windowId);
  // Quick note (1.8): runQuickNote decides where the box goes before it awaits anything.
  if (command === "quick-note") runQuickNote(tab).catch((e) => console.warn("TabVault quick note failed", e));
});
if (chrome.sidePanel) {
  chrome.sidePanel.setOptions({ path: "app/index.html?panel=1", enabled: true }).catch(() => {});
}
applyAction();
chrome.runtime.onInstalled.addListener(applyAction);
chrome.runtime.onStartup.addListener(applyAction);
chrome.storage.onChanged.addListener((changes, area) => {
  // The click's memory first, so a click right after a change already sees it.
  patchClickCtx(changes, area);
  if (area === "local" && changes.settings) {
    const was = TV.withDefaults(changes.settings.oldValue);
    const now = TV.withDefaults(changes.settings.newValue);
    if (now.actionOpens !== was.actionOpens || now.notesBadge !== was.notesBadge) applyAction();
    else loadClickCtx().catch(() => {});
    return;
  }
  if ((area === "local" && changes[TV.NOTES_KEY]) || (area === "session" && changes[TV.FOCUS_KEY])) applyAction();
});
// The tab in front changed: another tab, another window, or the tab itself went elsewhere.
// First the quick flip: when the worker is awake it already knows the settings, the notes, each
// window's active tab and each tab's address, so Chrome's open-on-click is set at once, with no
// storage read before it (a click that comes right after the switch is less likely to find the
// old setting). The full pass then reads everything again and settles it.
const activeByWindow = new Map();
let lastPanelOnClick = null;
function quickFrontBehavior(tabId, url) {
  if (!clickCtx || !chrome.sidePanel || typeof tabId !== "number") return;
  const c = url === undefined ? tabCache.get(tabId) : { url };
  if (!c) return;
  const noted = Boolean(TV.noteBadge({ tab: { url: c.url }, notes: clickCtx.notes, show: clickCtx.settings.notesBadge, focusOn: clickCtx.focusOn }));
  const want = TV.actionBehavior(clickCtx.settings, noted).openPanelOnActionClick;
  if (want === lastPanelOnClick) return;
  lastPanelOnClick = want;
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: want }).catch(() => {});
}
chrome.tabs.onActivated.addListener(({ tabId, windowId }) => {
  activeByWindow.set(windowId, tabId);
  quickFrontBehavior(tabId);
  applyAction();
});
if (chrome.windows && chrome.windows.onFocusChanged) chrome.windows.onFocusChanged.addListener((windowId) => {
  if (windowId === chrome.windows.WINDOW_ID_NONE) return;
  quickFrontBehavior(activeByWindow.get(windowId));
  applyAction();
});
chrome.windows.onRemoved.addListener((windowId) => { activeByWindow.delete(windowId); });
chrome.tabs.query({ active: true }).then((tabs) => { for (const t of tabs) if (!activeByWindow.has(t.windowId)) activeByWindow.set(t.windowId, t.id); }).catch(() => {});
chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
  if (!((info.url || info.status) && tab && tab.active)) return;
  if (activeByWindow.get(tab.windowId) === tabId) quickFrontBehavior(tabId, tab.url || tab.pendingUrl || "");
  applyAction();
});

// ---- snapshots ------------------------------------------------------------
// All writes to `snapshots` go through this queue so bursts of changes cannot interleave.
let queue = ready;
function enqueue(fn) {
  const run = queue.then(fn);
  queue = run.catch(() => {});
  return run;
}

async function captureSession() {
  const windows = await chrome.windows.getAll({ populate: true });
  const groups = chrome.tabGroups ? await chrome.tabGroups.query({}) : [];
  const info = await chrome.runtime.getPlatformInfo().catch(() => null);
  const version = (navigator.userAgent.match(/Chrome\/([\d.]+)/) || [])[1] || "";
  const { [self.TabVault.WINDOW_NAMES_KEY]: windowNames = {} } = await chrome.storage.local.get(self.TabVault.WINDOW_NAMES_KEY).catch(() => ({}));
  return self.TabVault.buildSession({ windows, groups, now: Date.now(), browser: { name: "Chrome", version, os: info && info.os }, excludeUrlPrefix: OWN_PREFIX, windowNames });
}

// opts.windowIds limits the snapshot to those windows; opts.name labels it; opts.pinned keeps it.
// Change and startup snapshots are skipped when nothing changed since the latest one.
async function takeSnapshot(reason, opts = {}) {
  return enqueue(async () => {
    let session = await captureSession();
    if (opts.windowIds) {
      const want = new Set(opts.windowIds);
      session = { ...session, windows: session.windows.filter((w) => want.has(w.id)) };
    }
    if (session.windows.length === 0) return { ok: true, skipped: true };
    const settings = await getSettings();
    if (reason === "change" || reason === "startup") {
      const latest = await TV.latestSnapshot(chrome.storage.local);
      if (latest && TV.isSameSession(latest.session, session)) return { ok: true, skipped: true };
    }
    const snap = TV.makeSnapshot(session, reason, Date.now(), opts.name || "");
    if (reason === "manual" || opts.pinned) snap.pinned = true;
    await TV.addSnapshot(chrome.storage.local, snap, settings.keepSnapshots);
    return { ok: true, id: snap.id, tabs: snap.tabs };
  });
}

// chrome.storage.session (Chrome 102+, no extra permission) tracks when the current
// run of changes started, so a steady stream of activity cannot re-arm the debounce
// forever: past a cap, the already-pending alarm is left to fire instead of being pushed out.
async function scheduleSnapshot() {
  const settings = await getSettings();
  const now = Date.now();
  const { pendingSince } = await chrome.storage.session.get("pendingSince");
  const args = { pendingSince, now, debounceSeconds: settings.debounceSeconds };
  let decision = TV.scheduleDecision(args);
  if (decision === "wait") {
    // Past the cap: leave the pending alarm to fire. If it is gone (the pendingSince clear in
    // onAlarm rejected after it fired), waiting would stop change snapshots for the session.
    const pending = await chrome.alarms.get(ALARM).catch(() => null);
    decision = TV.scheduleDecision({ ...args, alarmPending: Boolean(pending) });
  }
  if (decision === "wait") return;
  if (decision === "start") await chrome.storage.session.set({ pendingSince: now });
  const minutes = Math.max(0.5, settings.debounceSeconds / 60);
  await chrome.alarms.create(ALARM, { delayInMinutes: minutes }); // re-creating replaces the pending alarm
}

function onChange() { scheduleSnapshot().catch((e) => console.warn("TabVault schedule failed", e)); }

for (const ev of [chrome.tabs.onCreated, chrome.tabs.onRemoved, chrome.tabs.onMoved, chrome.tabs.onAttached, chrome.tabs.onDetached, chrome.windows.onCreated, chrome.windows.onRemoved]) ev.addListener(onChange);
// Title changes are deliberately not a trigger: live titles (counters, timers) would re-arm the debounce forever. Titles are captured on the next structural change.
chrome.tabs.onUpdated.addListener((_id, info) => { if (info.url || info.pinned !== undefined || info.groupId !== undefined || info.mutedInfo !== undefined) onChange(); });
if (chrome.tabGroups) for (const ev of [chrome.tabGroups.onCreated, chrome.tabGroups.onRemoved, chrome.tabGroups.onUpdated, chrome.tabGroups.onMoved]) ev.addListener(onChange);
// A window rename is a user change, like a group rename: schedule a snapshot for it.
chrome.storage.onChanged.addListener((changes, area) => { if (area === "local" && changes[self.TabVault.WINDOW_NAMES_KEY]) onChange(); });

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name !== ALARM) return;
  chrome.storage.session.remove("pendingSince").catch(() => {})
    .then(() => takeSnapshot("change"))
    .catch((e) => console.warn("TabVault snapshot failed", e));
});
// Window ids reset with the browser, so names kept in storage.local from the last run would land on
// strangers: clear them before the startup snapshot. Snapshots keep the old names for restore.
chrome.runtime.onStartup.addListener(() => {
  self.TabVault.clearWindowNames(chrome.storage.local).catch(() => {})
    .then(() => takeSnapshot("startup"))
    .catch(() => {});
});
chrome.runtime.onInstalled.addListener(() => {
  takeSnapshot("startup").catch(() => {});
});

// ---- badge ------------------------------------------------------------------
// The icon shows the tab count (or the unloaded count, or nothing: settings.badge). Updates are
// gated to one per 2 s; a gated call leaves one trailing update so a burst (ten tabs closed at
// once) still ends on the right number. The 5-minute idle alarm also refreshes it.
let badgeLastAt = 0;
let badgeTrailing = null;
async function refreshBadge() {
  const [settings, tabs, focus] = await Promise.all([getSettings(), chrome.tabs.query({}), getFocus()]);
  // Focus mode shows a dot instead of the count while it is on.
  await chrome.action.setBadgeText({ text: focus.on ? TV.FOCUS_BADGE : TV.badgeText(settings.badge, TV.countForBadge(tabs, OWN_PREFIX)) });
}
function scheduleBadge() {
  const now = Date.now();
  if (now - badgeLastAt >= 2000) {
    badgeLastAt = now;
    refreshBadge().catch((e) => console.warn("TabVault badge failed", e));
    return;
  }
  if (badgeTrailing) return;
  badgeTrailing = setTimeout(() => {
    badgeTrailing = null;
    badgeLastAt = Date.now();
    refreshBadge().catch((e) => console.warn("TabVault badge failed", e));
  }, 2000 - (now - badgeLastAt));
}
chrome.action.setBadgeBackgroundColor({ color: TV.BADGE_COLOR }).catch(() => {});
if (chrome.action.setBadgeTextColor) chrome.action.setBadgeTextColor({ color: TV.BADGE_TEXT_COLOR }).catch(() => {});
for (const ev of [chrome.tabs.onCreated, chrome.tabs.onRemoved, chrome.tabs.onAttached, chrome.tabs.onDetached, chrome.tabs.onReplaced]) ev.addListener(() => scheduleBadge());
chrome.tabs.onUpdated.addListener((_id, info) => { if (info.discarded !== undefined || info.url) scheduleBadge(); });
chrome.storage.onChanged.addListener((changes, area) => { if (area === "local" && changes.settings) scheduleBadge(); });
scheduleBadge();

// ---- idle tabs: rules, unload and shelves (1.3) ------------------------------------
// One alarm every 5 minutes (MV3 workers cannot hold timers). lib/discard-rule.js planIdle
// decides: the first enabled rule whose site pattern matches a tab (unload, shelve or never),
// else the global Unload idle tabs setting (off by default). Unloads run first, then shelves;
// at most 25 a run. A tab is closed only by a shelving rule the user dry-ran and switched on, and
// only after its shelf write was read back (lib/shelves.js executeShelve). Each run is recorded
// in storage.session for the Settings line. The same alarm refreshes the badge.
const IDLE_ALARM = "tabvault-idle";
const LAST_RUN_KEY = "autoDiscard.lastRun";

// The e2e harness moves the idle clock forward through this (as scenario Z passes `now`);
// nothing in the extension sets it.
self.idleClockOffset = 0;
function idleNow() { return Date.now() + (Number(self.idleClockOffset) || 0); }

// The settings migrations run once, at the top of this file (settingsReady); the idle rules wait for them.
const rulesReady = settingsReady;

// Every shelf write goes through this queue (the page only reads shelves).
let shelfQueue = Promise.resolve();
function shelfWrite(fn) {
  const run = shelfQueue.then(fn);
  shelfQueue = run.catch(() => {});
  return run;
}
// Bookmarks (1.6): every bookmark write (save as a folder, move to Deleted, a backup) goes through
// this queue, through lib/bookmarks.js only, and only while the Bookmarks setting is on and Chrome
// has granted the optional permission. lib/bookmarks.js never deletes a bookmark: a removal is a
// move into the "Deleted" folder.
let bookmarkQueue = Promise.resolve();
function bookmarkWrite(fn) {
  const run = bookmarkQueue.then(fn);
  bookmarkQueue = run.catch(() => {});
  return run;
}
async function bookmarkContext() {
  const settings = await getSettings();
  if (!settings.bookmarks) throw new Error("Bookmarks are off in TabVault's settings.");
  // The same check as the page: the permission can be withdrawn at chrome://extensions while the
  // setting stays on.
  if (!(await TV.bookmarksActive({ setting: settings.bookmarks, api: chrome.bookmarks, permissions: chrome.permissions }))) throw new Error("Chrome has not granted TabVault access to bookmarks.");
  return { api: TV.safeBookmarks(chrome.bookmarks), keep: settings.bookmarkBackupsKeep, version: chrome.runtime.getManifest().version };
}
function bookmarkMessage(msg) {
  return bookmarkWrite(async () => {
    const { api, keep, version } = await bookmarkContext();
    const area = chrome.storage.local;
    if (msg.type === "bmMoveToDeleted") {
      const ids = Array.isArray(msg.ids) ? msg.ids.map(String) : [];
      return { ok: true, ...(await TV.moveToDeleted(api, area, ids, { keep, version })) };
    }
    if (msg.type === "bmSaveFolder") {
      const tabs = (Array.isArray(msg.tabs) ? msg.tabs : []).map((t) => ({ url: String((t && t.url) || ""), title: String((t && t.title) || "") }));
      return { ok: true, ...(await TV.saveTabsAsFolder(api, area, { name: msg.name, tabs, keep, version })) };
    }
    if (msg.type === "bmBackup") {
      const { meta, nodes } = await TV.takeBackup(api, area, { reason: "manual", keep, version });
      return { ok: true, meta, nodes };
    }
    return { ok: false, error: "unknown bookmarks message" };
  });
}

// tab id -> { id, name } of the shelf it was just saved to: onRemoved tags its Recently closed entry.
const shelvedTabs = new Map();

async function ensureIdleAlarm() {
  const existing = await chrome.alarms.get(IDLE_ALARM).catch(() => null);
  if (!existing) await chrome.alarms.create(IDLE_ALARM, { delayInMinutes: 5, periodInMinutes: 5 });
}

async function idleInputs() {
  await rulesReady;
  const [settings, tabs, groups, windows, shelves] = await Promise.all([
    getSettings(),
    chrome.tabs.query({}),
    chrome.tabGroups ? chrome.tabGroups.query({}) : [],
    chrome.windows.getAll({}),
    TV.listShelves(chrome.storage.local).catch(() => []),
  ]);
  return { settings, tabs, groups, windows, shelfIds: new Set(shelves.map((s) => s.id)) };
}

// The plan without acting on it (the e2e harness asserts on it). force (default here, as in 1.2)
// applies the global unload setting even while it is off; rules apply whenever they are on.
async function planAutoDiscard({ now = idleNow(), force = true } = {}) {
  const input = await idleInputs();
  const plan = TV.planIdle(input.tabs, input.groups, input.settings, now, { ownPrefix: OWN_PREFIX, windows: input.windows, shelfIds: input.shelfIds, force });
  return { ...input, plan: { ...plan, ids: plan.unload } };
}

// Closes tabs after their shelf write; never the last tab of the last normal window (a New Tab
// is opened in that window first, as save and close does).
async function closeShelved(ids) {
  const windows = await chrome.windows.getAll({ populate: true, windowTypes: ["normal"] });
  const closing = new Set(ids);
  const left = windows.reduce((n, w) => n + (w.tabs || []).filter((t) => !closing.has(t.id)).length, 0);
  if (!left) {
    const w = windows.find((x) => (x.tabs || []).some((t) => closing.has(t.id)));
    if (w) await chrome.tabs.create({ windowId: w.id, active: true });
  }
  // One by one (lib/shelves.js closeEach): a tab the user closed meanwhile does not keep the rest open.
  await TV.closeEach(ids, (id) => chrome.tabs.remove(id));
}

async function shelveNow(picks, input) {
  if (!picks.length) return { shelved: 0, failed: 0 };
  const tabsById = new Map(input.tabs.map((t) => [t.id, t]));
  const groupsById = new Map(input.groups.map((g) => [g.id, g]));
  const marked = [];
  return shelfWrite(() => TV.executeShelve(chrome.storage.local, picks, {
    tabsById, groupsById, now: Date.now(),
    onSaved: (ids, shelf) => { for (const id of ids) { shelvedTabs.set(id, { id: shelf.id, name: shelf.name }); marked.push(id); } },
    removeTabs: (ids) => closeShelved(ids),
  })).finally(() => {
    // Entries whose onRemoved never came (the close failed) must not tag a later close.
    setTimeout(() => { for (const id of marked) shelvedTabs.delete(id); }, 10000);
  });
}

let discardRunning = null;
// The alarm and "Run idle rules now" (manual) apply the global setting only when it is on and
// the rules whenever they are on. force (the palette's "Discard idle tabs now", as in 1.2)
// applies the global setting even while it is off.
function runAutoDiscard({ now = idleNow(), force = false, manual = false } = {}) {
  if (discardRunning) return discardRunning;
  discardRunning = (async () => {
    const input = await idleInputs();
    const plan = TV.planIdle(input.tabs, input.groups, input.settings, now, { ownPrefix: OWN_PREFIX, windows: input.windows, shelfIds: input.shelfIds, force });
    if (!plan.eligible && !force && !manual) return { ok: true, skipped: true };
    let unloaded = 0;
    let failed = 0;
    for (const id of plan.unload) {
      try {
        const tab = await chrome.tabs.discard(id);
        if (tab) unloaded++; else failed++;
      } catch {
        failed++;
      }
    }
    const sh = await shelveNow(plan.shelve, input).catch(() => ({ shelved: 0, failed: plan.shelve.length }));
    failed += sh.failed;
    const lastRun = { at: Date.now(), unloaded, shelved: sh.shelved, failed, waiting: plan.waiting, manual: Boolean(force || manual) };
    await chrome.storage.session.set({ [LAST_RUN_KEY]: lastRun }).catch(() => {});
    scheduleBadge();
    return { ok: true, ...lastRun };
  })().finally(() => { discardRunning = null; });
  return discardRunning;
}
// Worker globals the e2e harness calls (planAutoDiscard, runAutoDiscard, runIdleRules).
self.planAutoDiscard = planAutoDiscard;
self.runIdleRules = runAutoDiscard;

// "Move to shelf…" from the page: the selected tabs, saved then closed (no rule involved).
async function shelveTabs({ tabIds, shelfId }) {
  const ids = (Array.isArray(tabIds) ? tabIds : []).map(Number).filter(Number.isInteger);
  if (!ids.length) return { ok: false, error: "no tab chosen" };
  const input = await idleInputs();
  if (!input.shelfIds.has(shelfId)) return { ok: false, error: "That shelf is gone." };
  const own = new Set(input.tabs.filter((t) => String(t.url || t.pendingUrl || "").startsWith(OWN_PREFIX)).map((t) => t.id));
  const picks = ids.filter((id) => !own.has(id)).map((id) => ({ id, shelfId, ruleId: null }));
  const r = await shelveNow(picks, input);
  return { ok: true, ...r };
}

async function idleDryRun(rule) {
  const input = await idleInputs();
  const r = TV.dryRunRule(rule, input.tabs, input.groups, input.settings, idleNow(), { ownPrefix: OWN_PREFIX, windows: input.windows, shelfIds: input.shelfIds });
  return { ok: true, matchCount: r.matchCount, action: r.action, tabs: r.tabs.map((t) => ({ id: t.id, title: t.title || "", url: t.url || "" })) };
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name !== IDLE_ALARM) return;
  scheduleBadge();
  runAutoDiscard().catch((e) => console.warn("TabVault idle rules failed", e));
  // 1.7: the same tick is the snooze fallback (a lost or missed snooze alarm wakes here) and the
  // weekly tidy's check.
  wakeDue().catch((e) => console.warn("TabVault snooze wake failed", e));
  tidyCheck().catch((e) => console.warn("TabVault tidy check failed", e));
});
ensureIdleAlarm().catch(() => {});

// ---- recently closed -----------------------------------------------------------
// tabs.onRemoved carries no URL, so the worker keeps what it knows about each open tab in a
// memory cache (seeded at start, kept by tab events). A tab closed while the worker slept is
// looked up in the latest snapshot of this browser session instead. A tab closed on its own is
// appended at once; the tabs of a closing window are appended together on windows.onRemoved.
const tabCache = new Map();
const groupTitles = new Map();
const closingWindows = new Map();
const SESSION_START_KEY = "sessionStartedAt";

function cacheTab(t) {
  if (!t || typeof t.id !== "number") return;
  tabCache.set(t.id, { url: t.url || t.pendingUrl || "", title: t.title || "", favIconUrl: t.favIconUrl || "", windowId: t.windowId, groupId: t.groupId, incognito: Boolean(t.incognito) });
}
chrome.tabs.query({}).then((tabs) => { for (const t of tabs) if (!tabCache.has(t.id)) cacheTab(t); }).catch(() => {});
if (chrome.tabGroups) {
  chrome.tabGroups.query({}).then((gs) => { for (const g of gs) groupTitles.set(g.id, g.title || ""); }).catch(() => {});
  chrome.tabGroups.onCreated.addListener((g) => groupTitles.set(g.id, g.title || ""));
  chrome.tabGroups.onUpdated.addListener((g) => groupTitles.set(g.id, g.title || ""));
}
// Marks when this browser session began, so the snapshot fallback never matches a tab id
// from an earlier session (ids reset with the browser; storage.session is cleared with it).
chrome.storage.session.get(SESSION_START_KEY).then((r) => {
  if (r[SESSION_START_KEY] === undefined) return chrome.storage.session.set({ [SESSION_START_KEY]: Date.now() });
}).catch(() => {});
chrome.tabs.onCreated.addListener(cacheTab);
chrome.tabs.onUpdated.addListener((_id, _info, tab) => cacheTab(tab));
chrome.tabs.onAttached.addListener((id, info) => { const c = tabCache.get(id); if (c) c.windowId = info.newWindowId; });
chrome.tabs.onReplaced.addListener((added, removed) => {
  tabCache.delete(removed);
  chrome.tabs.get(added).then(cacheTab).catch(() => {});
});

let recentQueue = Promise.resolve();
function recentWrite(fn) {
  const run = recentQueue.then(fn);
  recentQueue = run.catch(() => {});
  return run;
}

async function appendRecent(entries) {
  const list = entries.filter((e) => e && TV.shouldRecord(e.url, OWN_PREFIX));
  if (!list.length) return;
  const settings = await getSettings();
  if (!settings.recordClosed) return;
  await recentWrite(async () => {
    const { [TV.RECENT_KEY]: current = [] } = await chrome.storage.local.get(TV.RECENT_KEY);
    await chrome.storage.local.set({ [TV.RECENT_KEY]: TV.appendClosed(current, list) });
  });
}

// What was known about a tab that just closed: the cache, else the latest snapshot taken in
// this browser session.
async function describeClosed(tabId, cached) {
  if (cached && cached.url) return { ...cached, groupTitle: groupTitles.get(cached.groupId) || "" };
  const [snap, started] = await Promise.all([
    TV.latestSnapshot(chrome.storage.local).catch(() => null),
    chrome.storage.session.get(SESSION_START_KEY).then((r) => r[SESSION_START_KEY], () => undefined),
  ]);
  if (!snap || started === undefined || snap.takenAt < started) return null;
  for (const w of snap.session.windows) {
    const t = w.tabs.find((x) => x.id === tabId);
    if (!t) continue;
    const g = t.groupId === null ? null : (w.groups || []).find((x) => x.id === t.groupId);
    return { url: t.url, title: t.title, favIconUrl: t.favIconUrl, windowId: w.id, groupTitle: g ? g.title : "", incognito: Boolean(w.incognito) };
  }
  return null;
}

function flushClosingWindow(windowId) {
  const bucket = closingWindows.get(windowId);
  if (!bucket) return;
  closingWindows.delete(windowId);
  clearTimeout(bucket.timer);
  const closedAt = Date.now();
  Promise.all(bucket.items).then((infos) => {
    const batch = `w${windowId}-${closedAt}`;
    return appendRecent(infos.filter((info) => TV.keepClosed(info, OWN_PREFIX)).map((info) => TV.closedEntry(info, { groupTitle: info.groupTitle, closedAt, batch, shelf: info.shelf, snooze: info.snooze })));
  }).catch((e) => console.warn("TabVault recently-closed failed", e));
}

chrome.tabs.onRemoved.addListener((tabId, info) => {
  const cached = tabCache.get(tabId);
  tabCache.delete(tabId);
  // A tab an idle rule or "Move to shelf" just saved: its entry says which shelf (1.3).
  const shelf = shelvedTabs.get(tabId) || null;
  shelvedTabs.delete(tabId);
  // A tab just snoozed (1.7): its entry says until when.
  const snooze = snoozedTabs.get(tabId) || null;
  snoozedTabs.delete(tabId);
  const described = describeClosed(tabId, cached).catch(() => null).then((d) => (d && shelf ? { ...d, shelf } : d)).then((d) => (d && snooze ? { ...d, snooze } : d));
  if (info && info.isWindowClosing) {
    let bucket = closingWindows.get(info.windowId);
    if (!bucket) {
      // windows.onRemoved normally flushes this; the timer covers a missed event.
      bucket = { items: [], timer: setTimeout(() => flushClosingWindow(info.windowId), 2000) };
      closingWindows.set(info.windowId, bucket);
    }
    bucket.items.push(described);
    return;
  }
  described.then((d) => (d && TV.keepClosed(d, OWN_PREFIX) ? appendRecent([TV.closedEntry(d, { groupTitle: d.groupTitle, closedAt: Date.now(), shelf: d.shelf, snooze: d.snooze })]) : null))
    .catch((e) => console.warn("TabVault recently-closed failed", e));
});
chrome.windows.onRemoved.addListener((windowId) => flushClosingWindow(windowId));

// ---- move to a new window (1.9 review) ----------------------------------------------
// The selection bar's Move to New window, from the page, the panel or the popup: one message, so a
// popup that closes the moment the new window takes the focus cannot cut the move in half. The
// window is made unfocused, every tab is moved, then it comes to the front.
async function moveToNewWindow({ tabIds, incognito } = {}) {
  const asked = (Array.isArray(tabIds) ? tabIds : []).filter(Number.isInteger);
  // Only the tabs that still exist: one closed meanwhile would fail the whole move and leave the
  // first tab alone in the new window (re-review, 1.9).
  const live = await Promise.all(asked.map((id) => chrome.tabs.get(id).then(() => id, () => null)));
  const ids = live.filter((id) => id !== null);
  if (!ids.length) return { ok: false, error: asked.length ? "those tabs are closed" : "no tab chosen" };
  const w = await chrome.windows.create({ tabId: ids[0], incognito: incognito === true, focused: false });
  if (ids.length > 1) await chrome.tabs.move(ids.slice(1), { windowId: w.id, index: -1 });
  await chrome.windows.update(w.id, { focused: true }).catch(() => {});
  return { ok: true, windowId: w.id, moved: ids.length };
}

// ---- save and close --------------------------------------------------------------
// The page has already confirmed with the count (never skipped). A kept snapshot of the chosen
// windows comes first; only the tabs it saved are closed (lib/save-close.js).
async function saveAndClose({ windowIds, name }) {
  const ids = (Array.isArray(windowIds) ? windowIds : []).map(Number).filter(Number.isInteger);
  if (!ids.length) return { ok: false, error: "no window chosen" };
  await ready;
  if (!storageReady) await enqueue(runMigration).catch((e) => console.warn("TabVault storage migration failed again", e));
  if (!storageReady) return { ok: false, error: "TabVault could not finish upgrading its snapshot storage, so nothing was saved or closed. Restart the browser and try again." };
  const saved = await takeSnapshot("save-close", { windowIds: ids, name, pinned: true });
  if (!saved.ok || saved.skipped) return { ok: true, skipped: true, closed: 0 };
  const snap = await TV.getSnapshot(chrome.storage.local, saved.id);
  const savedTabIds = snap.session.windows.flatMap((w) => w.tabs.map((t) => t.id));
  const all = await chrome.windows.getAll({ populate: true });
  const plan = TV.planSaveClose({ windows: all.map((w) => ({ id: w.id, tabIds: (w.tabs || []).map((t) => t.id) })), targetIds: ids, savedTabIds });
  if (plan.keepOpenWindowId !== null) await chrome.tabs.create({ windowId: plan.keepOpenWindowId, active: true });
  if (plan.tabIds.length) await chrome.tabs.remove(plan.tabIds);
  return { ok: true, closed: plan.count, snapshotId: saved.id };
}

// ---- focus mode (1.4) -----------------------------------------------------------------
// One window stays sharp; every tab of every other window gets a veil (app/focus-veil.js: a blur
// and a lift pill) through chrome.scripting, which needs the optional <all_urls> host permission.
// The page asks for it once (app/dialogs.js focus); without it the other windows are minimised
// instead. The state lives in storage.session (lib/focus.js FOCUS_KEY), so a worker restart keeps
// it; every write goes through focusWrite. Nothing is read from any page.
const FOCUS_MENU = "tabvault-focus";
const VEIL_FILE = "app/focus-veil.js";
let focusQueue = Promise.resolve();
function focusWrite(fn) {
  const run = focusQueue.then(fn);
  focusQueue = run.catch(() => {});
  return run;
}
async function getFocus() {
  const r = await chrome.storage.session.get(TV.FOCUS_KEY).catch(() => ({}));
  return r[TV.FOCUS_KEY] || TV.FOCUS_OFF;
}
async function setFocus(state) {
  await chrome.storage.session.set({ [TV.FOCUS_KEY]: state });
  chrome.contextMenus.update(FOCUS_MENU, { title: state.on ? "Lift the focus" : "Focus this window" }).catch(() => {});
  refreshBadge().catch(() => {});
}
// The e2e harness sets self.focusPermissionOverride to false to walk the declined path; nothing
// in the extension sets it.
async function canVeil() {
  if (self.focusPermissionOverride === false) return false;
  if (!chrome.scripting) return false;
  return chrome.permissions.contains({ origins: TV.FOCUS_ORIGINS }).catch(() => false);
}
// The veil's element name: a random custom-element name made once per install and kept in
// storage.local (so a later version can still find and remove the veils an earlier one drew),
// never an id a page could look for. lib/focus.js veilTagFrom builds it.
let veilTag = null;
async function getVeilTag() {
  if (veilTag) return veilTag;
  const { [TV.FOCUS_TAG_KEY]: stored } = await chrome.storage.local.get(TV.FOCUS_TAG_KEY).catch(() => ({}));
  if (TV.isVeilTag(stored)) return (veilTag = stored);
  veilTag = TV.veilTagFrom(crypto.getRandomValues(new Uint8Array(12)));
  await chrome.storage.local.set({ [TV.FOCUS_TAG_KEY]: veilTag }).catch(() => {});
  return veilTag;
}
async function veilTab(tabId) {
  try {
    const tag = await getVeilTag();
    // The tag goes into this extension's isolated world first; the page never sees it.
    await chrome.scripting.executeScript({ target: { tabId }, func: (t) => { globalThis.tabvaultVeilTag = t; }, args: [tag] });
    await chrome.scripting.executeScript({ target: { tabId }, files: [VEIL_FILE] });
    return true;
  } catch {
    return false; // a PDF viewer, an error page, a page that refuses: counted on the page
  }
}
async function unveilTab(tabId) {
  const tag = await getVeilTag();
  return chrome.scripting.executeScript({
    target: { tabId },
    func: (t) => { for (const h of document.querySelectorAll(t)) h.remove(); globalThis.tabvaultVeil = null; },
    args: [tag],
  }).catch(() => {});
}

async function startVeil(windowId) {
  const windows = await chrome.windows.getAll({ populate: true });
  const plan = TV.planVeil(windows, windowId, OWN_PREFIX);
  const results = await Promise.all(plan.veil.map((id) => veilTab(id).then((ok) => ({ id, ok }))));
  const skipped = plan.skip.concat(results.filter((r) => !r.ok).map((r) => r.id));
  const state = TV.startState(windowId, "veil", Date.now());
  await setFocus(skipped.reduce((s, id) => TV.withSkipped(s, id, true), state));
  return { ok: true, mode: "veil", veiled: results.filter((r) => r.ok).length, skipped: skipped.length, waiting: plan.unloaded.length };
}
async function startMinimize(windowId) {
  const windows = await chrome.windows.getAll({});
  const plan = TV.minimizePlan(windows, windowId);
  for (const w of plan) await chrome.windows.update(w.id, { state: "minimized" }).catch(() => {});
  await chrome.windows.update(windowId, { focused: true }).catch(() => {});
  await setFocus(TV.startState(windowId, "minimize", Date.now(), { minimized: plan }));
  return { ok: true, mode: "minimize", minimized: plan.length };
}
async function liftNow() {
  const state = await getFocus();
  if (!state.on) return { ok: true, lifted: false };
  await setFocus(TV.FOCUS_OFF);
  if (state.mode === "minimize") {
    for (const w of state.minimized || []) await chrome.windows.update(w.id, { state: w.state }).catch(() => {});
    await chrome.windows.update(state.windowId, { focused: true }).catch(() => {});
  } else if (chrome.scripting) {
    const tabs = await chrome.tabs.query({});
    await Promise.all(tabs.filter((t) => TV.isVeilable(t.url)).map((t) => unveilTab(t.id)));
  }
  return { ok: true, lifted: true };
}
function liftFocus() { return focusWrite(liftNow); }

// mode: "veil", "minimize", or undefined to decide here: the veil when the permission is
// granted, the minimise fallback when the user chose it, else "ask" (the caller opens the page).
function startFocus(windowId, mode) {
  return focusWrite(async () => {
    if (typeof windowId !== "number") return { ok: false, error: "no window to focus" };
    await liftNow();
    if (mode === undefined) {
      if (await canVeil()) mode = "veil";
      else {
        const { [TV.FOCUS_FALLBACK_KEY]: fallback } = await chrome.storage.local.get(TV.FOCUS_FALLBACK_KEY).catch(() => ({}));
        if (fallback !== "minimize") return { ok: true, ask: true };
        mode = "minimize";
      }
    }
    if (mode === "veil" && !(await canVeil())) return { ok: false, error: "Focus mode needs the permission to draw on your other windows" };
    return mode === "minimize" ? startMinimize(windowId) : startVeil(windowId);
  });
}

// The command: from the shortcut, the toolbar menu or the page. The same window lifts the focus,
// another window moves it there; the first use without the permission opens the page's question
// in that window. The e2e harness calls it as self.runFocusCommand.
async function runFocusCommand(windowId) {
  if (typeof windowId !== "number") {
    const w = await chrome.windows.getLastFocused().catch(() => null);
    windowId = w ? w.id : undefined;
  }
  const action = TV.focusCommand(await getFocus(), windowId);
  if (action === "lift") return liftFocus();
  const r = await startFocus(windowId);
  if (r && r.ask) await chrome.tabs.create({ windowId, url: `${PAGE_URL}?focus=${windowId}`, active: true });
  return r;
}
self.runFocusCommand = runFocusCommand;
self.liftFocus = liftFocus;

// A tab that loads, opens or moves while the veil is on gets it (another window) or loses it
// (the focused window); one that cannot take it is counted.
function onFocusTab(tab) {
  if (!tab || typeof tab.id !== "number") return;
  focusWrite(async () => {
    const state = await getFocus();
    if (!state.on || state.mode !== "veil") return;
    const win = tab.windowId === state.windowId ? null : await chrome.windows.get(tab.windowId).catch(() => null);
    const action = TV.tabAction(state, tab, OWN_PREFIX, win);
    if (action === "none") return;
    if (action === "unveil") {
      await unveilTab(tab.id);
      if ((state.skipped || []).includes(tab.id)) await setFocus(TV.withSkipped(state, tab.id, false));
      return;
    }
    const ok = action === "veil" ? await veilTab(tab.id) : false;
    const was = (state.skipped || []).includes(tab.id);
    if (was === !ok) return;
    await setFocus(TV.withSkipped(state, tab.id, !ok));
  }).catch(() => {});
}
chrome.tabs.onCreated.addListener((tab) => { if (tab.status === "complete") onFocusTab(tab); });
chrome.tabs.onUpdated.addListener((_id, info, tab) => { if (info.status === "complete") onFocusTab(tab); });
chrome.tabs.onAttached.addListener((id) => { chrome.tabs.get(id).then(onFocusTab, () => {}); });
chrome.tabs.onRemoved.addListener((id) => {
  focusWrite(async () => {
    const state = await getFocus();
    if (state.on && (state.skipped || []).includes(id)) await setFocus(TV.withSkipped(state, id, false));
  }).catch(() => {});
});
chrome.windows.onRemoved.addListener((windowId) => {
  focusWrite(async () => {
    const state = await getFocus();
    if (state.on && state.windowId === windowId) await liftNow();
  }).catch(() => {});
});
// The user took the permission back: the veils cannot be lifted from here any more (each pill
// still removes its own), so the state is cleared.
chrome.permissions.onRemoved.addListener(() => {
  focusWrite(async () => {
    const state = await getFocus();
    if (state.on && state.mode === "veil" && !(await canVeil())) await setFocus(TV.FOCUS_OFF);
  }).catch(() => {});
});

// The toolbar button's right-click menu (1.5; 1.8.1 order and words, lib/settings.js ACTION_MENU):
// the full page and the side panel, whatever the toolbar setting and the click do; Quick note for
// the site in front (the same as the shortcut; a menu click grants activeTab as the key does);
// then Focus mode's item (1.4). Every place the click can lead stays one right-click away.
const MENU_PANEL = "tabvault-open-panel";
const MENU_PAGE = "tabvault-open-page";
const MENU_NOTE = "tabvault-quick-note";
function createActionMenu() {
  chrome.contextMenus.removeAll(() => {
    for (const item of TV.ACTION_MENU.slice(0, TV.ACTION_MENU_LIMIT)) {
      chrome.contextMenus.create({ id: item.id, title: item.title, contexts: ["action"] }, () => {
        void chrome.runtime.lastError; // a second create during a quick reload: the item is there already
        if (item.id === FOCUS_MENU) getFocus().then((s) => { if (s.on) chrome.contextMenus.update(FOCUS_MENU, { title: "Lift the focus" }).catch(() => {}); }, () => {});
      });
    }
  });
}
// An update or a reload while the focus is on drops the worker's state but not the veils already
// drawn in the pages (each pill would lift only its own), and a restored browser session may carry
// a stale state: so at install, update, reload and startup the state is cleared and every veil in
// every tab the permission reaches is removed (found by the install's element name, which
// storage.local keeps across versions). The e2e harness calls it as self.focusSweep.
function focusSweep() {
  return focusWrite(async () => {
    await setFocus(TV.FOCUS_OFF).catch(() => {});
    if (!(await canVeil())) return { ok: true, swept: 0 };
    const tabs = await chrome.tabs.query({});
    const reach = tabs.filter((t) => TV.isVeilable(t.url));
    await Promise.all(reach.map((t) => unveilTab(t.id)));
    return { ok: true, swept: reach.length };
  });
}
self.focusSweep = focusSweep;
chrome.runtime.onInstalled.addListener(() => { createActionMenu(); focusSweep().catch(() => {}); });
chrome.runtime.onStartup.addListener(() => { createActionMenu(); focusSweep().catch(() => {}); });
// sidePanel.open is called synchronously here (the menu click's gesture). The e2e harness calls it
// as self.onActionMenu; the return value names what was done.
function onActionMenu(info, tab) {
  const windowId = tab && typeof tab.windowId === "number" ? tab.windowId : undefined;
  if (info.menuItemId === MENU_PANEL) {
    if (openPanelIn(windowId)) return "panel";
    console.warn("TabVault side panel failed: no window");
    return "none";
  }
  if (info.menuItemId === MENU_PAGE) {
    openPage().catch((e) => console.warn("TabVault open failed", e));
    return "page";
  }
  if (info.menuItemId === MENU_NOTE) {
    // An incognito tab: Quick note shows nothing there, so the item opens the TabVault page.
    if (TV.menuNoteAction(tab, OWN_PREFIX) === "page") {
      openPage().catch((e) => console.warn("TabVault open failed", e));
      return "page";
    }
    // runQuickNote decides before it awaits anything (the panel fallback needs this gesture).
    runQuickNote(tab).catch((e) => console.warn("TabVault quick note failed", e));
    return "note";
  }
  if (info.menuItemId === FOCUS_MENU) {
    runFocusCommand(windowId).catch((e) => console.warn("TabVault focus failed", e));
    return "focus";
  }
  return "none";
}
self.onActionMenu = onActionMenu;
chrome.contextMenus.onClicked.addListener(onActionMenu);

// ---- snooze (1.7) -------------------------------------------------------------------
// A tab put away until a time (lib/snooze.js). The list lives in storage.local "snoozed" and
// every write goes through snoozeWrite; the entries are written and read back before any tab is
// closed. One alarm is set to the earliest wake time; the worker also wakes what is due at every
// start, at browser startup and on the 5-minute idle tick, so a wake missed while the browser
// was closed or an alarm that was lost still happens. An entry is marked woken only after its
// tab exists; a failed wake stays listed with its error and is tried again.
const SNOOZE_ALARM = "tabvault-snooze";
let snoozeQueue = Promise.resolve();
function snoozeWrite(fn) {
  const run = snoozeQueue.then(fn);
  snoozeQueue = run.catch(() => {});
  return run;
}
// The e2e harness moves the snooze clock forward through this; nothing in the extension sets it.
self.snoozeClockOffset = 0;
function snoozeNow() { return Date.now() + (Number(self.snoozeClockOffset) || 0); }
// tab id -> { wakeAt } of a tab just snoozed: onRemoved tags its Recently closed entry.
const snoozedTabs = new Map();
// Tabs a wake just created: Chrome may report them activated (the first tab of a new window),
// which is not the user looking at them.
const wakingTabs = new Set();
// Tab ids of woken entries, so tabs.onActivated reads storage only when it matters.
let wokenTabIds = new Set();
function rememberWoken(list) { wokenTabIds = new Set(TV.woken(list).map((e) => e.tabId)); }
// This browser run (the recently-closed marker in storage.session, cleared with the browser):
// an entry goes back into its window only within the run it was snoozed in. null when unknown.
async function browserRun() {
  const r = await chrome.storage.session.get(SESSION_START_KEY).catch(() => ({}));
  return r[SESSION_START_KEY] === undefined ? null : r[SESSION_START_KEY];
}

async function armSnoozeAlarm(list) {
  const next = TV.nextWakeAt(list);
  if (next === null) { await chrome.alarms.clear(SNOOZE_ALARM).catch(() => {}); return; }
  const when = Math.max(Date.now() + 1000, next - (Number(self.snoozeClockOffset) || 0));
  await chrome.alarms.create(SNOOZE_ALARM, { when });
}

// The whole snooze runs inside the snooze queue: a second request for the same tabs (a double
// click) starts only after the first one closed them, and skips any tab id already being snoozed
// or just snoozed (snoozedTabs), so one tab never makes two entries.
async function snoozeTabs({ tabIds, wakeAt }) {
  const asked = (Array.isArray(tabIds) ? tabIds : []).map(Number).filter(Number.isInteger);
  if (!asked.length) return { ok: false, error: "no tab chosen" };
  const at = Number(wakeAt);
  const err = TV.wakeError(at, snoozeNow());
  if (err) return { ok: false, error: err };
  return snoozeWrite(async () => {
    const ids = TV.freshSnoozeIds(asked, new Set(snoozedTabs.keys()));
    const already = new Set(asked).size - ids.length;
    const tabs = (await Promise.all(ids.map((id) => chrome.tabs.get(id).catch(() => null)))).filter(Boolean);
    const groups = chrome.tabGroups ? await chrome.tabGroups.query({}) : [];
    const made = TV.snoozeEntries(tabs, new Map(groups.map((g) => [g.id, g])), { wakeAt: at, now: Date.now(), ownPrefix: OWN_PREFIX, run: await browserRun() });
    const skipped = made.skipped + (ids.length - tabs.length);
    if (!made.entries.length) return { ok: true, snoozed: 0, skipped, already };
    // Written and read back first: a failed write closes nothing.
    const list = await TV.appendSnoozes(chrome.storage.local, made.entries);
    await armSnoozeAlarm(list);
    made.tabIds.forEach((id) => snoozedTabs.set(id, { wakeAt: at }));
    setTimeout(() => { for (const id of made.tabIds) snoozedTabs.delete(id); }, 10000);
    await closeShelved(made.tabIds);
    // A tab Chrome did not close (it refuses edits while a tab is dragged) is still open: its
    // entry is taken out again (read back), so it never comes back as a second copy.
    const stillOpen = new Set((await Promise.all(made.tabIds.map((id) => chrome.tabs.get(id).then(() => id, () => null)))).filter((x) => x !== null));
    if (!stillOpen.size) return { ok: true, snoozed: made.entries.length, skipped, already, wakeAt: at };
    const drop = made.entries.filter((_, i) => stillOpen.has(made.tabIds[i])).map((e) => e.id);
    for (const id of stillOpen) snoozedTabs.delete(id);
    const back = await TV.writeSnoozes(chrome.storage.local, TV.removeEntries(await TV.readSnoozes(chrome.storage.local), drop));
    rememberWoken(back);
    await armSnoozeAlarm(back);
    return { ok: true, snoozed: made.entries.length - drop.length, skipped, already, notClosed: drop.length, wakeAt: at };
  });
}

// Opens one bucket of the wake plan: into its window, or (windowId null) into one new window.
// Pinned and group state come back; a group of the same name and colour is joined.
async function openSnoozeBucket(bucket) {
  const out = { woke: [], failed: [], error: "" };
  let windowId = bucket.windowId;
  const groups = windowId !== null && chrome.tabGroups ? await chrome.tabGroups.query({ windowId }).catch(() => []) : [];
  const made = new Map();
  for (const e of bucket.entries) {
    let tab;
    try {
      if (windowId === null) {
        const w = await chrome.windows.create({ url: e.url, focused: false });
        windowId = w.id;
        tab = (w.tabs && w.tabs[0]) || (await chrome.tabs.query({ windowId }))[0];
        if (e.pinned) await chrome.tabs.update(tab.id, { pinned: true }).catch(() => {});
      } else {
        tab = await chrome.tabs.create({ windowId, url: e.url, active: false, pinned: e.pinned });
      }
    } catch (err) {
      out.failed.push(e.id);
      out.error = String((err && err.message) || err);
      continue;
    }
    wakingTabs.add(tab.id);
    setTimeout(() => wakingTabs.delete(tab.id), 5000);
    out.woke.push({ id: e.id, tabId: tab.id });
    if (!e.group || e.pinned || !chrome.tabGroups) continue;
    // The tab is back; a group that cannot be made is not a reason to open it twice.
    try {
      const key = `${e.group.title}|${e.group.color}`;
      let gid = made.get(key);
      if (gid === undefined) {
        const hit = groups.find((g) => (g.title || "") === e.group.title && g.color === e.group.color);
        gid = hit ? hit.id : null;
      }
      if (gid !== null) await chrome.tabs.group({ tabIds: [tab.id], groupId: gid });
      else {
        gid = await chrome.tabs.group({ tabIds: [tab.id], createProperties: { windowId } });
        await chrome.tabGroups.update(gid, { title: e.group.title, color: e.group.color });
      }
      made.set(key, gid);
    } catch (err) {
      console.warn("TabVault snooze: the group could not be made again", err);
    }
  }
  return out;
}

// ids: wake these now (Wake now, the palette); otherwise every entry that is due.
function wakeDue({ ids = null, now = snoozeNow() } = {}) {
  return snoozeWrite(async () => {
    const area = chrome.storage.local;
    const stored = await TV.readSnoozes(area);
    let list = TV.pruneWoken(stored, now);
    // A wake cut short last time (its entries still "waking"): woken when its tab is open,
    // else one failed try, so it is opened again only under the retry cap, never twice.
    let dirty = list.length !== stored.length;
    if (list.some((e) => typeof e.waking === "number")) {
      const open = await chrome.tabs.query({}).catch(() => []);
      const r = TV.resolveWaking(list, open, Date.now());
      list = r.list;
      dirty = dirty || r.changed;
    }
    const want = Array.isArray(ids) ? new Set(ids.map(String)) : null;
    const pick = want ? TV.sleeping(list).filter((e) => want.has(e.id)) : TV.dueEntries(list, now);
    if (pick.length) {
      const windows = await chrome.windows.getAll({ windowTypes: ["normal"] }).catch(() => []);
      const live = new Set(windows.filter((w) => !w.incognito).map((w) => w.id));
      const run = await browserRun();
      // Each entry is written as "waking" and read back before its tab opens (wakeEntries); an
      // entry whose mark could not be written is not opened.
      const r = await TV.wakeEntries(area, list, pick, async (go) => {
        const out = { woke: [], failed: [], error: "" };
        for (const bucket of TV.wakePlan(go, live, run)) {
          const b = await openSnoozeBucket(bucket);
          out.woke.push(...b.woke);
          out.failed.push(...b.failed);
          if (b.error) out.error = b.error;
        }
        return out;
      }, Date.now());
      rememberWoken(r.list);
      await armSnoozeAlarm(r.list);
      return { ok: true, woke: r.woke.length, failed: r.failed.length, error: r.error };
    }
    if (dirty) list = await TV.writeSnoozes(area, list);
    rememberWoken(list);
    await armSnoozeAlarm(list);
    return { ok: true, woke: 0, failed: 0 };
  });
}
self.wakeDueSnoozes = wakeDue;

function snoozeEdit(change) {
  return snoozeWrite(async () => {
    const area = chrome.storage.local;
    const list = change(await TV.readSnoozes(area));
    if (list.error) return { ok: false, error: list.error };
    const back = await TV.writeSnoozes(area, list);
    rememberWoken(back);
    await armSnoozeAlarm(back);
    return { ok: true };
  });
}
function snoozeReschedule({ ids, wakeAt }) {
  const at = Number(wakeAt);
  const err = TV.wakeError(at, snoozeNow());
  if (err) return Promise.resolve({ ok: false, error: err });
  return snoozeEdit((list) => TV.reschedule(list, (Array.isArray(ids) ? ids : []).map(String), at));
}
// Cancel forgets the snooze without opening the tab. The page asks first, and says plainly when
// Recently closed has no copy of the page (recording off, or pushed past its cap).
function snoozeCancel({ ids }) {
  return snoozeEdit((list) => TV.removeEntries(list, (Array.isArray(ids) ? ids : []).map(String)));
}

chrome.tabs.onActivated.addListener(({ tabId }) => {
  if (!wokenTabIds.has(tabId) || wakingTabs.has(tabId)) return;
  snoozeWrite(async () => {
    const r = TV.markSeen(await TV.readSnoozes(chrome.storage.local), tabId);
    if (r.changed) await TV.writeSnoozes(chrome.storage.local, r.list);
    rememberWoken(r.list);
  }).catch(() => {});
});
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === SNOOZE_ALARM) wakeDue().catch((e) => console.warn("TabVault snooze wake failed", e));
});
chrome.runtime.onStartup.addListener(() => { wakeDue().catch(() => {}); });
// Every worker start (install, update, browser start, a wake from sleep): what is due wakes now.
wakeDue().catch((e) => console.warn("TabVault snooze wake failed", e));

// ---- group rules (1.7) -------------------------------------------------------------------
// settings.groupRules (lib/group-rules.js): a tab that navigates to a matching page and is in no
// group, not pinned, not incognito and in a normal window goes into the group of the rule's
// name in its window. A tab the user takes out of a group is left alone (storage.session
// groupRulesLeftAlone, tab id to its host then) until it navigates to another site.
let leftAloneCache = null;
async function getLeftAlone() {
  if (leftAloneCache) return leftAloneCache;
  const r = await chrome.storage.session.get(TV.LEFT_ALONE_KEY).catch(() => ({}));
  leftAloneCache = r[TV.LEFT_ALONE_KEY] && typeof r[TV.LEFT_ALONE_KEY] === "object" ? r[TV.LEFT_ALONE_KEY] : {};
  return leftAloneCache;
}
async function setLeftAlone(map) {
  leftAloneCache = map;
  await chrome.storage.session.set({ [TV.LEFT_ALONE_KEY]: map }).catch(() => {});
}
let rulesQueue = Promise.resolve();
function rulesWrite(fn) {
  const run = rulesQueue.then(fn);
  rulesQueue = run.catch(() => {});
  return run;
}

async function groupInto(tab, rule) {
  const groups = await chrome.tabGroups.query({ windowId: tab.windowId });
  const gid = TV.groupIdFor(groups, tab.windowId, rule.group);
  if (gid !== null) { await chrome.tabs.group({ tabIds: [tab.id], groupId: gid }); return gid; }
  const made = await chrome.tabs.group({ tabIds: [tab.id], createProperties: { windowId: tab.windowId } });
  await chrome.tabGroups.update(made, { title: rule.group, color: rule.color });
  return made;
}

// Reads the tab again (it may have moved or been grouped since the event) and groups it when a
// rule says so. Chrome refuses edits while the user drags a tab: one more try a moment later.
async function applyGroupRule(tabId, rules, leftAlone, retry = true) {
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!tab) return null;
  const win = await chrome.windows.get(tab.windowId).catch(() => null);
  if (!win) return null;
  const rule = TV.ruleTargetFor({ ...tab, incognito: tab.incognito || win.incognito }, rules, { leftAlone, windowType: win.type });
  if (!rule) return null;
  try {
    return await groupInto(tab, rule);
  } catch (e) {
    if (!retry) throw e;
    await new Promise((r) => setTimeout(r, 1500));
    return applyGroupRule(tabId, rules, await getLeftAlone(), false);
  }
}

chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
  if (info.groupId === undefined && !info.url) return;
  rulesWrite(async () => {
    let map = await getLeftAlone();
    const r = TV.leftAloneAfter(map, tabId, info, tab);
    if (r.changed) { map = r.map; await setLeftAlone(map); }
    if (!info.url || !chrome.tabGroups) return;
    const settings = await getSettings();
    if (!settings.groupRules.length) return;
    await applyGroupRule(tabId, settings.groupRules, map);
  }).catch((e) => console.warn("TabVault group rule failed", e));
});
chrome.tabs.onRemoved.addListener((tabId) => {
  rulesWrite(async () => {
    const map = await getLeftAlone();
    if (Object.prototype.hasOwnProperty.call(map, String(tabId))) await setLeftAlone(TV.forgetTab(map, tabId));
  }).catch(() => {});
});

async function groupRulesPlan() {
  const [settings, windows, leftAlone] = await Promise.all([getSettings(), chrome.windows.getAll({ populate: true }), getLeftAlone()]);
  const own = windows.map((w) => ({ ...w, tabs: (w.tabs || []).filter((t) => !String(t.url || "").startsWith(OWN_PREFIX)) }));
  return { settings, leftAlone, plan: TV.planGroupRules(own, settings.groupRules, { leftAlone }) };
}
// Apply moves exactly the previewed tabs that still match; the undo list puts them back.
function groupRulesApply({ tabIds }) {
  return rulesWrite(async () => {
    const want = new Set((Array.isArray(tabIds) ? tabIds : []).map(Number));
    const { settings, plan } = await groupRulesPlan();
    const undo = [];
    const groups = new Set();
    let failed = 0;
    for (const m of plan.moves.filter((x) => want.has(x.tabId))) {
      const rule = settings.groupRules.find((r) => r.id === m.ruleId);
      try {
        const gid = await groupInto({ id: m.tabId, windowId: m.windowId }, rule);
        groups.add(gid);
        undo.push({ tabId: m.tabId, windowId: m.windowId, index: m.index });
      } catch {
        failed++;
      }
    }
    return { ok: true, moved: undo.length, groups: groups.size, failed, undo };
  });
}
async function groupRulesUndo({ undo }) {
  const list = (Array.isArray(undo) ? undo : []).filter((u) => u && Number.isInteger(u.tabId));
  const alive = [];
  for (const u of list) if (await chrome.tabs.get(u.tabId).catch(() => null)) alive.push(u);
  if (!alive.length) return { ok: true, restored: 0 };
  await chrome.tabs.ungroup(alive.map((u) => u.tabId));
  for (const u of alive.slice().sort((a, b) => a.index - b.index)) {
    await chrome.tabs.move(u.tabId, { windowId: u.windowId, index: u.index }).catch(() => {});
  }
  return { ok: true, restored: alive.length };
}

// ---- weekly tidy (1.7) ----------------------------------------------------------------------
// The review itself runs in the page (lib/tidy.js tidySections). The worker keeps tidyState
// (when the last tidy was, when the next one became due), the kept list and the log, and on its
// 5-minute tick marks the tidy due a week after the last one; the page shows a calm bar. A
// notification only when the user turned it on in the Tidy dialog AND Chrome granted the
// optional notifications permission; it names no tab.
const TIDY_NOTIFICATION = "tabvault-tidy";
let tidyQueue = Promise.resolve();
function tidyWrite(fn) {
  const run = tidyQueue.then(fn);
  tidyQueue = run.catch(() => {});
  return run;
}
async function notificationsGranted() {
  if (!chrome.notifications) return false;
  return chrome.permissions.contains({ permissions: ["notifications"] }).catch(() => false);
}
function tidyCheck(now = Date.now()) {
  return tidyWrite(async () => {
    const area = chrome.storage.local;
    const [settings, got] = await Promise.all([getSettings(), area.get(TV.TIDY_STATE_KEY)]);
    const r = TV.tidyDue(got[TV.TIDY_STATE_KEY], settings, now);
    let state = r.state;
    if (r.changed) await area.set({ [TV.TIDY_STATE_KEY]: state });
    if (TV.shouldNotify(state, settings, await notificationsGranted())) {
      await chrome.notifications.create(TIDY_NOTIFICATION, { type: "basic", iconUrl: "icons/icon128.png", title: "TabVault", message: "Your weekly tidy is ready. Click to look at it." });
      state = { ...state, notifiedAt: now };
      await area.set({ [TV.TIDY_STATE_KEY]: state });
    }
    return { ok: true, due: r.due, state };
  });
}
self.tidyCheck = tidyCheck;
function tidyReset() {
  return tidyWrite(async () => {
    await chrome.storage.local.set({ [TV.TIDY_STATE_KEY]: TV.tidyReset(Date.now()) });
    if (chrome.notifications) chrome.notifications.clear(TIDY_NOTIFICATION).catch(() => {});
    return { ok: true };
  });
}
function tidyLogAdd(counts) {
  return tidyWrite(async () => {
    const { [TV.TIDY_LOG_KEY]: log = [] } = await chrome.storage.local.get(TV.TIDY_LOG_KEY);
    await chrome.storage.local.set({ [TV.TIDY_LOG_KEY]: TV.appendTidyLog(log, counts || {}, Date.now()) });
    return { ok: true };
  });
}
// Close into the vault: the shelf "Tidy <date>" (found by name, else made), then the shelving
// path (written, read back, then closed).
// The tidy never lists an incognito tab (lib/tidy.js); this refuses one anyway (second guard).
async function tidyClose({ tabIds }) {
  const asked = (Array.isArray(tabIds) ? tabIds : []).map(Number).filter(Number.isInteger);
  const [tabs, windows] = await Promise.all([chrome.tabs.query({}), chrome.windows.getAll({})]);
  const pick = TV.tidyClosable(asked, tabs, windows);
  if (!pick.ids.length) return { ok: false, error: pick.refused ? "Private (incognito) tabs are never closed into the vault." : "no tab chosen", refused: pick.refused };
  tabIds = pick.ids;
  const name = TV.tidyShelfName(Date.now());
  const shelf = await shelfWrite(async () => {
    const found = (await TV.listShelves(chrome.storage.local)).find((s) => s.name === name);
    return found || TV.createShelf(chrome.storage.local, name);
  });
  const r = await shelveTabs({ tabIds, shelfId: shelf.id });
  if (r.ok && r.shelved) await tidyLogAdd({ closed: r.shelved });
  return { ...r, shelfId: shelf.id, shelfName: shelf.name, refused: pick.refused };
}
// Keep: the pages stay out of the tidy for 30 days; a woken snooze among them counts as seen.
async function tidyKeep({ urls, entryIds }) {
  const settings = await getSettings();
  const list = (Array.isArray(urls) ? urls : []).map(String);
  await tidyWrite(async () => {
    const { [TV.TIDY_KEPT_KEY]: kept = {} } = await chrome.storage.local.get(TV.TIDY_KEPT_KEY);
    await chrome.storage.local.set({ [TV.TIDY_KEPT_KEY]: TV.addKept(TV.pruneKept(kept, Date.now()), list, Date.now(), settings.ignoreHash !== false) });
  });
  const ids = (Array.isArray(entryIds) ? entryIds : []).map(String);
  if (ids.length) await snoozeEdit((cur) => TV.removeEntries(cur, ids.filter((id) => cur.some((e) => e.id === id && e.wokeAt))));
  await tidyLogAdd({ kept: list.length });
  return { ok: true, kept: list.length };
}
function onTidyNotificationClick(id) {
  if (id !== TIDY_NOTIFICATION) return;
  chrome.notifications.clear(id).catch(() => {});
  chrome.tabs.create({ url: `${PAGE_URL}?tidy=1` }).catch(() => {});
}
let tidyClickWired = false;
function wireTidyNotifications() {
  if (tidyClickWired || !chrome.notifications || !chrome.notifications.onClicked) return;
  chrome.notifications.onClicked.addListener(onTidyNotificationClick);
  tidyClickWired = true;
}
wireTidyNotifications();
chrome.permissions.onAdded.addListener(() => wireTidyNotifications());
tidyCheck().catch(() => {});

// ---- quick notes (1.8) ------------------------------------------------------------------------
// Short notes the user types, for one site (its host name) or for all sites (lib/notes.js). The
// list lives in storage.local "notes"; every write goes through notesWrite and is read back, and
// the pages and the box only read or ask. The shortcut (the quick-note command, which grants
// activeTab for that tab) puts one packaged script, app/quick-note.js, into the page in front;
// it places a frame whose content is a page of the extension, app/quick-note-frame.html, and the
// box lives in that frame, where the page's scripts cannot read it. Where Chrome does not allow
// the script, the side panel or the dashboard shows the box instead. Nothing is read from any
// page: the site and the title come from chrome.tabs.
const NOTE_FILE = "app/quick-note.js";
const NOTE_REQUEST_KEY = "noteRequest";
// Every write of a note request and every removal of one, in order (re-review, 1.9).
let requestQueue = Promise.resolve();
// A request's time is also its name, so two made in the same millisecond never share one.
let lastRequestAt = 0;
function nextRequestAt() {
  lastRequestAt = Math.max(Date.now(), lastRequestAt + 1);
  return lastRequestAt;
}
function requestWrite(fn) {
  const run = requestQueue.then(fn);
  requestQueue = run.catch(() => {});
  return run;
}
let notesQueue = Promise.resolve();
function notesWrite(fn) {
  const run = notesQueue.then(fn);
  notesQueue = run.catch(() => {});
  return run;
}
// change(list) returns { list, ...what the caller wants to know } or { error }. The new list is
// written and read back (lib/notes.js writeNotes) before the reply says ok.
function notesChange(change) {
  return notesWrite(async () => {
    const area = chrome.storage.local;
    const r = change(await TV.readNotes(area));
    if (!r || r.error) return { ok: false, error: (r && r.error) || "nothing to change" };
    const { list, ...rest } = r;
    const back = await TV.writeNotes(area, list);
    return { ok: true, ...rest, count: back.length };
  });
}

// What a TabVault page is asked to do next, in storage.session: open the note box (kind "write":
// in the side panel of a window, in a new dashboard tab, or in the TabVault page in front) or show
// the Notes section (kind "show"). A page acts on a request once, and only while it is fresh.
function noteRequest(target, t, tab) {
  const req = {
    at: nextRequestAt(), kind: "write", target, host: t.host,
    title: t.host && tab && typeof tab.title === "string" ? TV.cutText(tab.title, TV.TITLE_MAX) : "",
    windowId: tab && typeof tab.windowId === "number" ? tab.windowId : null,
    tabId: tab && typeof tab.id === "number" ? tab.id : null,
  };
  self.lastNoteRequest = req; // the e2e harness: a page removes the stored copy once it acts
  return { req, stored: requestWrite(() => chrome.storage.session.set({ [NOTE_REQUEST_KEY]: req })).catch(() => {}) };
}
// The last fallback: the dashboard in a new tab with the box open. It needs no user gesture.
async function openNotePage(t, tab, why) {
  const { req, stored } = noteRequest("page", t, tab);
  await stored;
  const props = { url: PAGE_URL + "?note=" + req.at, active: true };
  if (req.windowId !== null) props.windowId = req.windowId;
  await chrome.tabs.create(props).catch(() => chrome.tabs.create({ url: props.url }));
  return { ok: true, mode: "page", why: why || "" };
}
// The grants the command issues, one per tab, in storage.session (the worker may be restarted
// while a note is being written): { nonce, at, documentId }. lib/notes.js noteGrantAllows decides.
const NOTE_GRANTS_KEY = "noteGrants";
let grantQueue = Promise.resolve();
function grantWrite(fn) {
  const run = grantQueue.then(fn);
  grantQueue = run.catch(() => {});
  return run;
}
async function readNoteGrants() {
  const r = await chrome.storage.session.get(NOTE_GRANTS_KEY).catch(() => ({}));
  const g = r[NOTE_GRANTS_KEY];
  return g && typeof g === "object" ? g : {};
}
function issueNoteGrant(tabId) {
  return grantWrite(async () => {
    const grants = await readNoteGrants();
    const now = Date.now();
    for (const [id, g] of Object.entries(grants)) if (!g || now - g.at > TV.NOTE_GRANT_KEEP_MS) delete grants[id];
    const nonce = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
    grants[tabId] = TV.newNoteGrant(nonce, now);
    await chrome.storage.session.set({ [NOTE_GRANTS_KEY]: grants });
    return nonce;
  });
}
function dropNoteGrant(tabId) {
  return grantWrite(async () => {
    const grants = await readNoteGrants();
    if (!Object.prototype.hasOwnProperty.call(grants, String(tabId))) return;
    delete grants[tabId];
    await chrome.storage.session.set({ [NOTE_GRANTS_KEY]: grants });
  }).catch(() => {});
}
// Does this frame hold the grant for its tab? The first "open" with the right word binds the grant
// to that document; from then on only that document passes.
function checkNoteGrant(sender, msg, what) {
  return grantWrite(async () => {
    const grants = await readNoteGrants();
    const g = grants[sender.tab.id];
    if (!TV.noteGrantAllows(g, { nonce: msg.nonce, documentId: sender.documentId, now: Date.now() }, what)) return false;
    if (!g.documentId) {
      g.documentId = sender.documentId;
      await chrome.storage.session.set({ [NOTE_GRANTS_KEY]: grants });
    }
    return true;
  });
}
self.issueNoteGrant = issueNoteGrant; // the e2e harness plays a page that somehow holds a fresh word
chrome.tabs.onRemoved.addListener((tabId) => { dropNoteGrant(tabId); });

async function injectNoteBox(tab, t, again = true) {
  // The word lets the frame the holder places claim this tab's grant, once.
  const init = { nonce: await issueNoteGrant(tab.id) };
  // Awaits have passed since the key press: the tab must still be on the site the box was asked
  // for. If it moved on to another page that can take the box, start once more for that page;
  // otherwise do nothing. (The frame asks for its site again when it draws, so even a move after
  // this check never shows another site's notes.)
  const now = await chrome.tabs.get(tab.id).catch(() => null);
  const t2 = TV.quickNoteTarget(now, OWN_PREFIX);
  if (t2.mode !== "inject" || t2.host !== t.host) {
    await dropNoteGrant(tab.id);
    if (again && t2.mode === "inject") return injectNoteBox(now, t2, false);
    return { ok: true, mode: "none", why: "the tab moved on" };
  }
  const target = { tabId: tab.id, frameIds: [0] }; // the top frame, said outright
  try {
    // Into this extension's isolated world first; the page never sees it.
    await chrome.scripting.executeScript({ target, func: (i) => { globalThis.tabvaultNoteInit = i; }, args: [init] });
    const placed = await chrome.scripting.executeScript({ target, files: [NOTE_FILE] });
    // The file's value is true only when the frame is on the page. Anything else (the script
    // threw, or stopped early) is not a box: the caller opens the dashboard with the box instead.
    if (!(Array.isArray(placed) && placed[0] && placed[0].result === true)) throw new Error("the holder was not placed");
  } catch (e) {
    await dropNoteGrant(tab.id);
    throw e;
  }
  return { ok: true, mode: "inject", host: t.host };
}
// The command. Everything before the first await is decided from the tab Chrome handed over
// (lib/notes.js quickNoteTarget), because chrome.sidePanel.open must be called inside the
// command's gesture. The e2e harness calls it as self.runQuickNote (Playwright cannot press a
// browser command); the reply names what was done.
function runQuickNote(tab) {
  const t = TV.quickNoteTarget(tab, OWN_PREFIX);
  if (t.mode === "none") return Promise.resolve({ ok: true, mode: "none" });
  if (t.mode === "own") {
    return noteRequest("own", t, tab).stored.then(() => ({ ok: true, mode: "own" }));
  }
  if (t.mode === "panel" && chrome.sidePanel && chrome.sidePanel.open) {
    noteRequest("panel", t, tab);
    return chrome.sidePanel.open({ windowId: tab.windowId }).then(
      () => ({ ok: true, mode: "panel", host: t.host }),
      (e) => openNotePage(t, tab, "the side panel did not open: " + String((e && e.message) || e)));
  }
  if (t.mode !== "inject") return openNotePage(t, tab, "no side panel to open here");
  // A PDF viewer, a file page without access, an error page: Chrome refuses the script, and by
  // then the gesture is spent, so the dashboard opens with the box.
  return injectNoteBox(tab, t).catch((e) => openNotePage(t, tab, "the page refused the box: " + String((e && e.message) || e)));
}
self.runQuickNote = runQuickNote;

// The Notes section, opened by the box's "Open all notes" (every note) or by the toolbar click on
// a site whose page cannot take the box (1.8.1: host, that site's notes only). target "page": the
// full page acts (it is brought to the front or opened); "panel": the side panel of windowId,
// which the caller opens inside the click's gesture right after this synchronous call.
// tabId (review, 1.9): the one full page meant, so no other open page acts on it.
function notesShowRequest({ host = "", target = "page", windowId = null, tabId = null } = {}) {
  const req = { at: nextRequestAt(), kind: "show", target, host: TV.cleanHost(host), windowId: typeof windowId === "number" ? windowId : null, tabId: typeof tabId === "number" ? tabId : null };
  self.lastNoteRequest = req;
  return { req, stored: requestWrite(() => chrome.storage.session.set({ [NOTE_REQUEST_KEY]: req })).catch(() => {}) };
}
// A page acted on a request: it is gone for every page (a reload, another page, the panel).
// The read and the removal run inside the one request queue, so no request written in between is
// read as this one and removed (re-review, 1.9).
function noteRequestDone(at) {
  return requestWrite(async () => {
    const r = await chrome.storage.session.get(NOTE_REQUEST_KEY);
    const req = r[NOTE_REQUEST_KEY];
    if (req && req.at === at) await chrome.storage.session.remove(NOTE_REQUEST_KEY);
  }).catch(() => {});
}
self.notesShowRequest = notesShowRequest; // the e2e harness (NK's race)
self.noteRequestDone = noteRequestDone;
// The holder says its box never drew (1.8.1; app/quick-note.js, after 8 s): the key press, the
// click or the menu item would otherwise end in nothing. Taken only from this extension's content
// script in frame 0 of a normal tab (isNoteHolderSender) with the word of that tab's young grant
// (noteHolderAllows), which is then dropped (once only). The site comes from chrome.tabs, never
// from the message. TabVault opens per the toolbar setting at that site's notes: the side panel is
// tried (no gesture is left by now, so Chrome may refuse it), else the full page.
async function noteHolderFailed(msg, sender) {
  const tabId = sender.tab.id;
  const ok = await grantWrite(async () => {
    const grants = await readNoteGrants();
    if (!TV.noteHolderAllows(grants[tabId], { nonce: msg.nonce, now: Date.now() })) return false;
    delete grants[tabId];
    await chrome.storage.session.set({ [NOTE_GRANTS_KEY]: grants });
    return true;
  });
  if (!ok) return { ok: false };
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!tab || tab.incognito) return { ok: false };
  const host = TV.noteHost(tab.url);
  const settings = await getSettings();
  const page = () => showNotes({ host }).then(() => ({ ok: true, did: "notes-page", host }));
  if (settings.actionOpens === "panel" && chrome.sidePanel && chrome.sidePanel.open) {
    notesShowRequest({ host, target: "panel", windowId: tab.windowId });
    return chrome.sidePanel.open({ windowId: tab.windowId }).then(() => ({ ok: true, did: "notes-panel", host }), page);
  }
  return page();
}
// The full page at the Notes section: the TabVault tab openPage would bring forward is named in
// the request; with none open, a new tab is opened with ?show=<at>, which only that tab carries.
async function showNotes(opts = {}) {
  const [existing] = await chrome.tabs.query({ url: PAGE_URL + "*" });
  if (existing) {
    await notesShowRequest({ ...opts, target: "page", tabId: existing.id }).stored;
    await openPage();
    return { ok: true };
  }
  const { req, stored } = notesShowRequest({ ...opts, target: "page" });
  await stored;
  await chrome.tabs.create({ url: PAGE_URL + "?show=" + req.at });
  return { ok: true };
}
// The box (the frame) may ask five things: what to show, save this text (for this site or for all
// sites), open the dashboard's Notes, open the TabVault page (1.8.1), and close me; and it says when it has drawn, which the
// worker passes on to the holder in the page's top frame (until then the holder shows nothing and
// lets clicks through). Each is answered only while the frame holds
// its tab's grant; anything else gets { ok: false } and no word of why. The site and the title
// are what Chrome says about the tab at that moment, never what the message says, so a tab that
// moved on between the key press and the frame's question is shown its new site's notes.
async function noteFrameMessage(msg, sender) {
  const REFUSED = { ok: false };
  const tabId = sender.tab.id;
  if (!(await checkNoteGrant(sender, msg, msg.type === "noteBoxOpen" ? "open" : "use"))) return REFUSED;
  if (msg.type === "noteBoxClose") {
    await dropNoteGrant(tabId);
    // The holder script in the page's top frame removes the frame (it listens to the worker only).
    chrome.tabs.sendMessage(tabId, { type: "tabvaultNoteClose" }, { frameId: 0 }).catch(() => {});
    return { ok: true };
  }
  if (msg.type === "noteBoxDrawn") {
    const told = await chrome.tabs.sendMessage(tabId, { type: "tabvaultNoteShown" }, { frameId: 0 }).catch(() => null);
    return told && told.ok === true ? { ok: true } : REFUSED; // no holder to show: the frame leaves
  }
  if (msg.type === "noteOpenAll") return showNotes();
  // 1.8.1: the box's "Open TabVault": the full page, as a click on the button did before.
  if (msg.type === "noteOpenTabVault") { await openPage(); return { ok: true }; }
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!tab || tab.incognito) return REFUSED;
  const host = TV.noteHost(tab.url);
  if (msg.type === "noteBoxOpen") {
    const [settings, list] = await Promise.all([getSettings(), TV.readNotes(chrome.storage.local)]);
    const mine = TV.notesFor(list, host);
    const now = Date.now();
    const view = (n) => ({ text: n.text, when: TV.noteDateText(n.createdAt, now) });
    return {
      ok: true, host, theme: settings.theme, maxChars: TV.NOTE_MAX_CHARS,
      site: mine.site.slice(0, 50).map(view), all: mine.all.slice(0, 50).map(view),
      siteHeading: TV.headingFor(mine.site.length, "site"), allHeading: TV.headingFor(mine.all.length, "all"),
    };
  }
  if (msg.type === "noteAdd") {
    const scope = msg.scope === "all" ? "all" : "site";
    const r = await notesChange((list) => TV.addNote(list, { text: msg.text, scope, host, title: tab.title }));
    return r.ok ? { ok: true } : { ok: false, error: r.error };
  }
  return REFUSED;
}

// The notes count on the toolbar icon, for one tab at a time: on a tab whose site has notes that
// tab's badge shows how many (its own colours and tooltip); every other tab keeps the global badge
// above (the tab count, or Focus mode's dot, which wins everywhere while focus is on). Chrome
// drops a tab's own badge when it navigates, so it is set again on every address change, load and
// activation; a tab whose site has no notes (any more) gets the global look back. lib/notes.js
// noteBadge decides. noteBadged: the tab ids that carry the override; noteCleared: the tab ids
// that were given the global look back (they hold a copy of the toolbar title of that moment,
// since Chrome has no "no title for this tab"). Both are kept in storage.session, so a worker
// that restarts (every few idle seconds in Manifest V3) knows them without touching every tab;
// the browser clears them when it closes, as it clears the badges.
const NOTE_BADGE_TABS_KEY = "noteBadgeTabs";
const noteBadged = new Set();
const noteCleared = new Set();
const noteBadgeTabsReady = chrome.storage.session.get(NOTE_BADGE_TABS_KEY).then((r) => {
  const kept = r[NOTE_BADGE_TABS_KEY] || {};
  for (const id of Array.isArray(kept.badged) ? kept.badged : []) if (Number.isInteger(id)) noteBadged.add(id);
  for (const id of Array.isArray(kept.cleared) ? kept.cleared : []) if (Number.isInteger(id)) noteCleared.add(id);
}).catch(() => {});
function saveNoteBadgeTabs() {
  return chrome.storage.session.set({ [NOTE_BADGE_TABS_KEY]: { badged: [...noteBadged], cleared: [...noteCleared] } }).catch(() => {});
}
async function noteBadgeContext() {
  const [settings, focus, notes] = await Promise.all([getSettings(), getFocus(), TV.readNotes(chrome.storage.local).catch(() => []), noteBadgeTabsReady]);
  return { settings, focus, notes };
}
// retitle: also give the tabs in noteCleared the toolbar title again (it may have changed).
// Returns whether a set changed (the caller saves them).
async function applyNoteBadge(tab, ctx, retitle = false) {
  if (!tab || typeof tab.id !== "number") return false;
  const tabId = tab.id;
  const b = TV.noteBadge({ tab, notes: ctx.notes, show: ctx.settings.notesBadge, focusOn: ctx.focus.on });
  try {
    if (b) {
      // Listed before it is drawn: a worker stopped half-way still knows this tab may carry it.
      const isNew = !noteBadged.has(tabId) || noteCleared.has(tabId);
      noteBadged.add(tabId);
      noteCleared.delete(tabId);
      if (isNew) await saveNoteBadgeTabs();
      await chrome.action.setBadgeText({ tabId, text: b.text });
      await chrome.action.setBadgeBackgroundColor({ tabId, color: TV.NOTE_BADGE_COLOR });
      if (chrome.action.setBadgeTextColor) await chrome.action.setBadgeTextColor({ tabId, color: TV.NOTE_BADGE_TEXT_COLOR });
      await chrome.action.setTitle({ tabId, title: b.title });
      return false;
    }
    if (noteBadged.has(tabId)) {
      // No text for the tab: Chrome falls back to the global badge text.
      await chrome.action.setBadgeText({ tabId });
      await chrome.action.setBadgeBackgroundColor({ tabId, color: TV.BADGE_COLOR });
      if (chrome.action.setBadgeTextColor) await chrome.action.setBadgeTextColor({ tabId, color: TV.BADGE_TEXT_COLOR });
      await chrome.action.setTitle({ tabId, title: TV.actionBehavior(ctx.settings).title });
      noteBadged.delete(tabId);
      noteCleared.add(tabId);
      return true;
    }
    if (retitle && noteCleared.has(tabId)) await chrome.action.setTitle({ tabId, title: TV.actionBehavior(ctx.settings).title });
    return false;
  } catch {
    // The tab closed meanwhile.
    const had = noteBadged.delete(tabId);
    return noteCleared.delete(tabId) || had;
  }
}
// One tab, a moment after its event: a burst of events for a tab ends in one update, and this path
// never waits behind the global badge's 2-second gate.
const noteBadgeTimers = new Map();
function scheduleNoteBadge(tabId) {
  if (typeof tabId !== "number" || noteBadgeTimers.has(tabId)) return;
  noteBadgeTimers.set(tabId, setTimeout(() => {
    noteBadgeTimers.delete(tabId);
    refreshNoteBadge(tabId).catch((e) => console.warn("TabVault notes badge failed", e));
  }, 120));
}
async function forgetNoteBadgeTab(tabId) {
  await noteBadgeTabsReady;
  const had = noteBadged.delete(tabId);
  if (noteCleared.delete(tabId) || had) await saveNoteBadgeTabs();
}
async function refreshNoteBadge(tabId) {
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!tab) return forgetNoteBadgeTab(tabId);
  if (await applyNoteBadge(tab, await noteBadgeContext())) await saveNoteBadgeTabs();
}
// Every tab: after a note changed, a setting changed, the focus went on or off, and at worker
// start. One pass at a time; a request during a pass makes one more pass. A tab that neither
// carries the override nor needs it costs no call. retitle: after a settings change, the tabs
// given the global look back get the toolbar title again.
let noteSweepRunning = null;
let noteSweepWanted = false;
let noteSweepRetitle = false;
function sweepNoteBadges(retitle = false) {
  noteSweepRetitle = noteSweepRetitle || retitle;
  if (noteSweepRunning) { noteSweepWanted = true; return noteSweepRunning; }
  noteSweepRunning = (async () => {
    do {
      noteSweepWanted = false;
      const again = noteSweepRetitle;
      noteSweepRetitle = false;
      const [ctx, tabs] = await Promise.all([noteBadgeContext(), chrome.tabs.query({})]);
      let changed = false;
      for (const tab of tabs) changed = (await applyNoteBadge(tab, ctx, again)) || changed;
      // Ids of tabs that are gone leave the lists.
      const live = new Set(tabs.map((t) => t.id));
      for (const set of [noteBadged, noteCleared]) for (const id of [...set]) if (!live.has(id)) { set.delete(id); changed = true; }
      if (changed) await saveNoteBadgeTabs();
    } while (noteSweepWanted);
  })().finally(() => { noteSweepRunning = null; });
  return noteSweepRunning;
}
self.sweepNoteBadges = sweepNoteBadges;
const sweepNotesQuietly = (force) => { sweepNoteBadges(force).catch((e) => console.warn("TabVault notes badge failed", e)); };
chrome.tabs.onActivated.addListener(({ tabId }) => scheduleNoteBadge(tabId));
chrome.tabs.onUpdated.addListener((tabId, info) => { if (info.url || info.status) scheduleNoteBadge(tabId); });
chrome.tabs.onReplaced.addListener((added, removed) => { forgetNoteBadgeTab(removed).catch(() => {}); scheduleNoteBadge(added); });
chrome.tabs.onRemoved.addListener((tabId) => { forgetNoteBadgeTab(tabId).catch(() => {}); });
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes[TV.NOTES_KEY]) sweepNotesQuietly(false);
  if (area === "local" && changes.settings) sweepNotesQuietly(true);
  if (area === "session" && changes[TV.FOCUS_KEY]) sweepNotesQuietly(false);
});
sweepNotesQuietly(false);

// ---- messages from the page ------------------------------------------------
function safeRespond(sendResponse, payload) { try { sendResponse(payload); } catch { /* page closed */ } }

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg.type !== "string") return;
  // The quick-note box: the extension's frame page inside a web page (lib/notes.js
  // isNoteFrameSender). It may send its messages (lib/notes.js NOTE_FRAME_TYPES) and nothing else, and each is checked
  // against the grant the command issued for that tab (noteFrameMessage).
  if (TV.isNoteFrameSender(sender, OWN_PREFIX, chrome.runtime.id)) {
    if (!TV.NOTE_FRAME_TYPES.includes(msg.type)) return;
    noteFrameMessage(msg, sender).then((r) => safeRespond(sendResponse, r), () => safeRespond(sendResponse, { ok: false }));
    return true;
  }
  // The quick-note holder in a page's top frame (1.8.1): one message, its box never drew.
  if (msg.type === "noteBoxNotDrawn" && TV.isNoteHolderSender(sender, OWN_PREFIX, chrome.runtime.id)) {
    noteHolderFailed(msg, sender).then((r) => safeRespond(sendResponse, r), () => safeRespond(sendResponse, { ok: false }));
    return true;
  }
  // The veil's pill (app/focus-veil.js, injected by this worker) asks for one thing only: lift.
  if (msg.type === "focusLift" && sender && sender.id === chrome.runtime.id && sender.tab) {
    liftFocus().then((r) => safeRespond(sendResponse, r), () => safeRespond(sendResponse, { ok: false }));
    return true;
  }
  // A TabVault page: the dashboard in a tab or the side panel, never a framed page (1.8: an
  // extension page may now be framed by a web page, so the address alone no longer says enough).
  const fromPage = TV.isOwnPageSender(sender, OWN_PREFIX, chrome.runtime.id);
  if (!fromPage) return;
  const reply = (p) => safeRespond(sendResponse, p);
  const fail = (e) => reply({ ok: false, error: String((e && e.message) || e) });
  switch (msg.type) {
    case "snapshotNow": takeSnapshot("manual").then(reply, fail); return true;
    case "deleteSnapshot":
      enqueue(async () => { await TV.deleteSnapshot(chrome.storage.local, msg.id); return { ok: true }; }).then(reply, fail);
      return true;
    case "pinSnapshot":
      enqueue(async () => { await TV.pinSnapshot(chrome.storage.local, msg.id, msg.pinned); return { ok: true }; }).then(reply, fail);
      return true;
    case "openPage": openPage().then(() => reply({ ok: true }), fail); return true;
    case "noteRequestDone": noteRequestDone(msg.at).then(() => reply({ ok: true }), fail); return true;
    case "moveToNewWindow": moveToNewWindow(msg).then(reply, fail); return true;
    case "discardIdleNow": runAutoDiscard({ force: true }).then(reply, fail); return true;
    case "runIdleNow": runAutoDiscard({ manual: true }).then(reply, fail); return true;
    case "idleDryRun": idleDryRun(msg.rule || {}).then(reply, fail); return true;
    case "shelveTabs": shelveTabs(msg).then(reply, fail); return true;
    case "shelfCreate":
      shelfWrite(async () => ({ ok: true, shelf: await TV.createShelf(chrome.storage.local, msg.name) })).then(reply, fail);
      return true;
    case "shelfRemoveItems":
      shelfWrite(async () => ({ ok: true, ...(await TV.removeItems(chrome.storage.local, msg.shelfId, Array.isArray(msg.itemIds) ? msg.itemIds : [])) })).then(reply, fail);
      return true;
    case "shelfDelete":
      shelfWrite(async () => {
        const settings = await getSettings();
        const using = settings.idleRules.filter((r) => r.shelfId === msg.shelfId).length;
        if (using) return { ok: false, error: `${using} rule${using === 1 ? " files" : "s file"} tabs onto this shelf; change or delete ${using === 1 ? "it" : "them"} first.` };
        await TV.deleteShelf(chrome.storage.local, msg.shelfId);
        return { ok: true };
      }).then(reply, fail);
      return true;
    case "saveAndClose": saveAndClose(msg).then(reply, fail); return true;
    case "snoozeTabs": snoozeTabs(msg).then(reply, fail); return true;
    case "snoozeWake": wakeDue({ ids: Array.isArray(msg.ids) ? msg.ids : [] }).then(reply, fail); return true;
    case "snoozeReschedule": snoozeReschedule(msg).then(reply, fail); return true;
    case "snoozeCancel": snoozeCancel(msg).then(reply, fail); return true;
    case "groupRulesPlan": groupRulesPlan().then((r) => reply({ ok: true, ...r.plan }), fail); return true;
    case "groupRulesApply": groupRulesApply(msg).then(reply, fail); return true;
    case "groupRulesUndo": groupRulesUndo(msg).then(reply, fail); return true;
    case "tidyClose": tidyClose(msg).then(reply, fail); return true;
    case "tidyKeep": tidyKeep(msg).then(reply, fail); return true;
    case "tidyLog": tidyLogAdd(msg.counts).then(reply, fail); return true;
    case "tidyDone": tidyReset().then(reply, fail); return true;
    case "bmMoveToDeleted":
    case "bmSaveFolder":
    case "bmBackup":
      bookmarkMessage(msg).then(reply, fail);
      return true;
    case "focusToggle": runFocusCommand(msg.windowId).then(reply, fail); return true;
    case "focusStart": startFocus(msg.windowId, msg.mode === "minimize" ? "minimize" : "veil").then(reply, fail); return true;
    case "focusLift": liftFocus().then(reply, fail); return true;
    case "noteAdd": notesChange((list) => TV.addNote(list, { text: msg.text, scope: msg.scope, host: msg.host, title: msg.title })).then(reply, fail); return true;
    case "noteEdit": notesChange((list) => TV.editNote(list, String(msg.id), msg.text)).then(reply, fail); return true;
    case "noteDelete": notesChange((list) => TV.removeNotes(list, msg.ids)).then(reply, fail); return true;
    case "noteRestore": notesChange((list) => TV.restoreNotes(list, msg.notes)).then(reply, fail); return true;
    case "notesImport": notesChange((list) => TV.mergeNotes(list, msg.notes)).then(reply, fail); return true;
    case "recentRemove":
      recentWrite(async () => {
        const { [TV.RECENT_KEY]: current = [] } = await chrome.storage.local.get(TV.RECENT_KEY);
        await chrome.storage.local.set({ [TV.RECENT_KEY]: TV.removeEntries(current, Array.isArray(msg.ids) ? msg.ids : []) });
        return { ok: true };
      }).then(reply, fail);
      return true;
    case "recentClear":
      recentWrite(async () => { await chrome.storage.local.set({ [TV.RECENT_KEY]: [] }); return { ok: true }; }).then(reply, fail);
      return true;
    default: return;
  }
});
