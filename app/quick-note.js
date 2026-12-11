// Quick note's box (1.8). The worker injects this one file with chrome.scripting.executeScript into
// the top frame of the tab in front, only when the user presses the quick-note shortcut (which
// grants activeTab for that tab), right after putting globalThis.tabvaultNoteInit into this
// isolated world (which the page cannot see): the box's random element name, the site's host
// name, the notes to show and the theme. It reads nothing from the page: no text, no form, no
// selection, no cookie, no address; the only DOM it touches is its own element, which it appends
// to the document element. It draws a small box at the top right inside a closed shadow root, so
// the page's scripts and styles cannot reach it; styles are set through the CSSOM (element.style),
// which a page's Content-Security-Policy does not block. It sends the worker two messages and
// nothing else: save this note, open the Notes section. The worker takes the site from the tab
// itself, never from here. No HTML strings anywhere: text nodes only.
(() => {
  const init = globalThis.tabvaultNoteInit;
  globalThis.tabvaultNoteInit = null;
  if (!init || typeof init.tag !== "string" || !init.tag.startsWith("x-")) return;
  const TAG = init.tag;
  // A second press of the shortcut redraws the box (with the notes as they are now); a box left
  // by an earlier copy of the extension is removed by its element name.
  if (globalThis.tabvaultNoteBox) globalThis.tabvaultNoteBox.close();
  for (const old of document.querySelectorAll(TAG)) old.remove();

  const dark = init.theme === "dark" || (init.theme !== "light" && typeof matchMedia === "function" && matchMedia("(prefers-color-scheme: dark)").matches);
  // The page tokens of app/index.html, light and dark.
  const C = dark
    ? { g: "#131518", g2: "#1B1E23", g3: "#22262C", t: "#EDEFF2", t2: "#9AA1AB", l: "#2C3138", p: "#F2B84B", pInk: "#1A1200", danger: "#F0645A" }
    : { g: "#F7F7F5", g2: "#FFFFFF", g3: "#F0F0EC", t: "#17191C", t2: "#6B6F76", l: "#E1E2DD", p: "#B7791F", pInk: "#FFFFFF", danger: "#C0392B" };
  const SANS = "system-ui, -apple-system, 'Segoe UI', sans-serif";
  const MONO = "ui-monospace, 'Cascadia Mono', Consolas, monospace";

  const set = (node, styles) => { for (const [k, v] of Object.entries(styles)) node.style.setProperty(k, v, "important"); return node; };
  const make = (tag, styles, text) => {
    const node = set(document.createElement(tag), { "box-sizing": "border-box", margin: "0", ...styles });
    if (text !== undefined) node.textContent = text;
    return node;
  };
  // A focus ring drawn by hand: there is no stylesheet here to hold a :focus rule.
  const ring = (node, offset = "1px", color = C.p) => {
    node.addEventListener("focus", () => set(node, { outline: `2px solid ${color}`, "outline-offset": offset }));
    node.addEventListener("blur", () => set(node, { outline: "none" }));
    return node;
  };

  const host = document.createElement(TAG);
  set(host, {
    all: "initial", position: "fixed", top: "16px", right: "16px", "z-index": "2147483647", display: "block",
    width: "380px", "max-width": "calc(100vw - 32px)", margin: "0", padding: "0", border: "0",
  });
  const root = host.attachShadow({ mode: "closed" });

  const box = make("div", {
    display: "flex", "flex-direction": "column", gap: "12px", padding: "16px", "max-height": "calc(100vh - 32px)", overflow: "auto",
    background: C.g2, color: C.t, border: `1px solid ${C.l}`, "border-radius": "12px", "box-shadow": "0 18px 48px rgba(0, 0, 0, 0.45)",
    font: `400 14px/1.45 ${SANS}`, "text-align": "left", direction: "ltr", "color-scheme": dark ? "dark" : "light",
  });
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-label", "TabVault quick note");

  const head = make("div", { display: "flex", "align-items": "center", "justify-content": "space-between", gap: "12px" });
  const siteName = typeof init.host === "string" ? init.host : "";
  head.append(
    make("div", { "font-size": "15px", "font-weight": "600", color: C.t }, "Quick note"),
    make("div", { "font-size": "12px", color: C.t2, overflow: "hidden", "text-overflow": "ellipsis", "white-space": "nowrap", "min-width": "0" }, siteName));
  box.append(head);

  // The notes already kept: this site's, then the all-sites ones under their own heading.
  const card = (n, where) => {
    const c = make("div", { display: "flex", "flex-direction": "column", gap: "4px", padding: "10px 12px", background: C.g3, border: `1px solid ${C.l}`, "border-radius": "8px" });
    c.append(
      make("div", { "font-size": "14px", "line-height": "1.45", color: C.t, "white-space": "pre-wrap", "overflow-wrap": "anywhere" }, String(n.text || "")),
      make("div", { "font-size": "12px", color: C.t2 }, `${where} · ${String(n.when || "")}`));
    return c;
  };
  const site = Array.isArray(init.site) ? init.site : [];
  const everywhere = Array.isArray(init.all) ? init.all : [];
  const hasNotes = site.length + everywhere.length > 0;
  if (hasNotes) {
    const list = make("div", { display: "flex", "flex-direction": "column", gap: "8px", "max-height": "40vh", overflow: "auto" });
    if (site.length) list.append(make("div", { "font-size": "12px", color: C.t2 }, String(init.siteHeading || "")), ...site.map((n) => card(n, "This site")));
    if (everywhere.length) list.append(make("div", { "font-size": "12px", color: C.t2 }, String(init.allHeading || "")), ...everywhere.map((n) => card(n, "All sites")));
    box.append(list);
  }

  const label = make("label", { display: "flex", "flex-direction": "column", gap: "6px", "font-size": "12px", color: C.t2 }, hasNotes ? "Add another" : "Your note");
  const area = make("textarea", {
    display: "block", width: "100%", height: hasNotes ? "56px" : "96px", resize: "none", padding: "10px",
    background: C.g, color: C.t, border: `1px solid ${C.p}`, "border-radius": "8px", font: `400 14px/1.45 ${SANS}`,
  });
  area.maxLength = Number(init.maxChars) > 0 ? Number(init.maxChars) : 2000;
  area.setAttribute("aria-label", hasNotes ? "Add another note" : "Your note");
  ring(area, "0");
  label.append(area);
  box.append(label);

  // The two-way switch: a radio group with one tab stop; the arrows or Space change it (Enter
  // saves, as in the text area).
  let scope = siteName ? "site" : "all";
  const group = make("div", { display: "flex", border: `1px solid ${C.l}`, "border-radius": "8px", overflow: "hidden", "font-size": "13px" });
  group.setAttribute("role", "radiogroup");
  group.setAttribute("aria-label", "Keep this note for");
  const radio = (value, text) => {
    const b = make("button", { padding: "7px 12px", border: "0", cursor: "pointer", font: `400 13px/1.3 ${SANS}` }, text);
    b.type = "button";
    b.setAttribute("role", "radio");
    ring(b, "-3px", C.t); // the page ink: it shows on the amber of the chosen side too
    b.addEventListener("click", (e) => { if (e.isTrusted) choose(value, false); });
    return b;
  };
  const radios = { site: radio("site", "This site"), all: radio("all", "All sites") };
  if (!siteName) { radios.site.disabled = true; set(radios.site, { cursor: "default", opacity: "0.5" }); }
  function choose(value, focus) {
    if (value === "site" && !siteName) return;
    scope = value;
    for (const [v, b] of Object.entries(radios)) {
      const on = v === scope;
      b.setAttribute("aria-checked", String(on));
      b.tabIndex = on ? 0 : -1;
      set(b, { background: on ? C.p : "transparent", color: on ? C.pInk : C.t2, "font-weight": on ? "600" : "400" });
    }
    if (focus) radios[scope].focus();
  }
  choose(scope, false);
  group.addEventListener("keydown", (e) => {
    if (!e.isTrusted) return;
    if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", " "].includes(e.key)) {
      e.preventDefault();
      e.stopPropagation();
      choose(scope === "site" ? "all" : "site", true);
    }
  });
  group.append(radios.site, radios.all);

  const save = make("button", { padding: "8px 16px", border: "0", "border-radius": "8px", cursor: "pointer", background: C.p, color: C.pInk, font: `600 13px/1.3 ${SANS}` }, "Save");
  save.type = "button";
  ring(save);
  const openAll = make("button", { padding: "8px 6px", border: "0", cursor: "pointer", background: "transparent", color: C.t2, "text-decoration": "underline", font: `400 12px/1.3 ${SANS}` }, "Open all notes");
  openAll.type = "button";
  ring(openAll);
  const row = make("div", { display: "flex", "align-items": "center", gap: "8px", "flex-wrap": "wrap" });
  row.append(group, make("div", { "flex-grow": "1" }));
  if (hasNotes) row.append(openAll);
  row.append(save);
  box.append(row);

  const status = make("div", { "font-size": "12px", color: C.t2, "min-height": "17px" });
  status.setAttribute("role", "status");
  status.setAttribute("aria-live", "polite");
  const say = (text, bad) => { status.textContent = text; set(status, { color: bad ? C.danger : C.t2 }); };
  box.append(status);

  const hints = make("div", { display: "flex", gap: "14px", "flex-wrap": "wrap", "align-items": "center", "font-size": "12px", color: C.t2 });
  const hint = (key, text) => {
    const s = make("span", {});
    s.append(make("span", { font: `500 12px/1.3 ${MONO}`, color: C.t, background: C.g3, border: `1px solid ${C.l}`, "border-radius": "5px", padding: "2px 7px" }, key), ` ${text}`);
    return s;
  };
  hints.append(hint("Enter", "save"), hint("Tab", "then Space: this site / all sites"), hint("Esc", "close"));
  box.append(hints);

  let closed = false;
  let timer = null;
  function close() {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    host.remove();
    if (globalThis.tabvaultNoteBox && globalThis.tabvaultNoteBox.host === host) globalThis.tabvaultNoteBox = null;
  }
  const send = (msg) => {
    try {
      return chrome.runtime.sendMessage(msg);
    } catch (e) {
      return Promise.reject(e); // the extension was updated or reloaded
    }
  };
  const GONE = "TabVault was updated or reloaded. Press the shortcut again.";
  let busy = false;
  function saveNote() {
    if (busy || closed) return;
    if (!area.value.trim()) { say("Write something first.", true); area.focus(); return; }
    busy = true;
    save.disabled = true;
    send({ type: "noteAdd", text: area.value, scope }).then((r) => {
      busy = false;
      save.disabled = false;
      if (!r || !r.ok) { say((r && r.error) || "The note could not be saved.", true); return; }
      area.value = "";
      say(scope === "all" ? "Saved for all sites." : `Saved for ${siteName}.`);
      timer = setTimeout(close, 900);
    }, () => { busy = false; save.disabled = false; say(GONE, true); });
  }
  save.addEventListener("click", (e) => { if (e.isTrusted) saveNote(); });
  openAll.addEventListener("click", (e) => {
    if (!e.isTrusted) return;
    send({ type: "noteOpenAll" }).then(() => close(), () => say(GONE, true));
  });
  // Keys typed in the box stay in the box (a page's own one-key shortcuts must not fire while a
  // note is written). Enter saves, Shift+Enter is a new line, Esc closes; Tab moves on as usual.
  for (const type of ["keydown", "keypress", "keyup"]) box.addEventListener(type, (e) => e.stopPropagation());
  box.addEventListener("keydown", (e) => {
    if (!e.isTrusted) return;
    if (e.key === "Escape") { e.preventDefault(); close(); return; }
    if (e.key === "Enter" && (e.target === area || e.target === radios.site || e.target === radios.all) && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey && !e.isComposing) { e.preventDefault(); saveNote(); }
  });

  root.append(box);
  document.documentElement.append(host);
  area.focus();
  // Kept in this isolated world only (the page cannot see it): a second press and the e2e harness
  // reach the box through it.
  globalThis.tabvaultNoteBox = { host, box, area, radios, save, openAll, status, close, scope: () => scope };
})();
