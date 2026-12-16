// The quick-note box itself (1.8): the script of app/quick-note-frame.html, a page of the
// extension shown in a frame on the page in front. Because the frame belongs to the extension and
// not to the page, the page's scripts cannot read what is shown or typed here, and keys pressed
// here never reach the page's listeners.
//
// The page around can load this file's page too (it is web accessible, as any framed extension
// page must be), so this script trusts nothing about where it is: it draws nothing and offers
// nothing until the worker answers that the quick-note command opened a frame for this tab moments
// ago and that this document is that frame (the one-time word in the address is checked together
// with the tab and the time, and is worth nothing alone). A copy made by a page gets a refusal and
// stays empty. It listens to no window message at all; it talks only to the worker. The only
// things it can ask: the notes to show, save this text, open the Notes section, open the TabVault
// page (1.8.1), close me (and it says when it has drawn). There is no way to delete or change a note from here. Text nodes only.
//
// It never leaves an empty frame behind: refused, closed, or unable to say that it drew, it goes
// to a blank page, and the holder on the page removes itself when its frame loads a second time
// (app/quick-note.js).
(() => {
  // Only as the direct child of a tab's page: never as a tab of its own, never deeper.
  if (window.parent === window || window.parent !== window.top) return;
  const nonce = location.hash.slice(1);
  if (!nonce) return;

  const send = (msg) => {
    try {
      return chrome.runtime.sendMessage(msg).catch(() => null);
    } catch {
      return Promise.resolve(null); // the extension was updated or reloaded
    }
  };
  const el = (tag, attrs = {}, ...children) => {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === "class") node.className = v;
      else if (v !== undefined && v !== null) node.setAttribute(k, v);
    }
    for (const c of children) if (c !== null && c !== undefined) node.append(c);
    return node;
  };
  const GONE = "TabVault was updated or reloaded. Press the shortcut again.";
  let left = false;
  const leave = () => {
    if (left) return;
    left = true;
    location.replace("about:blank");
  };

  function draw(data) {
    const theme = data.theme === "light" || data.theme === "dark" ? data.theme : "system";
    document.documentElement.dataset.theme = theme;
    const siteName = String(data.host || "");
    const site = Array.isArray(data.site) ? data.site : [];
    const everywhere = Array.isArray(data.all) ? data.all : [];
    const hasNotes = site.length + everywhere.length > 0;
    const card = (n, where) => el("div", { class: "qn-card" },
      el("div", { class: "qn-text" }, String(n.text || "")),
      el("div", { class: "qn-meta" }, `${where} · ${String(n.when || "")}`));

    const area = el("textarea", { id: "qn-text", maxlength: String(Number(data.maxChars) > 0 ? Number(data.maxChars) : 2000), "aria-label": hasNotes ? "Add another note" : "Your note" });
    let scope = siteName ? "site" : "all";
    const radio = (value, text) => el("button", { type: "button", role: "radio", "data-scope": value }, text);
    const radios = { site: radio("site", "This site"), all: radio("all", "All sites") };
    if (!siteName) radios.site.disabled = true;
    function choose(value, focus) {
      if (value === "site" && !siteName) return;
      scope = value;
      for (const [v, b] of Object.entries(radios)) {
        b.setAttribute("aria-checked", String(v === scope));
        b.tabIndex = v === scope ? 0 : -1;
      }
      if (focus) radios[scope].focus();
    }
    choose(scope, false);
    // The two-way switch: a radio group with one tab stop; the arrows or Space change it (Enter
    // saves, as in the text area).
    const group = el("div", { class: "qn-switch", role: "radiogroup", "aria-label": "Keep this note for" }, radios.site, radios.all);
    for (const [v, b] of Object.entries(radios)) b.addEventListener("click", (e) => { if (e.isTrusted) choose(v, false); });
    group.addEventListener("keydown", (e) => {
      if (!e.isTrusted) return;
      if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", " "].includes(e.key)) {
        e.preventDefault();
        choose(scope === "site" ? "all" : "site", true);
      }
    });
    const save = el("button", { type: "button", id: "qn-save" }, "Save");
    const openAll = hasNotes ? el("button", { type: "button", id: "qn-open-all" }, "Open all notes") : null;
    // 1.8.1: the toolbar click opens this box on a site with notes, so TabVault itself is one click on.
    const openTv = el("button", { type: "button", id: "qn-open-tabvault", title: "Open the TabVault page" }, "Open TabVault");
    const status = el("div", { id: "qn-status", role: "status", "aria-live": "polite" });
    const say = (text, bad) => { status.textContent = text; status.className = bad ? "bad" : ""; };
    const hint = (key, text) => el("span", {}, el("kbd", {}, key), ` ${text}`);

    const list = hasNotes ? el("div", { class: "qn-list" },
      ...(site.length ? [el("div", { class: "qn-heading" }, String(data.siteHeading || "")), ...site.map((n) => card(n, "This site"))] : []),
      ...(everywhere.length ? [el("div", { class: "qn-heading" }, String(data.allHeading || "")), ...everywhere.map((n) => card(n, "All sites"))] : [])) : null;
    const box = el("div", { id: "qn-box", role: "dialog", "aria-label": "TabVault quick note" },
      el("div", { class: "qn-head" }, el("div", { class: "qn-title" }, "Quick note"), el("div", { class: "qn-host" }, siteName), openTv),
      list,
      el("label", { class: hasNotes ? "qn-label" : "qn-label grow" }, hasNotes ? "Add another" : "Your note", area),
      el("div", { class: "qn-row" }, group, el("div", { class: "qn-space" }), openAll, save),
      status,
      el("div", { class: "qn-hints" }, hint("Enter", "save"), hint("Tab", "then Space: this site / all sites"), hint("Esc", "close")));

    let closed = false;
    let busy = false;
    const close = () => {
      if (closed) return;
      closed = true;
      box.remove(); // nothing stays on screen even if the frame itself is slow to go
      // Answered or refused, with the extension there or gone: the frame leaves, so the holder goes.
      send({ type: "noteBoxClose" }).then(leave, leave);
    };
    function saveNote() {
      if (busy || closed) return;
      if (!area.value.trim()) { say("Write something first.", true); area.focus(); return; }
      busy = true;
      save.disabled = true;
      send({ type: "noteAdd", text: area.value, scope }).then((r) => {
        busy = false;
        save.disabled = false;
        if (r === null) { say(GONE, true); return; }
        if (!r || !r.ok) { say((r && r.error) || "The note could not be saved.", true); return; }
        area.value = "";
        say(scope === "all" ? "Saved for all sites." : `Saved for ${siteName}.`);
        setTimeout(close, 900);
      });
    }
    save.addEventListener("click", (e) => { if (e.isTrusted) saveNote(); });
    if (openAll) openAll.addEventListener("click", (e) => { if (e.isTrusted) send({ type: "noteOpenAll" }).then((r) => (r === null ? say(GONE, true) : close())); });
    openTv.addEventListener("click", (e) => { if (e.isTrusted) send({ type: "noteOpenTabVault" }).then((r) => (r === null ? say(GONE, true) : close())); });
    // Enter saves, Shift+Enter is a new line, Esc closes; Tab moves on as in any form.
    box.addEventListener("keydown", (e) => {
      if (!e.isTrusted) return;
      if (e.key === "Escape") { e.preventDefault(); close(); return; }
      if (e.key === "Enter" && (e.target === area || e.target === radios.site || e.target === radios.all) && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey && !e.isComposing) { e.preventDefault(); saveNote(); }
    });
    document.body.append(box);
    area.focus();
    // The frame gets the keyboard a moment after it is placed: the text area takes it then.
    window.addEventListener("focus", () => { if (!closed && (document.activeElement === document.body || !document.activeElement)) area.focus(); });
    // Drawn: the worker tells the holder to show the frame and take clicks. If that cannot be said
    // (the grant is gone, the holder is gone), there is no box to use: leave.
    send({ type: "noteBoxDrawn" }).then((r) => { if (!r || r.ok !== true) { closed = true; box.remove(); leave(); } });
  }

  send({ type: "noteBoxOpen", nonce }).then((r) => { if (r && r.ok === true) draw(r); else leave(); });
})();
