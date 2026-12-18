(function (root, factory) {
  const api = factory(root);
  if (typeof module === "object" && module.exports) { module.exports = api; }
  else { root.TabVault = Object.assign(root.TabVault || {}, api); }
})(typeof self !== "undefined" ? self : this, function () {
  // The one defaults table: the page (app/app.js) and the worker (background.js) both read it,
  // so a new setting is added here and nowhere else. Stored under chrome.storage.local "settings".
  const IDLE_MINUTES = [15, 30, 60, 120, 240];
  const BADGE_MODES = ["total", "unloaded", "off"];
  // What the toolbar button opens: since 1.9 a popup under the button (the default for a fresh
  // install), the full page (1.0 to 1.8.1's default) or the side panel (1.5). An install from
  // before 1.9 keeps what it had (migrateActionOpens) and is offered the popup once.
  const ACTION_OPENS = ["popup", "page", "panel"];
  // The popup is the TabVault page itself in its popup layout (app/app.js state.layout "popup").
  const POPUP_PATH = "app/index.html?popup=1";
  const ACTION_VERSION = 1;
  const POPUP_OFFERS = ["", "pending", "done"];
  // Idle rules (1.3): one site pattern, an idle time, an action. RULE_IDLE_MINUTES adds a day.
  const RULE_IDLE_MINUTES = [15, 30, 60, 120, 240, 1440];
  const RULE_ACTIONS = ["unload", "shelve", "never"];
  const IDLE_RULES_VERSION = 1;

  const DEFAULT_AUTO_DISCARD = Object.freeze({ enabled: false, minutes: 60, keepPinned: true, allowlist: [] });
  // Group rules (1.7): Chrome's tab group colours; the weekly tidy's "not visited for" choices.
  const GROUP_COLORS = ["grey", "blue", "red", "yellow", "green", "pink", "purple", "cyan", "orange"];
  const TIDY_DAYS = [3, 7, 14, 30, 60, 90];
  const DEFAULT_TIDY = Object.freeze({ weekly: true, idleDays: 14, notify: false });

  const DEFAULT_SETTINGS = Object.freeze({
    debounceSeconds: 30,
    keepSnapshots: 20,
    ignoreHash: true,
    theme: "system",
    showUrls: false,
    density: "comfortable",
    lazyRestore: true,
    badge: "total",
    recordClosed: true,
    autoDiscard: DEFAULT_AUTO_DISCARD,
    idleRules: [],
    actionOpens: "popup",
    // 1.9: "pending" while the page, the panel and the popup show the one line "the button can
    // open a popup now: switch / keep" to an install that had TabVault before; "done" once answered.
    popupOffer: "",
    // Bookmarks (1.6): off until the user turns it on in Settings, which also asks Chrome for the
    // optional "bookmarks" permission; the feature runs only while both are on.
    bookmarks: false,
    bookmarkBackupsKeep: 5,
    // 1.7: group rules (none until the user writes one) and the weekly tidy.
    groupRules: [],
    tidy: DEFAULT_TIDY,
    // 1.8: a tab whose site has quick notes shows their count on the toolbar icon (that tab only).
    notesBadge: true,
  });
  const BACKUPS_KEEP_MAX = 50;

  // A stored rule is cleaned, never trusted: an unknown action becomes unload, an unknown idle
  // time an hour; a shelving rule with no shelf is off. Rules without an id or a pattern are dropped.
  function cleanRule(r) {
    if (!r || typeof r !== "object") return null;
    const pattern = typeof r.pattern === "string" ? r.pattern.trim().toLowerCase() : "";
    if (!pattern) return null;
    const id = typeof r.id === "string" && r.id ? r.id : "";
    if (!id) return null;
    const action = RULE_ACTIONS.includes(r.action) ? r.action : "unload";
    const shelfId = action === "shelve" && typeof r.shelfId === "string" && r.shelfId ? r.shelfId : null;
    return {
      id,
      pattern,
      idleMinutes: RULE_IDLE_MINUTES.includes(r.idleMinutes) ? r.idleMinutes : 60,
      action,
      shelfId,
      enabled: action === "shelve" && !shelfId ? false : r.enabled === undefined ? true : Boolean(r.enabled),
      previewedFor: typeof r.previewedFor === "string" ? r.previewedFor : "",
    };
  }

  // A group rule (1.7): a site (host or *.host, as the page stored it), an optional title word,
  // a group name and colour. Cleaned, never trusted: a rule without an id, a site or a group
  // name is dropped; an unknown colour becomes grey.
  const SITE_RE = new RegExp("^([*][.])?[a-z0-9-]+([.][a-z0-9-]+)+$");
  function cleanGroupRule(r) {
    if (!r || typeof r !== "object") return null;
    const id = typeof r.id === "string" && r.id ? r.id : "";
    const site = typeof r.site === "string" ? r.site.trim().toLowerCase() : "";
    const group = typeof r.group === "string" ? r.group.trim().slice(0, 60) : "";
    if (!id || !group || !SITE_RE.test(site)) return null;
    return {
      id,
      site,
      titleWord: typeof r.titleWord === "string" ? r.titleWord.trim().slice(0, 60) : "",
      group,
      color: GROUP_COLORS.includes(r.color) ? r.color : "grey",
      enabled: r.enabled === undefined ? true : Boolean(r.enabled),
    };
  }

  function ruleId() {
    const bytes = new Uint8Array(5);
    if (typeof crypto !== "undefined" && crypto.getRandomValues) crypto.getRandomValues(bytes);
    else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
    return "r" + Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  }

  // Once, at worker start: the 1.2 allowlist ("never unload these sites") becomes never rules
  // ahead of any rule already there; the allowlist key stays one release for a downgrade.
  // raw: the stored settings object as it is (not withDefaults). Returns { settings, changed }.
  function migrateIdleRules(raw) {
    const s = raw && typeof raw === "object" ? raw : {};
    if (s.idleRulesVersion >= IDLE_RULES_VERSION) return { settings: s, changed: false };
    const rules = Array.isArray(s.idleRules) ? s.idleRules.slice() : [];
    const have = new Set(rules.map((r) => r && r.pattern));
    const allow = s.autoDiscard && Array.isArray(s.autoDiscard.allowlist) ? s.autoDiscard.allowlist : [];
    const added = [];
    for (const p of allow) {
      if (typeof p !== "string" || !p || have.has(p)) continue;
      have.add(p);
      added.push({ id: ruleId(), pattern: p, idleMinutes: 60, action: "never", shelfId: null, enabled: true, previewedFor: "" });
    }
    return { settings: { ...s, idleRules: [...added, ...rules], idleRulesVersion: IDLE_RULES_VERSION }, changed: true };
  }

  // Stored settings over the defaults; autoDiscard is merged one level deep so a store written
  // by 1.1 (no autoDiscard) or a partial object still yields every field. Unknown values fall
  // back to the default rather than reaching the worker.
  function withDefaults(stored) {
    const s = stored && typeof stored === "object" ? stored : {};
    const ad = s.autoDiscard && typeof s.autoDiscard === "object" ? s.autoDiscard : {};
    const out = { ...DEFAULT_SETTINGS, ...s };
    out.autoDiscard = {
      enabled: Boolean(ad.enabled),
      minutes: IDLE_MINUTES.includes(ad.minutes) ? ad.minutes : DEFAULT_AUTO_DISCARD.minutes,
      keepPinned: ad.keepPinned === undefined ? DEFAULT_AUTO_DISCARD.keepPinned : Boolean(ad.keepPinned),
      allowlist: Array.isArray(ad.allowlist) ? ad.allowlist.filter((x) => typeof x === "string" && x) : [],
    };
    out.idleRules = Array.isArray(s.idleRules) ? s.idleRules.map(cleanRule).filter(Boolean) : [];
    if (!BADGE_MODES.includes(out.badge)) out.badge = DEFAULT_SETTINGS.badge;
    out.recordClosed = out.recordClosed !== false;
    // The popup is the default only for an install the 1.9 migration marked fresh (actionVersion,
    // and no actionOpens of its own). A store the migration never reached (a failed read, nothing
    // read at all, an install from before 1.9 in the moment before its migration) keeps the full
    // page, which is what the button did before 1.9: a failure never switches the button.
    if (!ACTION_OPENS.includes(s.actionOpens)) out.actionOpens = s.actionVersion >= ACTION_VERSION ? DEFAULT_SETTINGS.actionOpens : "page";
    if (!POPUP_OFFERS.includes(out.popupOffer)) out.popupOffer = "";
    out.bookmarks = out.bookmarks === true;
    out.notesBadge = out.notesBadge !== false;
    out.groupRules = Array.isArray(s.groupRules) ? s.groupRules.map(cleanGroupRule).filter(Boolean) : [];
    const td = s.tidy && typeof s.tidy === "object" ? s.tidy : {};
    out.tidy = {
      weekly: td.weekly === undefined ? DEFAULT_TIDY.weekly : Boolean(td.weekly),
      idleDays: TIDY_DAYS.includes(td.idleDays) ? td.idleDays : DEFAULT_TIDY.idleDays,
      notify: td.notify === true,
    };
    const keep = out.bookmarkBackupsKeep;
    out.bookmarkBackupsKeep = Number.isInteger(keep) && keep >= 1 && keep <= BACKUPS_KEEP_MAX ? keep : DEFAULT_SETTINGS.bookmarkBackupsKeep;
    return out;
  }

  // The toolbar button's behaviour for a setting (1.5). With openPanelOnActionClick true Chrome
  // opens the side panel itself inside the click's gesture and does not send action.onClicked;
  // with false the worker's onClicked opens the full page. The title follows the setting.
  // frontNoted (1.8.1): the tab in front shows the notes badge, so a click there must reach the
  // worker (which opens the Quick note box): Chrome's own open-on-click is off while it does.
  // popup (1.9): what chrome.action.setPopup is given. With a popup set Chrome opens it on the
  // click and sends no action.onClicked; with "" the click reaches the worker (or, panel mode,
  // Chrome opens the panel). The modes never overlap: the popup is set only in popup mode, and
  // Chrome's open-on-click is on only in panel mode. In popup mode the popup shows the front
  // site's notes itself, so frontNoted changes nothing there.
  function actionBehavior(settings, frontNoted = false) {
    const mode = settings && settings.actionOpens;
    const panel = mode === "panel";
    return {
      openPanelOnActionClick: panel && !frontNoted,
      title: panel ? "Open TabVault side panel" : "Open TabVault",
      popup: mode === "popup" ? POPUP_PATH : "",
    };
  }

  // Once (1.9), beside migrateIdleRules and in the same write. raw: the stored settings as they
  // are. reason: onInstalled's reason when it is that event ("install", "update", ...), else
  // undefined (a worker start). olderData: the store holds data older than settings (snapIndex,
  // snapshots, recentlyClosed, shelfIndex, notes), which a 1.0 to 1.2 install may have without any
  // settings. A fresh install is known only from the reason "install": the popup default, no
  // offer. Settings or older data, or the reason "update", mean an install from before 1.9: its
  // click keeps doing what it did (no actionOpens stored meant the full page), and the popup is
  // offered once, never switched on silently. At a worker start with nothing stored at all,
  // nothing is decided: the button stays the full page until onInstalled says which it is.
  function migrateActionOpens(raw, { reason, olderData = false } = {}) {
    const s = raw && typeof raw === "object" ? raw : {};
    if (s.actionVersion >= ACTION_VERSION) return { settings: s, changed: false };
    if (reason === "install") return { settings: { ...s, actionVersion: ACTION_VERSION }, changed: true };
    const existing = reason !== undefined || olderData || Object.keys(s).length > 0;
    if (!existing) return { settings: s, changed: false };
    const kept = s.actionOpens === "panel" || s.actionOpens === "popup" ? s.actionOpens : "page";
    return { settings: { ...s, actionOpens: kept, popupOffer: kept === "popup" ? "done" : "pending", actionVersion: ACTION_VERSION }, changed: true };
  }

  // The one line "the button can open a popup now" shows while this is true.
  function popupOfferShown(settings) {
    return Boolean(settings && settings.popupOffer === "pending" && settings.actionOpens !== "popup");
  }

  // The toolbar button's right-click menu (1.8.1), in this order. Chrome shows at most
  // chrome.contextMenus.ACTION_MENU_TOP_LEVEL_LIMIT (6) items of an extension there. The Focus
  // item's title changes to "Lift the focus" while the focus is on.
  const ACTION_MENU = Object.freeze([
    Object.freeze({ id: "tabvault-open-page", title: "Open TabVault in a full page" }),
    Object.freeze({ id: "tabvault-open-panel", title: "Open TabVault in the side panel" }),
    Object.freeze({ id: "tabvault-quick-note", title: "Quick note for this site" }),
    Object.freeze({ id: "tabvault-focus", title: "Focus this window" }),
  ]);
  const ACTION_MENU_LIMIT = 6;

  return { DEFAULT_SETTINGS, BACKUPS_KEEP_MAX, IDLE_MINUTES, BADGE_MODES, ACTION_OPENS, POPUP_PATH, ACTION_VERSION, migrateActionOpens, popupOfferShown, actionBehavior, ACTION_MENU, ACTION_MENU_LIMIT, RULE_IDLE_MINUTES, RULE_ACTIONS, withDefaults, cleanRule, migrateIdleRules, ruleId, GROUP_COLORS, TIDY_DAYS, cleanGroupRule };
});
