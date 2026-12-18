(function (root, factory) {
  const api = factory(root);
  if (typeof module === "object" && module.exports) { module.exports = api; }
  else { root.TabVault = Object.assign(root.TabVault || {}, api); }
})(typeof self !== "undefined" ? self : this, function () {
  // Quick notes (1.8): short notes the user types, for one site or for all sites. Kept in
  // chrome.storage.local under "notes" (one array, the order of writing). Only the worker writes
  // it (its notesWrite queue), and every write is read back. A note holds what the user typed,
  // the site's host name (never the page address), the dates, and for a site note the tab's title
  // at writing time as a "written on" hint. Nothing here reads a page.
  const NOTES_KEY = "notes";
  const NOTE_MAX_CHARS = 2000;
  const NOTES_MAX = 500;
  const TITLE_MAX = 120;
  const HOST_MAX = 253;
  // The per-tab notes badge: the page ink with amber digits, clearly apart from the tab count's
  // amber plate with white digits (lib/badge.js); it reads on light and dark toolbars.
  const NOTE_BADGE_COLOR = "#17191C";
  const NOTE_BADGE_TEXT_COLOR = "#F2B84B";
  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const HOST_RE = new RegExp("^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$");
  const WEB_STORE = ["chromewebstore.google.com"];

  function randomId() {
    const bytes = new Uint8Array(8);
    if (typeof crypto !== "undefined" && crypto.getRandomValues) crypto.getRandomValues(bytes);
    else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
    return "n" + Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  }

  // The site rule: the exact host name of an http or https page, lower case (URL gives the
  // punycode form), with one leading "www." removed. A subdomain is its own site
  // (gist.github.com is not github.com); the port and the scheme are ignored. "" for everything
  // else: chrome://, the extension's own pages, file:, about:, data:.
  function noteHost(url) {
    let u;
    try { u = new URL(String(url || "")); } catch { return ""; }
    if (u.protocol !== "http:" && u.protocol !== "https:") return "";
    const host = u.hostname.toLowerCase();
    return validHost(host.startsWith("www.") ? host.slice(4) : host);
  }

  function validHost(host) {
    const h = String(host || "");
    return h && h.length <= HOST_MAX && HOST_RE.test(h) ? h : "";
  }

  // A host as stored or typed (the dashboard's site field): a bare name or a whole address.
  function cleanHost(value) {
    const v = String(value || "").trim().toLowerCase();
    if (!v) return "";
    if (v.includes("://")) return noteHost(v);
    if (v.includes("/") || v.includes(" ") || v.includes("@") || v.includes(":")) return "";
    return validHost(v.startsWith("www.") ? v.slice(4) : v);
  }

  // Text is cut by whole characters (code points), never in the middle of a surrogate pair: half
  // an emoji is not valid text, does not survive storage unchanged, and would make the read-back
  // fail or an import add the same note twice. A lone surrogate already in the text is repaired.
  function wellFormed(s) {
    const str = String(s === null || s === undefined ? "" : s);
    return typeof str.toWellFormed === "function" ? str.toWellFormed() : Array.from(str).map((ch) => (ch.length === 1 && ch.charCodeAt(0) >= 0xd800 && ch.charCodeAt(0) <= 0xdfff ? String.fromCharCode(0xfffd) : ch)).join("");
  }
  function charCount(s) {
    return Array.from(wellFormed(s)).length;
  }
  function cutText(s, max) {
    const str = wellFormed(s);
    if (str.length <= max) return str; // UTF-16 units are never fewer than characters
    return Array.from(str).slice(0, max).join("");
  }

  function oneLine(s) {
    let out = "";
    for (const ch of String(s || "")) out += ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127 ? " " : ch;
    return out.trim();
  }

  function textError(text) {
    if (!text) return "Write something first.";
    const n = charCount(text);
    if (n > NOTE_MAX_CHARS) return "A note holds at most 2,000 characters; this one has " + n.toLocaleString("en-US") + ".";
    return null;
  }

  // Where the shortcut's box goes, decided from what the worker already knows about the tab and
  // with nothing awaited (chrome.sidePanel.open must be called inside the command's gesture):
  //   inject: a loaded http or https page takes the box (app/quick-note.js);
  //   panel:  a page Chrome protects or that is still loading: the side panel, with the box;
  //   own:    a TabVault page is in front: that page opens the box itself;
  //   page:   no tab or no window to open a panel in: the dashboard in a new tab, with the box;
  //   none:   an incognito tab: nothing is shown and nothing is stored.
  function quickNoteTarget(tab, ownPrefix = "") {
    if (!tab || typeof tab !== "object") return { mode: "page", host: "" };
    if (tab.incognito) return { mode: "none", host: "" };
    const url = String(tab.url || tab.pendingUrl || "");
    if (ownPrefix && url.startsWith(ownPrefix)) return { mode: "own", host: "" };
    const host = noteHost(url);
    if (typeof tab.id !== "number" || typeof tab.windowId !== "number") return { mode: "page", host };
    if (!host || tab.status !== "complete") return { mode: "panel", host };
    let u;
    try { u = new URL(url); } catch { return { mode: "panel", host }; }
    const h = u.hostname.toLowerCase();
    if (WEB_STORE.includes(h) || (h === "chrome.google.com" && u.pathname.startsWith("/webstore"))) return { mode: "panel", host };
    return { mode: "inject", host };
  }

  // ---- the frame's gate ------------------------------------------------------------------------
  // The box is a page of the extension (NOTE_FRAME_PATH) shown in a frame on a web page. Any page
  // can put that address in a frame of its own, so the worker never trusts the frame for being
  // the frame: it answers one only when the quick-note command issued a grant for that tab moments
  // ago and the frame brings the grant's one-time word (the first question, "open"), and after
  // that only the very document that asked first ("use": save, open the notes, close).
  const NOTE_FRAME_PATH = "app/quick-note-frame.html";
  const NOTE_FRAME_TYPES = ["noteBoxOpen", "noteBoxDrawn", "noteAdd", "noteOpenAll", "noteOpenTabVault", "noteBoxClose"];
  const NOTE_GRANT_OPEN_MS = 15000;
  const NOTE_GRANT_KEEP_MS = 12 * 3600000;

  function bareUrl(url) {
    return String(url || "").split("#")[0].split("?")[0];
  }
  // A runtime message's sender: the quick-note frame page, in a sub-frame of a tab that is not
  // private. (A copy a page made looks the same here; the grant tells them apart.)
  function isNoteFrameSender(sender, ownPrefix, runtimeId) {
    if (!sender || !ownPrefix || !runtimeId || sender.id !== runtimeId) return false;
    const tab = sender.tab;
    if (!tab || typeof tab.id !== "number" || tab.incognito) return false;
    if (!Number.isInteger(sender.frameId) || sender.frameId <= 0) return false;
    if (typeof sender.documentId !== "string" || !sender.documentId) return false;
    return bareUrl(sender.url) === ownPrefix + NOTE_FRAME_PATH;
  }
  // A TabVault page (the dashboard in a tab, or the side panel): an extension address that is not
  // the frame page, and never a sub-frame of a tab.
  function isOwnPageSender(sender, ownPrefix, runtimeId) {
    if (!sender || !ownPrefix || !runtimeId || sender.id !== runtimeId) return false;
    if (typeof sender.url !== "string" || !sender.url.startsWith(ownPrefix)) return false;
    if (bareUrl(sender.url) === ownPrefix + NOTE_FRAME_PATH) return false;
    return !sender.tab || sender.frameId === 0;
  }
  // The holder (app/quick-note.js, in the extension's isolated world of the page's top frame) says
  // its box never drew (1.8.1): a content script of this extension in frame 0 of a normal web tab,
  // never one of the extension's own pages. The page's own scripts cannot send as it.
  function isNoteHolderSender(sender, ownPrefix, runtimeId) {
    if (!sender || !ownPrefix || !runtimeId || sender.id !== runtimeId) return false;
    const tab = sender.tab;
    if (!tab || typeof tab.id !== "number" || tab.incognito) return false;
    if (sender.frameId !== 0 || typeof sender.documentId !== "string" || !sender.documentId) return false;
    return typeof sender.url === "string" && !sender.url.startsWith(ownPrefix);
  }
  // The holder's "no box" counts only with the word of the tab's current grant, while that grant is
  // young (the holder waits 8 s; a minute leaves room for a slow machine), claimed by a frame or not.
  const NOTE_HOLDER_FAIL_MS = 60000;
  function noteHolderAllows(grant, { nonce, now = Date.now() } = {}) {
    if (!grant || typeof grant !== "object" || typeof grant.nonce !== "string" || grant.nonce.length < 16) return false;
    if (typeof nonce !== "string" || nonce !== grant.nonce || typeof grant.at !== "number") return false;
    return now >= grant.at && now - grant.at <= NOTE_HOLDER_FAIL_MS;
  }
  function newNoteGrant(nonce, now = Date.now()) {
    return { nonce: String(nonce || ""), at: now, documentId: null };
  }
  // what: "open" or "use". Before a document has claimed the grant, only "open" with the right
  // word inside the window passes; after, only that document (the word alone opens nothing).
  function noteGrantAllows(grant, { nonce, documentId, now = Date.now() } = {}, what) {
    if (!grant || typeof grant !== "object" || typeof grant.nonce !== "string" || grant.nonce.length < 16) return false;
    if (typeof documentId !== "string" || !documentId || typeof grant.at !== "number") return false;
    if (grant.documentId) return grant.documentId === documentId && now - grant.at <= NOTE_GRANT_KEEP_MS;
    if (what !== "open") return false;
    return nonce === grant.nonce && now >= grant.at && now - grant.at <= NOTE_GRANT_OPEN_MS;
  }

  // A stored or imported note is cleaned, never trusted: only the known fields are kept.
  function cleanNote(n) {
    if (!n || typeof n !== "object") return null;
    const id = typeof n.id === "string" && n.id && n.id.length <= 64 ? n.id : "";
    const text = typeof n.text === "string" ? cutText(n.text.trim(), NOTE_MAX_CHARS).trim() : "";
    if (!id || !text) return null;
    const scope = n.scope === "all" ? "all" : "site";
    const host = scope === "site" ? cleanHost(n.host) : "";
    if (scope === "site" && !host) return null;
    const createdAt = typeof n.createdAt === "number" && Number.isFinite(n.createdAt) ? n.createdAt : 0;
    const updatedAt = typeof n.updatedAt === "number" && Number.isFinite(n.updatedAt) ? n.updatedAt : createdAt;
    const out = { id, text, scope, host, createdAt, updatedAt };
    const title = scope === "site" && typeof n.title === "string" ? cutText(oneLine(n.title), TITLE_MAX).trim() : "";
    if (title) out.title = title;
    return out;
  }

  function cleanNotes(list) {
    const out = [];
    const seen = new Set();
    for (const raw of Array.isArray(list) ? list : []) {
      const n = cleanNote(raw);
      if (!n || seen.has(n.id)) continue;
      seen.add(n.id);
      out.push(n);
    }
    return out;
  }

  // { list, note } or { error }: nothing to write when it is refused.
  function addNote(list, input, now = Date.now()) {
    const cur = Array.isArray(list) ? list : [];
    const src = input && typeof input === "object" ? input : {};
    const text = typeof src.text === "string" ? wellFormed(src.text).trim() : "";
    const err = textError(text);
    if (err) return { error: err };
    const scope = src.scope === "all" ? "all" : "site";
    const host = scope === "site" ? cleanHost(src.host) : "";
    if (scope === "site" && !host) return { error: "There is no site to keep this note for. Choose All sites." };
    if (cur.length >= NOTES_MAX) return { error: "TabVault keeps at most 500 notes. Delete one you no longer need, then save again." };
    const note = { id: randomId(), text, scope, host, createdAt: now, updatedAt: now };
    const title = scope === "site" && typeof src.title === "string" ? cutText(oneLine(src.title), TITLE_MAX).trim() : "";
    if (title) note.title = title;
    return { list: [...cur, note], note };
  }

  function editNote(list, id, text, now = Date.now()) {
    const cur = Array.isArray(list) ? list : [];
    const t = typeof text === "string" ? wellFormed(text).trim() : "";
    const err = textError(t);
    if (err) return { error: err };
    if (!cur.some((n) => n && n.id === id)) return { error: "That note is gone." };
    let note = null;
    const out = cur.map((n) => {
      if (!n || n.id !== id) return n;
      note = { ...n, text: t, updatedAt: now };
      return note;
    });
    return { list: out, note };
  }

  function removeNotes(list, ids) {
    const drop = new Set((Array.isArray(ids) ? ids : []).map(String));
    const cur = Array.isArray(list) ? list : [];
    return { list: cur.filter((n) => !(n && drop.has(n.id))), removed: cur.filter((n) => n && drop.has(n.id)) };
  }

  // Undo of a delete: the removed notes come back (cleaned), unless their id is there again.
  function restoreNotes(list, notes) {
    const cur = Array.isArray(list) ? list.slice() : [];
    const have = new Set(cur.map((n) => n && n.id));
    let restored = 0;
    for (const n of cleanNotes(notes)) {
      if (have.has(n.id) || cur.length >= NOTES_MAX) continue;
      have.add(n.id);
      cur.push(n);
      restored++;
    }
    return { list: cur, restored };
  }

  const newestFirst = (a, b) => b.createdAt - a.createdAt;

  // What the box shows on a site: its own notes, and the all-sites notes under their own heading.
  function notesFor(list, host) {
    const cur = Array.isArray(list) ? list : [];
    return {
      site: host ? cur.filter((n) => n && n.scope === "site" && n.host === host).sort(newestFirst) : [],
      all: cur.filter((n) => n && n.scope === "all").sort(newestFirst),
    };
  }

  function headingFor(n, scope) {
    return `${n} note${n === 1 ? "" : "s"} for ${scope === "all" ? "all sites" : "this site"}`;
  }

  // The toolbar button's tooltip on a tab whose site has notes (1.8.1): how many, and what the
  // click does there (it opens them: the box, or the Notes section where a page cannot take it).
  function noteActionTitle(n, host) {
    return n === 1
      ? `1 note for this site (${host}): click to open it`
      : `${n} notes for this site (${host}): click to open them`;
  }

  // The per-tab badge on the toolbar icon. null: no override, the tab shows the global badge
  // (the tab count, or Focus mode's dot). Only this site's notes are counted, so the number is
  // not the same everywhere. show: settings.notesBadge.
  function noteBadge({ tab, notes, show, focusOn } = {}) {
    if (focusOn || show === false || !tab || tab.incognito) return null;
    const host = noteHost(tab.url || tab.pendingUrl);
    if (!host) return null;
    const n = (Array.isArray(notes) ? notes : []).filter((x) => x && x.scope === "site" && x.host === host).length;
    if (!n) return null;
    return { text: n > 999 ? "999+" : String(n), title: noteActionTitle(n, host), host };
  }

  // The icon menu's "Quick note for this site" (1.8.1): the shortcut's path everywhere it shows
  // something; in an incognito tab, where Quick note shows and stores nothing, the TabVault page
  // opens instead, so the item never does nothing (the incognito rule itself stays).
  function menuNoteAction(tab, ownPrefix = "") {
    return quickNoteTarget(tab, ownPrefix).mode === "none" ? "page" : "note";
  }

  // What a click on the toolbar button does (1.8.1). The click follows the badge: where the tab
  // shows the notes badge, the click opens the notes; everywhere else it does what it did before.
  // ctx: what the worker keeps in memory ({ settings, notes, focusOn }), or null when the worker
  // was asleep and the click woke it (nothing read yet). Nothing is awaited here, so the worker
  // can still call chrome.sidePanel.open inside the click's gesture.
  //   wait:  the worker knows nothing yet: read, then decide again (the gesture is spent by then);
  //   open:  no notes badge on this tab: the full page, or the side panel (where: settings.actionOpens);
  //   box:   the tab's page takes the Quick note box (lib quickNoteTarget's "inject"): the box;
  //   notes: the site has notes but its page cannot take the box (a page still loading, the Web
  //          Store, no tab id): the Notes section, filtered to the site, in the full page or the panel.
  // where "popup" (1.9): popup mode, but the click reached the worker, so Chrome had no popup set
  // yet (a click in the instant the browser starts, before the worker applied the setting). The
  // worker asks Chrome to open the popup and opens the full page when it cannot.
  function actionClickPlan({ tab, ctx, ownPrefix = "" } = {}) {
    if (!ctx || typeof ctx !== "object" || !ctx.settings) return { do: "wait", where: "", host: "" };
    const mode = ctx.settings.actionOpens;
    const where = mode === "panel" ? "panel" : mode === "popup" ? "popup" : "page";
    const b = noteBadge({ tab, notes: ctx.notes, show: ctx.settings.notesBadge, focusOn: ctx.focusOn });
    if (!b) return { do: "open", where, host: "" };
    const t = quickNoteTarget(tab, ownPrefix);
    if (t.mode === "inject" && t.host === b.host) return { do: "box", where, host: b.host };
    return { do: "notes", where, host: b.host };
  }

  // The top of the popup (1.9): the notes of the site in front, so a click on a noted site still
  // shows that site's notes, inside the popup, with no injection. The same switch as the click's
  // (show: settings.notesBadge) and never in a private window; Focus mode does not hide them here,
  // since nothing is drawn on the badge. null when the site has no site notes.
  function popupSiteNotes({ tab, notes, show } = {}) {
    if (show === false || !tab || typeof tab !== "object" || tab.incognito) return null;
    const host = noteHost(tab.url || tab.pendingUrl);
    if (!host) return null;
    const site = notesFor(notes, host).site;
    return site.length ? { host, notes: site } : null;
  }

  // The worker's requests to a TabVault page (storage.session noteRequest; 1.9 review): each is for
  // ONE page, and the page that acts tells the worker, which removes it, so a reload or another
  // page never acts on it again. me: { layout, tabId, windowId, search } of the page asking.
  //   show/page:  the tab the worker chose (tabId), or the new tab it opened with ?show=<at>;
  //   show/panel and write/panel: the side panel of that window;
  //   write/page: the new tab opened with ?note=<at>; write/own: the TabVault tab in front (tabId).
  const NOTE_REQUEST_FRESH_MS = 15000;
  function noteRequestForMe(req, me = {}, now = Date.now()) {
    if (!req || typeof req !== "object" || typeof req.at !== "number" || now - req.at > NOTE_REQUEST_FRESH_MS) return false;
    const link = (name) => new URLSearchParams(String(me.search || "")).get(name) === String(req.at);
    if (req.target === "panel") return me.layout === "panel" && req.windowId === me.windowId;
    if (me.layout !== "page") return false;
    if (req.kind === "show") return typeof req.tabId === "number" ? me.tabId === req.tabId : link("show");
    if (req.kind !== "write") return false;
    if (req.target === "page") return link("note");
    if (req.target === "own") return typeof req.tabId === "number" && me.tabId === req.tabId;
    return false;
  }

  // The dashboard's section: the All sites group first, then one group per site by name.
  // filter: "" (everything), "all" (all-sites notes only) or "site" (site notes only).
  // site (1.8.1, the toolbar click's fallback): only that site's group, whatever the filter.
  function groupNotes(list, filter = "", site = "") {
    const cur = Array.isArray(list) ? list : [];
    const out = [];
    const only = cleanHost(site);
    if (only) {
      const mine = cur.filter((n) => n && n.scope === "site" && n.host === only).sort(newestFirst);
      return mine.length ? [{ key: only, label: only, host: only, notes: mine }] : [];
    }
    const everywhere = cur.filter((n) => n && n.scope === "all").sort(newestFirst);
    if (everywhere.length && filter !== "site") out.push({ key: "all", label: "All sites", host: "", notes: everywhere });
    if (filter === "all") return out;
    const hosts = [...new Set(cur.filter((n) => n && n.scope === "site").map((n) => n.host))].sort();
    for (const host of hosts) out.push({ key: host, label: host, host, notes: cur.filter((n) => n && n.scope === "site" && n.host === host).sort(newestFirst) });
    return out;
  }

  function notesSummary(list) {
    const cur = Array.isArray(list) ? list : [];
    const sites = new Set(cur.filter((n) => n && n.scope === "site").map((n) => n.host)).size;
    return `${cur.length} note${cur.length === 1 ? "" : "s"} · ${sites} site${sites === 1 ? "" : "s"}`;
  }

  // The page's search box: every word must be in the note's text or its site ("all sites" for an
  // all-sites note).
  function filterNotes(list, query) {
    const words = String(query || "").toLowerCase().split(" ").map((w) => w.trim()).filter(Boolean);
    const cur = Array.isArray(list) ? list : [];
    if (!words.length) return cur.slice();
    return cur.filter((n) => {
      const hay = `${n.text} ${n.scope === "all" ? "all sites" : n.host}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    });
  }

  function noteDateText(ts, now = Date.now()) {
    const d = new Date(ts);
    const today = new Date(now);
    const dayStart = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
    const days = Math.round((dayStart(today) - dayStart(d)) / 86400000);
    if (days === 0) return "Today";
    if (days === 1) return "Yesterday";
    if (days > 1 && days < 7) return `${days} days ago`;
    const base = `${d.getDate()} ${MONTHS[d.getMonth()]}`;
    return d.getFullYear() === today.getFullYear() ? base : `${base} ${d.getFullYear()}`;
  }

  // Import (from a JSON export): notes not already there are added at the end. A note is "there"
  // when its id is, or when a note of the same scope, site, text and writing time is. An existing
  // note is never changed. full: the cap stopped the merge.
  function mergeNotes(current, incoming) {
    const list = Array.isArray(current) ? current.slice() : [];
    const key = (n) => [n.scope, n.host, n.createdAt, n.text].join(String.fromCharCode(0));
    const ids = new Set(list.map((n) => n && n.id));
    const keys = new Set(list.filter(Boolean).map(key));
    let added = 0;
    let skipped = 0;
    let full = false;
    for (const raw of Array.isArray(incoming) ? incoming : []) {
      const n = cleanNote(raw);
      if (!n || ids.has(n.id) || keys.has(key(n))) { skipped++; continue; }
      if (list.length >= NOTES_MAX) { full = true; skipped++; continue; }
      ids.add(n.id);
      keys.add(key(n));
      list.push(n);
      added++;
    }
    return { list, added, skipped, full };
  }

  async function readNotes(area) {
    const { [NOTES_KEY]: list = [] } = await area.get(NOTES_KEY);
    return cleanNotes(list);
  }

  // Writes the whole list and reads it back; throws when the stored list is not the one written.
  async function writeNotes(area, list) {
    const want = cleanNotes(list);
    await area.set({ [NOTES_KEY]: want });
    const back = await readNotes(area);
    if (JSON.stringify(back) !== JSON.stringify(want)) throw new Error("The notes could not be read back, so the change was not kept.");
    return back;
  }

  return {
    NOTES_KEY, NOTE_MAX_CHARS, NOTES_MAX, TITLE_MAX, NOTE_BADGE_COLOR, NOTE_BADGE_TEXT_COLOR,
    NOTE_FRAME_PATH, NOTE_FRAME_TYPES, NOTE_GRANT_OPEN_MS, NOTE_GRANT_KEEP_MS, isNoteFrameSender, isOwnPageSender, isNoteHolderSender, noteHolderAllows, NOTE_HOLDER_FAIL_MS, newNoteGrant, noteGrantAllows,
    cutText, charCount, noteHost, cleanHost, quickNoteTarget, cleanNote, cleanNotes, addNote, editNote, removeNotes, restoreNotes,
    notesFor, headingFor, noteActionTitle, noteBadge, actionClickPlan, menuNoteAction, popupSiteNotes, NOTE_REQUEST_FRESH_MS, noteRequestForMe, groupNotes, notesSummary, filterNotes, noteDateText, mergeNotes, readNotes, writeNotes,
  };
});
