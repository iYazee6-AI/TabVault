// Quick note's frame holder (1.8). The worker injects this one file with
// chrome.scripting.executeScript into the top frame of the tab in front, only when the user
// presses the quick-note shortcut (which grants activeTab for that tab), right after putting
// globalThis.tabvaultNoteInit into this isolated world (which the page cannot see): a one-time
// word for the frame. All it does is place a frame at the top right, whose content is a page of
// the extension (app/quick-note-frame.html): the note box lives there, out of the page's reach.
// Nothing about notes passes through this script or the page. It reads nothing from the page: no
// text, no form, no selection, no cookie, no address; the only DOM it touches is its own element,
// appended to the document element. The holder is a plain div with no id, class or attribute but
// its style (never a custom element: a page could define that name and break it), made with this
// isolated world's own createElement and attachShadow, which the page cannot replace. The frame
// sits in a closed shadow root; styles are set through the CSSOM (element.style), which a page's
// Content-Security-Policy does not block. It listens to no window message; the worker tells it
// when the box has drawn and when to go (chrome.runtime.onMessage).
//
// The holder never lingers. Until the worker says the box has drawn it lets every click through
// to the page and shows nothing; it removes itself when the worker says close, when its frame
// loads a second time (the frame leaves for a blank page when it is refused or closed, and a
// reloaded frame is refused), when the box has not drawn within DRAW_MS, and when the extension
// behind it is gone (updated or reloaded); when the box has not drawn in time it also tells the
// worker (noteBoxNotDrawn, 1.8.1), which opens TabVault at the site's notes. The file's value is true only when the frame was
// placed: the worker opens its own page with the box otherwise.
(() => {
  const DRAW_MS = 8000;
  const ALIVE_MS = 1500;
  const init = globalThis.tabvaultNoteInit;
  globalThis.tabvaultNoteInit = null;
  if (!init || typeof init.nonce !== "string" || !init.nonce) return false;
  // A second press of the shortcut replaces the frame.
  if (globalThis.tabvaultNoteBox) globalThis.tabvaultNoteBox.close();

  const set = (node, styles) => { for (const [k, v] of Object.entries(styles)) node.style.setProperty(k, v, "important"); return node; };

  const host = document.createElement("div");
  // One size whatever the frame shows, so the holder's size says nothing about the notes.
  set(host, {
    all: "initial", position: "fixed", top: "16px", right: "16px", "z-index": "2147483647", display: "block",
    width: "380px", "max-width": "calc(100vw - 32px)", height: "480px", "max-height": "calc(100vh - 32px)",
    margin: "0", padding: "0", border: "0", "pointer-events": "none",
  });
  const root = host.attachShadow({ mode: "closed" });
  const frame = document.createElement("iframe");
  set(frame, {
    display: "block", width: "100%", height: "100%", margin: "0", padding: "0", border: "0", "border-radius": "12px",
    background: "transparent", "box-shadow": "0 18px 48px rgba(0, 0, 0, 0.45)", opacity: "0",
  });
  frame.title = "TabVault quick note";
  // The word goes in the fragment, which is never sent anywhere; the worker checks it together
  // with the tab and the time.
  frame.src = chrome.runtime.getURL("app/quick-note-frame.html") + "#" + init.nonce;

  let closed = false;
  let shown = false;
  let loads = 0;
  let drawTimer = null;
  let aliveTimer = null;
  const onMessage = (msg, sender, sendResponse) => {
    if (!msg || !sender || sender.id !== chrome.runtime.id || sender.tab) return;
    if (msg.type === "tabvaultNoteClose") { close(); sendResponse({ ok: true }); }
    if (msg.type === "tabvaultNoteShown") { show(); sendResponse({ ok: !closed }); }
  };
  // The box has drawn: the holder shows and takes clicks.
  function show() {
    if (closed || shown) return;
    shown = true;
    clearTimeout(drawTimer);
    set(host, { "pointer-events": "auto" });
    set(frame, { opacity: "1" });
  }
  function close() {
    if (closed) return;
    closed = true;
    clearTimeout(drawTimer);
    clearInterval(aliveTimer);
    try { chrome.runtime.onMessage.removeListener(onMessage); } catch { /* the extension was reloaded */ }
    host.remove();
    if (globalThis.tabvaultNoteBox && globalThis.tabvaultNoteBox.host === host) globalThis.tabvaultNoteBox = null;
  }
  chrome.runtime.onMessage.addListener(onMessage);

  frame.addEventListener("load", () => {
    if (closed) return;
    loads++;
    // The first load is the box's page. Any later one means the frame left it: refused, closed,
    // reloaded, or the extension went away.
    if (loads > 1) close();
    else frame.focus(); // the keyboard goes into the frame as soon as it is there
  });
  // No box within the time: the holder goes, and tells the worker (with the one-time word, which
  // the worker checks against the tab's grant) so that the key press or the click still ends
  // somewhere: TabVault opens at this site's notes. Nothing of the page is sent.
  const word = init.nonce;
  drawTimer = setTimeout(() => {
    if (shown || closed) return;
    close();
    try { chrome.runtime.sendMessage({ type: "noteBoxNotDrawn", nonce: word }).catch(() => {}); } catch { /* the extension went away */ }
  }, DRAW_MS);
  aliveTimer = setInterval(() => {
    let alive;
    try { alive = Boolean(chrome.runtime && chrome.runtime.id); } catch { alive = false; }
    if (!alive) close();
  }, ALIVE_MS);

  root.append(frame);
  document.documentElement.append(host);
  frame.focus();
  // Kept in this isolated world only (the page cannot see it): a second press and the e2e harness
  // reach the holder through it.
  globalThis.tabvaultNoteBox = { host, frame, close, isShown: () => shown };
  return true;
})();
