// TabVault 1.8 "Quick note": the page side. The Notes section under Snoozed, the note box as a
// dialog (New note, Edit, and the shortcut's fallback where a page cannot take the box), the
// search over notes, and the requests the worker leaves in storage.session. The decisions are in
// lib/notes.js; the page only reads the notes, and every write goes through the worker
// (noteAdd, noteEdit, noteDelete, noteRestore, notesImport). Text nodes only (el()).
(() => {
  const TV = self.TabVault;
  const App = window.TabVaultApp;
  const { el, toast, closeDialog, openDialog } = App;
  const $ = (id) => document.getElementById(id);
  const NOTE_REQUEST_KEY = "noteRequest";
  const REQUEST_FRESH_MS = 15000;
  const UNDO_MS = 10000;
  const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
  const send = (msg) => chrome.runtime.sendMessage(msg).catch((e) => ({ ok: false, error: e.message || String(e) }));

  // filter: "" (All), "all" (All sites notes) or "site" (By site). site (1.8.1): one site only, set
  // by the toolbar click on a site whose page cannot take the box; any chip clears it.
  // undo: { notes, timer } after a delete.
  const st = { notes: [], open: false, filter: "", site: "", undo: null, handled: new Set() };

  async function loadNotes() {
    st.notes = await TV.readNotes(chrome.storage.local).catch(() => []);
    renderNotes();
  }

  // ---- the Notes section -----------------------------------------------------------------------
  // "Open site": the open tab of that site when there is one, else the site's front page in a new
  // tab (only the host name is kept with a note, never an address).
  async function openSite(host) {
    for (const w of App.getSession().windows) {
      const t = w.tabs.find((x) => TV.noteHost(x.url) === host);
      if (t) { await App.switchTo(t.id, w.id); return; }
    }
    await chrome.tabs.create({ url: `https://${host}/`, active: true });
  }
  async function deleteNote(n) {
    const r = await send({ type: "noteDelete", ids: [n.id] });
    if (!r || !r.ok) { toast(`Could not delete: ${r && r.error}`); return; }
    if (st.undo) clearTimeout(st.undo.timer);
    st.undo = { notes: r.removed || [], timer: setTimeout(() => { st.undo = null; renderNotes(); }, UNDO_MS) };
    toast("Note deleted");
    renderNotes();
    const undo = $("notes-undo");
    if (undo) undo.focus();
  }
  async function undoDelete() {
    const u = st.undo;
    if (!u) return;
    clearTimeout(u.timer);
    st.undo = null;
    const r = await send({ type: "noteRestore", notes: u.notes });
    toast(r && r.ok ? "Note restored" : `Could not restore: ${r && r.error}`);
    renderNotes();
  }
  function noteRow(n, now) {
    const meta = [TV.noteDateText(n.createdAt, now)];
    if (n.scope === "all") meta.push("shown on every site");
    else if (n.title) meta.push(`written on "${n.title}"`);
    if (n.updatedAt > n.createdAt) meta.push("edited");
    return el("div", { class: "nrow", dataset: { note: n.id } },
      el("div", { class: "nbody" },
        el("div", { class: "ntext" }, n.text),
        el("div", { class: "nmeta", title: new Date(n.createdAt).toLocaleString() }, meta.join(" · "))),
      el("div", { class: "nacts" },
        n.scope === "site" ? el("button", { type: "button", class: "n-open", title: `Go to ${n.host}`, onclick: () => openSite(n.host).catch((e) => toast(`Could not open: ${e.message || e}`)) }, "Open site") : null,
        el("button", { type: "button", class: "n-edit", onclick: () => openDialog("note", { edit: n }) }, "Edit"),
        el("button", { type: "button", class: "n-delete", onclick: () => deleteNote(n) }, "Delete")));
  }
  function chip(value, label) {
    const on = !st.site && st.filter === value;
    return el("button", { type: "button", class: on ? "nchip on" : "nchip", "aria-pressed": String(on), dataset: { filter: value || "everything" }, onclick: () => { st.filter = value; st.site = ""; renderNotes(); } }, label);
  }
  // The one-site chip: pressed while the section shows one site only; a click shows everything again.
  function siteChip() {
    return el("button", { type: "button", class: "nchip on", "aria-pressed": "true", id: "notes-site-chip", dataset: { filter: "one-site" }, title: "Show every note again", onclick: () => { st.site = ""; st.filter = ""; renderNotes(); } }, `Only ${st.site} ✕`);
  }
  function renderNotes() {
    const q = App.getQuery().trim();
    const matched = q ? TV.filterNotes(st.notes, q) : st.notes;
    const groups = TV.groupNotes(matched, st.filter, st.site);
    // 1.9: the Notes section of its own, drawn while it is shown. In the Tabs section a search
    // that finds notes says so in the switcher ("Notes 2 of 5") instead of opening anything.
    const open = App.getSection() === "notes" && (st.notes.length > 0 || Boolean(st.undo));
    $("notes").hidden = st.notes.length === 0 && !st.undo;
    $("notes-empty").hidden = st.notes.length > 0 || Boolean(st.undo);
    $("notes-count").textContent = q ? `${matched.length} of ${TV.notesSummary(st.notes)}` : TV.notesSummary(st.notes);
    $("notes-list").hidden = !open;
    if (App.renderSectionCounts) App.renderSectionCounts();
    renderSiteNotes();
    if (!open) { $("notes-list").replaceChildren(); return; }
    const now = Date.now();
    const nodes = [el("div", { class: "nchips", role: "group", "aria-label": "Which notes to show" }, chip("", "All"), chip("all", "All sites notes"), chip("site", "By site"), st.site ? siteChip() : null)];
    // One line when the Quick note command has no key (Chrome gives a key only when it is free).
    if (!App.commandKey("quick-note")) nodes.push(el("p", { class: "nempty", id: "notes-key-hint" }, "The Quick note shortcut has no key. ", el("button", { type: "button", class: "small", id: "notes-key-set", title: TV.SHORTCUTS_PAGE, onclick: App.openShortcutsPage }, "Set one in Chrome's shortcuts page")));
    if (st.undo) nodes.push(el("div", { class: "nundo", role: "status" }, el("span", {}, `${plural(st.undo.notes.length, "note")} deleted.`), el("button", { type: "button", id: "notes-undo", class: "small", onclick: undoDelete }, "Undo")));
    if (!groups.length) nodes.push(el("p", { class: "nempty" }, q ? "No note matches the search." : "No notes here."));
    for (const g of groups) {
      nodes.push(el("div", { class: "ngroup", dataset: { site: g.key } },
        el("div", { class: "nhead" },
          App.favicon({ id: `note-${g.key}`, favIconUrl: "" }, g.host || "all"),
          el("span", { class: "nsite mono" }, g.label),
          el("span", { class: "ncount" }, plural(g.notes.length, "note"))),
        ...g.notes.map((n) => noteRow(n, now))));
    }
    $("notes-list").replaceChildren(...nodes);
  }
  function showNotes(site = "") {
    st.open = true;
    st.site = TV.cleanHost(site);
    App.setSection("notes");
    if (!st.notes.length) toast(TV.noNotesHint(App.commandKey("quick-note")));
  }

  // ---- the popup's site notes (1.9) ---------------------------------------------------------------
  // The 1.8.1 rule, kept in popup mode: a click on a site with notes shows that site's notes. Here
  // they sit on top of the popup (Tabs and Recently closed; the Notes section opens on that site),
  // newest first, three at most, with a field that adds one more for the site. Nothing is put on
  // the page: the popup is TabVault's own. The site and the title come from the tab list.
  const SITE_NOTES_SHOWN = 3;
  let siteKey = "";
  function frontTab() {
    const id = App.getCurrentWindowId();
    const w = App.getSession().windows.find((x) => x.id === id);
    const t = w && w.tabs.find((x) => x.active);
    return t ? { ...t, incognito: Boolean(w.incognito) } : null;
  }
  function renderSiteNotes() {
    const box = $("site-notes");
    if (App.getLayout() !== "popup") { box.hidden = true; return; }
    const tab = frontTab();
    const got = TV.popupSiteNotes({ tab, notes: st.notes, show: App.getSettings().notesBadge });
    if (!got) { box.hidden = true; box.replaceChildren(); siteKey = ""; return; }
    // Redrawn only when the site or its notes change, so a tab event never wipes what is being typed.
    const key = got.host + "|" + got.notes.map((n) => n.id + n.updatedAt).join(",");
    if (key === siteKey && !box.hidden) return;
    siteKey = key;
    const now = Date.now();
    const area = el("textarea", { id: "site-note-text", rows: "2", maxlength: String(TV.NOTE_MAX_CHARS), placeholder: `Add a note for ${got.host}`, "aria-label": `Add a note for ${got.host}` });
    const save = async () => {
      const text = area.value;
      if (!text.trim()) return;
      area.disabled = true;
      const r = await send({ type: "noteAdd", text, scope: "site", host: got.host, title: tab.title || "" });
      area.disabled = false;
      if (!r || !r.ok) { toast((r && r.error) || "The note could not be saved."); area.focus(); return; }
      toast(`Note saved for ${got.host}`);
    };
    area.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Escape") { e.preventDefault(); area.blur(); $("search").focus(); return; }
      if (e.key === "Enter" && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey && !e.isComposing) { e.preventDefault(); save(); }
    });
    const more = got.notes.length - SITE_NOTES_SHOWN;
    box.replaceChildren(
      el("div", { class: "shost" }, App.favicon({ id: "site-notes-fav", favIconUrl: tab.favIconUrl || "" }, got.host), el("span", { class: "mono" }, got.host), el("span", { class: "ncount" }, plural(got.notes.length, "note"))),
      ...got.notes.slice(0, SITE_NOTES_SHOWN).map((n) => el("div", { class: "snote", dataset: { note: n.id } }, n.text, el("span", { class: "nmeta" }, TV.noteDateText(n.createdAt, now)))),
      area,
      el("div", { class: "srow" }, el("span", {}, "Enter saves · Shift+Enter new line"),
        el("button", { type: "button", class: "small", id: "site-notes-all", onclick: () => showNotes(got.host) }, more > 0 ? `All ${got.notes.length}` : "In Notes")));
    box.hidden = false;
  }
  App.renderSiteNotes = renderSiteNotes;
  // The popup opened on the Notes section of a noted site: that site's notes first.
  function popupNotesFirst() {
    if (App.getLayout() !== "popup" || App.getSection() !== "notes") return;
    const got = TV.popupSiteNotes({ tab: frontTab(), notes: st.notes, show: App.getSettings().notesBadge });
    if (got) { st.site = got.host; renderNotes(); }
  }

  // ---- the note box as a dialog ------------------------------------------------------------------
  // { host, title }: a new note, for that site when there is one (the shortcut's fallback hands
  // them over), else for a site the user types or for all sites. { edit: note }: change its text.
  App.dialogs.note = (box, { host = "", title = "", edit = null } = {}) => {
    const fixedHost = edit ? "" : TV.cleanHost(host);
    const mine = edit ? { site: [], all: [] } : TV.notesFor(st.notes, fixedHost);
    const hasNotes = mine.site.length + mine.all.length > 0;
    const now = Date.now();
    const err = el("p", { class: "muted", id: "note-error", role: "status" });
    const area = el("textarea", { id: "note-text", rows: "4", maxlength: String(TV.NOTE_MAX_CHARS), "aria-label": edit ? "Note text" : hasNotes ? "Add another note" : "Your note" });
    if (edit) area.value = edit.text;
    const scopeSite = el("input", { type: "radio", name: "note-scope", id: "note-scope-site", value: "site", checked: fixedHost ? "" : null });
    const scopeAll = el("input", { type: "radio", name: "note-scope", id: "note-scope-all", value: "all", checked: fixedHost ? null : "" });
    const siteInput = el("input", { type: "text", id: "note-site", placeholder: "github.com", "aria-label": "Site name", autocomplete: "off", spellcheck: "false" });
    siteInput.addEventListener("input", () => { scopeSite.checked = true; });
    const save = el("button", { type: "button", class: "primary", id: "note-save" }, "Save");
    let busy = false;
    const go = async () => {
      if (busy) return;
      const text = area.value;
      if (!text.trim()) { err.textContent = "Write something first."; area.focus(); return; }
      let msg;
      if (edit) msg = { type: "noteEdit", id: edit.id, text };
      else if (scopeAll.checked) msg = { type: "noteAdd", text, scope: "all" };
      else {
        const site = fixedHost || TV.cleanHost(siteInput.value);
        if (!site) { err.textContent = "Type the site's name, for example github.com, or choose All sites."; siteInput.focus(); return; }
        msg = { type: "noteAdd", text, scope: "site", host: site, title: fixedHost ? title : "" };
      }
      busy = true;
      save.disabled = true;
      const r = await send(msg);
      busy = false;
      save.disabled = false;
      if (!r || !r.ok) { err.textContent = (r && r.error) || "The note could not be saved."; return; }
      st.open = true;
      closeDialog();
      toast(edit ? "Note changed" : msg.scope === "all" ? "Note saved for all sites" : `Note saved for ${msg.host}`);
    };
    save.addEventListener("click", go);
    // Enter saves, Shift+Enter is a new line; Tab moves on to the switch as in any form.
    area.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey && !e.isComposing) { e.preventDefault(); go(); }
    });
    const card = (n, where) => el("div", { class: "ncard" }, el("div", { class: "ntext" }, n.text), el("div", { class: "nmeta" }, `${where} · ${TV.noteDateText(n.createdAt, now)}`));
    const existing = [];
    if (mine.site.length) existing.push(el("div", { class: "nmeta", id: "note-site-heading" }, TV.headingFor(mine.site.length, "site")), ...mine.site.map((n) => card(n, "This site")));
    if (mine.all.length) existing.push(el("div", { class: "nmeta", id: "note-all-heading" }, TV.headingFor(mine.all.length, "all")), ...mine.all.map((n) => card(n, "All sites")));
    const where = edit
      ? el("p", { class: "muted", id: "note-where" }, edit.scope === "all" ? "Shown on every site." : `For ${edit.host}.`)
      : el("div", { class: "row", role: "radiogroup", "aria-label": "Keep this note for", id: "note-scope" },
        el("label", { class: "opt" }, scopeSite, fixedHost ? ` This site (${fixedHost})` : " A site "),
        fixedHost ? null : siteInput,
        el("label", { class: "opt" }, scopeAll, " All sites"));
    // filter(Boolean): replaceChildren would write a null child as the text "null".
    box.replaceChildren(...[
      el("h2", {}, edit ? "Edit note" : "Quick note", fixedHost ? el("span", { class: "version", id: "note-host" }, fixedHost) : null),
      existing.length ? el("div", { class: "col nexisting" }, ...existing) : null,
      el("label", { class: "col" }, edit ? "Note" : hasNotes ? "Add another" : "Your note", area),
      where,
      err,
      el("div", { class: "row" }, save, el("button", { type: "button", id: "note-cancel", onclick: closeDialog }, "Cancel"),
        !edit && st.notes.length ? el("button", { type: "button", id: "note-open-all", onclick: () => { closeDialog(); showNotes(); } }, "Open all notes") : null,
        el("span", { class: "muted" }, "Enter saves · Shift+Enter new line · Esc closes")),
    ].filter(Boolean));
    area.focus();
  };

  // ---- import ---------------------------------------------------------------------------------------
  // A JSON export carrying notes: one button adds the ones not already there (app/dialogs.js
  // shows these nodes above the window chooser).
  App.notesImportNodes = (session) => {
    const incoming = Array.isArray(session.notes) ? session.notes : [];
    if (!incoming.length) return [];
    const n = incoming.length;
    const add = el("button", { type: "button", id: "import-notes" }, `Add ${plural(n, "note")}`);
    const out = el("span", { class: "muted", id: "import-notes-result" }, "This file also holds notes.");
    add.addEventListener("click", async () => {
      add.disabled = true;
      const r = await send({ type: "notesImport", notes: incoming });
      if (!r || !r.ok) { add.disabled = false; out.textContent = `Could not add the notes: ${r && r.error}`; return; }
      const rest = n - r.added;
      out.textContent = r.added
        ? `Added ${plural(r.added, "note")}${rest ? `; ${rest} ${rest === 1 ? "was" : "were"} already there or could not be read` : ""}${r.full ? "; the limit of 500 notes was reached" : ""}.`
        : r.full ? "No room: TabVault keeps at most 500 notes." : "Every note in this file is already there.";
    });
    return [el("div", { class: "row" }, add, out)];
  };

  // ---- requests from the worker ------------------------------------------------------------------
  // The shortcut on a page that cannot take the box, the box's "Open all notes", and the shortcut
  // pressed on this page: the worker writes what it wants into storage.session; the page it is
  // meant for acts once, while the request is fresh.
  async function onRequest(req) {
    if (!req || typeof req.at !== "number" || st.handled.has(req.at) || Date.now() - req.at > REQUEST_FRESH_MS) return;
    const layout = App.getLayout();
    if (req.kind === "show") {
      // target "panel" (1.8.1): the side panel of that window; anything else: the full page.
      const forMe = req.target === "panel" ? layout === "panel" && req.windowId === App.getCurrentWindowId() : layout === "page";
      if (!forMe) return;
      st.handled.add(req.at);
      showNotes(typeof req.host === "string" ? req.host : "");
      return;
    }
    if (req.kind !== "write") return;
    let mine = false;
    if (req.target === "panel") mine = layout === "panel" && req.windowId === App.getCurrentWindowId();
    else if (req.target === "page") mine = new URLSearchParams(location.search).get("note") === String(req.at);
    else if (req.target === "own") {
      const own = await chrome.tabs.getCurrent().catch(() => null);
      mine = Boolean(own) && own.id === req.tabId;
    }
    if (!mine || st.handled.has(req.at)) return;
    st.handled.add(req.at);
    openDialog("note", { host: req.host, title: req.title });
  }

  App.getNotes = () => st.notes.slice();
  App.renderNotes = renderNotes;
  App.showNotes = showNotes;

  $("notes-new").addEventListener("click", () => openDialog("note", {}));
  $("btn-note").addEventListener("click", () => openDialog("note", {}));
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes[TV.NOTES_KEY]) loadNotes().catch(console.error);
    if (area === "session" && changes[NOTE_REQUEST_KEY]) onRequest(changes[NOTE_REQUEST_KEY].newValue).catch(console.error);
  });
  // After the page has started (its window is known), so a panel request can be matched.
  App.ready.then(loadNotes).then(popupNotesFirst).then(() => chrome.storage.session.get(NOTE_REQUEST_KEY)).then((got) => onRequest(got[NOTE_REQUEST_KEY])).catch(console.error);
})();
