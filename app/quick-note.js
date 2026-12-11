// Quick note's frame holder (1.8). The worker injects this one file with
// chrome.scripting.executeScript into the top frame of the tab in front, only when the user
// presses the quick-note shortcut (which grants activeTab for that tab), right after putting
// globalThis.tabvaultNoteInit into this isolated world (which the page cannot see): the holder's
// random element name and a one-time word for the frame. All it does is place a frame at the top
// right, whose content is a page of the extension (app/quick-note-frame.html): the note box
// lives there, out of the page's reach. Nothing about notes passes through this script or the
// page. It reads nothing from the page: no text, no form, no selection, no cookie, no address;
// the only DOM it touches is its own element, appended to the document element. The frame sits in
// a closed shadow root so the page's styles do not apply to it; styles are set through the CSSOM
// (element.style), which a page's Content-Security-Policy does not block. It listens to no window
// message; the worker tells it to remove the frame (chrome.runtime.onMessage).
(() => {
  const init = globalThis.tabvaultNoteInit;
  globalThis.tabvaultNoteInit = null;
  if (!init || typeof init.tag !== "string" || !init.tag.startsWith("x-") || typeof init.nonce !== "string" || !init.nonce) return;
  const TAG = init.tag;
  // A second press of the shortcut replaces the frame; a holder left by an earlier copy of the
  // extension is removed by its element name.
  if (globalThis.tabvaultNoteBox) globalThis.tabvaultNoteBox.close();
  for (const old of document.querySelectorAll(TAG)) old.remove();

  const set = (node, styles) => { for (const [k, v] of Object.entries(styles)) node.style.setProperty(k, v, "important"); return node; };

  const host = document.createElement(TAG);
  // One size whatever the frame shows, so the holder's size says nothing about the notes.
  set(host, {
    all: "initial", position: "fixed", top: "16px", right: "16px", "z-index": "2147483647", display: "block",
    width: "380px", "max-width": "calc(100vw - 32px)", height: "440px", "max-height": "calc(100vh - 32px)",
    margin: "0", padding: "0", border: "0",
  });
  const root = host.attachShadow({ mode: "closed" });
  const frame = document.createElement("iframe");
  set(frame, {
    display: "block", width: "100%", height: "100%", margin: "0", padding: "0", border: "0", "border-radius": "12px",
    background: "transparent", "box-shadow": "0 18px 48px rgba(0, 0, 0, 0.45)",
  });
  frame.title = "TabVault quick note";
  // The word goes in the fragment, which is never sent anywhere; the worker checks it together
  // with the tab and the time.
  frame.src = chrome.runtime.getURL("app/quick-note-frame.html") + "#" + init.nonce;

  let closed = false;
  const onMessage = (msg, sender, sendResponse) => {
    if (!msg || msg.type !== "tabvaultNoteClose" || !sender || sender.id !== chrome.runtime.id || sender.tab) return;
    close();
    sendResponse({ ok: true });
  };
  function close() {
    if (closed) return;
    closed = true;
    try { chrome.runtime.onMessage.removeListener(onMessage); } catch { /* the extension was reloaded */ }
    host.remove();
    if (globalThis.tabvaultNoteBox && globalThis.tabvaultNoteBox.host === host) globalThis.tabvaultNoteBox = null;
  }
  chrome.runtime.onMessage.addListener(onMessage);

  // The keyboard goes into the frame as soon as it is there.
  frame.addEventListener("load", () => { if (!closed) frame.focus(); });
  root.append(frame);
  document.documentElement.append(host);
  frame.focus();
  // Kept in this isolated world only (the page cannot see it): a second press and the e2e harness
  // reach the holder through it.
  globalThis.tabvaultNoteBox = { host, frame, close };
})();
