const test = require("node:test");
const assert = require("node:assert/strict");
const N = require("../lib/notes.js");
const X = require("../lib/exporters.js");
const { withDefaults } = require("../lib/settings.js");
const { fakeArea } = require("./fake-storage.js");

const own = "chrome-extension://abc/";
const DAY = 24 * 3600000;
const at = (y, m, d, h = 12) => new Date(y, m - 1, d, h, 0, 0, 0).getTime();
const note = (over = {}) => ({ id: "n1", text: "hello", scope: "site", host: "github.com", createdAt: 1000, updatedAt: 1000, ...over });

// ---- the host rule ---------------------------------------------------------------------------
test("noteHost: the exact host name of a web page, lower case, one leading www. removed", () => {
  assert.equal(N.noteHost("https://github.com/iYazee6/openGym/pulls"), "github.com");
  assert.equal(N.noteHost("https://www.github.com/"), "github.com");
  assert.equal(N.noteHost("http://WWW.Example.COM:8080/a?b#c"), "example.com");
  assert.equal(N.noteHost("https://gist.github.com/x"), "gist.github.com", "a subdomain is its own site");
  assert.equal(N.noteHost("https://www.www.example.com/"), "www.example.com", "only one www. goes");
  assert.equal(N.noteHost("http://localhost:8765/test-pages/one.html"), "localhost");
  assert.equal(N.noteHost("http://127.0.0.1:8765/"), "127.0.0.1");
});

test("noteHost: no site for anything but http and https", () => {
  for (const u of ["chrome://settings/", "chrome-extension://abc/app/index.html", "file:///C:/a.html", "about:blank", "javascript:alert(1)", "data:text/html,x", "", null, undefined, "not a url", "https://"]) {
    assert.equal(N.noteHost(u), "", String(u));
  }
});

test("cleanHost: what the dashboard's site field accepts", () => {
  assert.equal(N.cleanHost("GitHub.com"), "github.com");
  assert.equal(N.cleanHost(" www.example.com "), "example.com");
  assert.equal(N.cleanHost("https://example.com/path"), "example.com");
  assert.equal(N.cleanHost("exa mple.com"), "");
  assert.equal(N.cleanHost("a/b"), "");
  assert.equal(N.cleanHost(""), "");
  assert.equal(N.cleanHost("x".repeat(300) + ".com"), "");
});

// ---- where the box goes -------------------------------------------------------------------------
test("quickNoteTarget: a loaded web page takes the box; everything else falls back", () => {
  const t = (url, over = {}) => ({ id: 5, windowId: 2, url, status: "complete", incognito: false, ...over });
  assert.deepEqual(N.quickNoteTarget(t("https://www.github.com/a"), own), { mode: "inject", host: "github.com" });
  assert.deepEqual(N.quickNoteTarget(t("https://github.com/a", { status: "loading" }), own), { mode: "panel", host: "github.com" });
  assert.deepEqual(N.quickNoteTarget(t("chrome://extensions/"), own), { mode: "panel", host: "" });
  assert.deepEqual(N.quickNoteTarget(t("file:///C:/a.pdf"), own), { mode: "panel", host: "" });
  assert.deepEqual(N.quickNoteTarget(t("https://chromewebstore.google.com/detail/x"), own), { mode: "panel", host: "chromewebstore.google.com" });
  assert.deepEqual(N.quickNoteTarget(t("https://chrome.google.com/webstore/detail/x"), own), { mode: "panel", host: "chrome.google.com" });
  assert.deepEqual(N.quickNoteTarget(t(own + "app/index.html"), own), { mode: "own", host: "" });
  assert.deepEqual(N.quickNoteTarget(t(own + "app/index.html?panel=1"), own), { mode: "own", host: "" });
  assert.deepEqual(N.quickNoteTarget(undefined, own), { mode: "page", host: "" });
  assert.deepEqual(N.quickNoteTarget({ url: "https://a.com/" }, own), { mode: "page", host: "a.com" }, "no tab id or window: the dashboard");
});

test("quickNoteTarget: nothing at all in an incognito tab", () => {
  assert.deepEqual(N.quickNoteTarget({ id: 1, windowId: 1, url: "https://a.com/", status: "complete", incognito: true }, own), { mode: "none", host: "" });
});

// ---- the frame's gate -------------------------------------------------------------------------------
const RID = "abc";
const frameSender = (over = {}) => ({ id: RID, url: own + "app/quick-note-frame.html#0123456789abcdef0123456789abcdef", frameId: 4, documentId: "DOC1", tab: { id: 7, incognito: false, url: "https://github.com/x" }, ...over });

test("the worker takes the box's messages only from the frame page in a sub-frame of a normal tab", () => {
  assert.equal(N.isNoteFrameSender(frameSender(), own, RID), true);
  assert.equal(N.isNoteFrameSender(frameSender({ frameId: 0 }), own, RID), false, "the frame page opened as a tab of its own");
  assert.equal(N.isNoteFrameSender(frameSender({ tab: undefined }), own, RID), false, "no tab: the side panel or a popup");
  assert.equal(N.isNoteFrameSender(frameSender({ tab: { id: 7, incognito: true } }), own, RID), false);
  assert.equal(N.isNoteFrameSender(frameSender({ documentId: undefined }), own, RID), false);
  assert.equal(N.isNoteFrameSender(frameSender({ id: "another-extension" }), own, RID), false);
  assert.equal(N.isNoteFrameSender(frameSender({ url: "https://github.com/x", frameId: 0 }), own, RID), false, "a content script in the page (the old path) is not the box");
  assert.equal(N.isNoteFrameSender(frameSender({ url: "https://evil.example/app/quick-note-frame.html" }), own, RID), false);
  assert.equal(N.isNoteFrameSender(frameSender({ url: own + "app/index.html" }), own, RID), false, "the dashboard in a frame is not the box");
  assert.equal(N.isNoteFrameSender(frameSender({ url: own + "app/quick-note-frame.html.evil" }), own, RID), false);
  assert.equal(N.isNoteFrameSender(null, own, RID), false);
  assert.deepEqual(N.NOTE_FRAME_TYPES, ["noteBoxOpen", "noteBoxDrawn", "noteAdd", "noteOpenAll", "noteOpenTabVault", "noteBoxClose"], "no delete, no edit, no import from the box");
});

test("a TabVault page is the dashboard tab or the side panel, never the frame page and never a sub-frame", () => {
  assert.equal(N.isOwnPageSender({ id: RID, url: own + "app/index.html", frameId: 0, tab: { id: 3 } }, own, RID), true);
  assert.equal(N.isOwnPageSender({ id: RID, url: own + "app/index.html?panel=1" }, own, RID), true, "the side panel has no tab");
  assert.equal(N.isOwnPageSender(frameSender(), own, RID), false, "the box may not ask what a page may");
  assert.equal(N.isOwnPageSender(frameSender({ frameId: 0 }), own, RID), false);
  assert.equal(N.isOwnPageSender({ id: RID, url: own + "app/index.html", frameId: 3, tab: { id: 3 } }, own, RID), false, "the dashboard framed inside a tab");
  assert.equal(N.isOwnPageSender({ id: RID, url: "https://github.com/", frameId: 0, tab: { id: 3 } }, own, RID), false);
  assert.equal(N.isOwnPageSender({ id: "x", url: own + "app/index.html" }, own, RID), false);
});

test("the grant: the command's frame may open within the window, with the word; then only that document", () => {
  const word = "0123456789abcdef0123456789abcdef";
  const g = N.newNoteGrant(word, 1000);
  assert.equal(N.noteGrantAllows(g, { nonce: word, documentId: "DOC1", now: 2000 }, "open"), true);
  assert.equal(N.noteGrantAllows(g, { nonce: word, documentId: "DOC1", now: 1000 + N.NOTE_GRANT_OPEN_MS + 1 }, "open"), false, "too late");
  assert.equal(N.noteGrantAllows(g, { nonce: "f".repeat(32), documentId: "DOC1", now: 2000 }, "open"), false, "a guessed word");
  assert.equal(N.noteGrantAllows(g, { nonce: "", documentId: "DOC1", now: 2000 }, "open"), false, "a page-made copy brings no word");
  assert.equal(N.noteGrantAllows(g, { documentId: "DOC1", now: 2000 }, "open"), false);
  assert.equal(N.noteGrantAllows(g, { nonce: word, documentId: "DOC1", now: 2000 }, "use"), false, "nothing is saved before the frame was opened by its word");
  assert.equal(N.noteGrantAllows(g, { nonce: word, now: 2000 }, "open"), false, "no document id");
  assert.equal(N.noteGrantAllows(undefined, { nonce: word, documentId: "DOC1", now: 2000 }, "open"), false, "no command was pressed on this tab");
  assert.equal(N.noteGrantAllows(N.newNoteGrant("short", 1000), { nonce: "short", documentId: "DOC1", now: 2000 }, "open"), false);

  const claimed = { ...g, documentId: "DOC1" };
  assert.equal(N.noteGrantAllows(claimed, { documentId: "DOC1", now: 600000 }, "use"), true, "a note may take minutes to write");
  assert.equal(N.noteGrantAllows(claimed, { nonce: word, documentId: "DOC1", now: 600000 }, "open"), true, "the same frame asking again");
  assert.equal(N.noteGrantAllows(claimed, { nonce: word, documentId: "DOC2", now: 2000 }, "open"), false, "a copy that learned the word after the frame used it");
  assert.equal(N.noteGrantAllows(claimed, { nonce: word, documentId: "DOC2", now: 2000 }, "use"), false);
  assert.equal(N.noteGrantAllows(claimed, { documentId: "DOC1", now: 1000 + N.NOTE_GRANT_KEEP_MS + 1 }, "use"), false);
});

// ---- the store ------------------------------------------------------------------------------------
test("addNote: a site note keeps the host, the trimmed text, the dates and the title hint", () => {
  const r = N.addNote([], { text: "  Ask Faisal  ", scope: "site", host: "github.com", title: "Pull requests" }, 5000);
  assert.equal(r.error, undefined);
  assert.equal(r.list.length, 1);
  const n = r.note;
  assert.equal(n.text, "Ask Faisal");
  assert.equal(n.scope, "site");
  assert.equal(n.host, "github.com");
  assert.equal(n.createdAt, 5000);
  assert.equal(n.updatedAt, 5000);
  assert.equal(n.title, "Pull requests");
  assert.match(n.id, /^n[0-9a-f]{16}$/);
  assert.deepEqual(Object.keys(n).sort(), ["createdAt", "host", "id", "scope", "text", "title", "updatedAt"], "nothing else is stored");
});

test("addNote: an all-sites note has no host and no title; unknown scope means this site", () => {
  const r = N.addNote([], { text: "Renew the domain", scope: "all", host: "github.com", title: "x" }, 1);
  assert.equal(r.note.scope, "all");
  assert.equal(r.note.host, "");
  assert.equal("title" in r.note, false);
  assert.equal(N.addNote([], { text: "x", scope: "weird", host: "a.com" }, 1).note.scope, "site");
});

test("addNote refuses an empty note, a long one, a site note without a site, and one past the cap", () => {
  assert.match(N.addNote([], { text: "   ", scope: "all" }, 1).error, /Write something/);
  assert.match(N.addNote([], { text: "x".repeat(N.NOTE_MAX_CHARS + 1), scope: "all" }, 1).error, /2,000 characters/);
  assert.equal(N.addNote([], { text: "x".repeat(N.NOTE_MAX_CHARS), scope: "all" }, 1).error, undefined);
  assert.match(N.addNote([], { text: "x", scope: "site", host: "" }, 1).error, /no site/i);
  assert.match(N.addNote([], { text: "x", scope: "site", host: "bad host" }, 1).error, /no site/i);
  const full = Array.from({ length: N.NOTES_MAX }, (_, i) => note({ id: "n" + i }));
  const r = N.addNote(full, { text: "one more", scope: "all" }, 1);
  assert.match(r.error, /500 notes/);
  assert.equal(r.list, undefined, "nothing is returned to write");
});

test("the title hint is one line of at most 120 characters", () => {
  const r = N.addNote([], { text: "x", scope: "site", host: "a.com", title: "A" + String.fromCharCode(10) + "B " + "z".repeat(300) }, 1);
  assert.equal(r.note.title.length, N.TITLE_MAX);
  assert.equal(r.note.title.includes(String.fromCharCode(10)), false);
});

// ---- whole characters, never half an emoji -------------------------------------------------------
const EMOJI = String.fromCodePoint(0x1f600); // two UTF-16 units, one character
const whole = (s) => Array.from(s).every((ch) => !(ch.length === 1 && ch.charCodeAt(0) >= 0xd800 && ch.charCodeAt(0) <= 0xdfff));

test("a title of 119 characters followed by an emoji keeps the emoji whole", () => {
  const title = "t".repeat(119) + EMOJI + "tail";
  const r = N.addNote([], { text: "x", scope: "site", host: "a.com", title }, 1);
  assert.equal(r.note.title, "t".repeat(119) + EMOJI);
  assert.equal(Array.from(r.note.title).length, N.TITLE_MAX);
  assert.ok(whole(r.note.title));
  assert.equal(N.cutText(title, N.TITLE_MAX), "t".repeat(119) + EMOJI, "the request's title cut (background.js) is the same cut");
  assert.equal(N.cleanNote({ ...r.note, title }).title, r.note.title);
});

test("a 2,000-character note ending in an emoji is saved whole, read back the same, and not added twice", async () => {
  const text = "x".repeat(N.NOTE_MAX_CHARS - 1) + EMOJI;
  assert.equal(text.length, N.NOTE_MAX_CHARS + 1, "2,001 UTF-16 units");
  assert.equal(N.charCount(text), N.NOTE_MAX_CHARS);
  const area = fakeArea();
  const first = N.addNote(await N.readNotes(area), { text, scope: "all" }, 10);
  assert.equal(first.error, undefined, "2,000 characters are within the limit");
  const back = await N.writeNotes(area, first.list);
  assert.equal(back[0].text, text);
  assert.ok(whole(back[0].text));
  assert.match(N.addNote([], { text: text + "y", scope: "all" }, 1).error, /this one has 2,001/);
  // Import: the same note again, and an over-long one that must be cut at a whole character.
  const again = N.mergeNotes(await N.readNotes(area), [{ ...back[0], id: "other-id" }]);
  assert.equal(again.added, 0, "the same note under another id is not added twice");
  const long = { id: "long1", text: "y".repeat(N.NOTE_MAX_CHARS - 1) + EMOJI + "zzz", scope: "all", host: "", createdAt: 5, updatedAt: 5 };
  const one = N.mergeNotes(await N.readNotes(area), [long]);
  assert.equal(one.added, 1);
  const kept = one.list[one.list.length - 1];
  assert.equal(kept.text, "y".repeat(N.NOTE_MAX_CHARS - 1) + EMOJI);
  assert.ok(whole(kept.text));
  const stored = await N.writeNotes(area, one.list);
  assert.equal(stored.length, 2);
  assert.equal(N.mergeNotes(stored, [long, { ...long, id: "long2" }]).added, 0, "a second import of the cut note adds nothing");
});

test("half an emoji in what comes in is repaired, so the stored text is always valid", () => {
  const broken = "ab" + EMOJI.charAt(0);
  const r = N.addNote([], { text: broken + "cd", scope: "all" }, 1);
  assert.ok(whole(r.note.text));
  assert.equal(r.note.text.length, 5);
  assert.ok(whole(N.cleanNote({ id: "a", text: broken, scope: "all", createdAt: 1, updatedAt: 1 }).text));
  assert.ok(whole(N.editNote([note()], "n1", broken, 2).list[0].text));
  assert.equal(N.cutText(null, 5), "");
});

test("editNote changes the text and updatedAt only; refuses an unknown id and a bad text", () => {
  const list = [note({ id: "a" }), note({ id: "b", text: "two" })];
  const r = N.editNote(list, "b", " new text ", 9000);
  assert.equal(r.list[1].text, "new text");
  assert.equal(r.list[1].updatedAt, 9000);
  assert.equal(r.list[1].createdAt, 1000);
  assert.deepEqual(r.list[0], list[0]);
  assert.match(N.editNote(list, "zz", "x", 1).error, /gone/);
  assert.match(N.editNote(list, "a", "", 1).error, /Write something/);
});

test("removeNotes gives back what it took, restoreNotes puts it back once", () => {
  const list = [note({ id: "a" }), note({ id: "b" }), note({ id: "c" })];
  const r = N.removeNotes(list, ["b", "zz"]);
  assert.deepEqual(r.list.map((n) => n.id), ["a", "c"]);
  assert.deepEqual(r.removed.map((n) => n.id), ["b"]);
  const back = N.restoreNotes(r.list, r.removed);
  assert.deepEqual(back.list.map((n) => n.id).sort(), ["a", "b", "c"]);
  assert.equal(back.restored, 1);
  const again = N.restoreNotes(back.list, r.removed);
  assert.equal(again.restored, 0, "an undo pressed twice adds nothing");
  assert.equal(again.list.length, 3);
});

test("cleanNotes drops what is not a note and never trusts a stored field", () => {
  const cleaned = N.cleanNotes([
    note({ id: "ok" }),
    null, "x", 5,
    note({ id: "" }),
    note({ id: "t", text: "" }),
    note({ id: "h", host: "bad host" }),
    note({ id: "h2", host: "WWW.Example.com" }),
    note({ id: "all", scope: "all", host: "left.com", title: "t" }),
    note({ id: "long", text: "y".repeat(5000) }),
    note({ id: "d", createdAt: "soon", updatedAt: null }),
    note({ id: "x", extra: "<script>", title: 7 }),
    note({ id: "ok" }),
  ]);
  assert.deepEqual(cleaned.map((n) => n.id), ["ok", "h2", "all", "long", "d", "x"]);
  assert.equal(cleaned.find((n) => n.id === "h2").host, "example.com");
  assert.equal(cleaned.find((n) => n.id === "all").host, "");
  assert.equal("title" in cleaned.find((n) => n.id === "all"), false);
  assert.equal(cleaned.find((n) => n.id === "long").text.length, N.NOTE_MAX_CHARS);
  assert.equal(cleaned.find((n) => n.id === "d").createdAt, 0);
  assert.equal("extra" in cleaned.find((n) => n.id === "x"), false);
  assert.equal("title" in cleaned.find((n) => n.id === "x"), false);
  assert.deepEqual(N.cleanNotes("nope"), []);
});

test("writeNotes reads the list back; a write that did not land throws", async () => {
  const area = fakeArea();
  const back = await N.writeNotes(area, [note({ id: "a" }), note({ id: "b" })]);
  assert.deepEqual(back.map((n) => n.id), ["a", "b"]);
  assert.deepEqual((await N.readNotes(area)).map((n) => n.id), ["a", "b"]);
  const broken = fakeArea();
  broken.set = async () => {}; // accepts and stores nothing
  await assert.rejects(() => N.writeNotes(broken, [note()]), /could not be read back/);
  const failing = fakeArea({}, { failSetOnce: true });
  await assert.rejects(() => N.writeNotes(failing, [note()]), /QUOTA/);
  assert.deepEqual(await N.readNotes(fakeArea({ notes: "junk" })), []);
});

test("a write queue runs note writes one after another, and a failed one does not stop the next", async () => {
  // The worker's notesWrite is this shape; two adds at once must both land.
  const area = fakeArea();
  let queue = Promise.resolve();
  const write = (fn) => { const run = queue.then(fn); queue = run.catch(() => {}); return run; };
  const add = (text) => write(async () => {
    const r = N.addNote(await N.readNotes(area), { text, scope: "all" }, Date.now());
    if (r.error) throw new Error(r.error);
    await N.writeNotes(area, r.list);
    return r.note;
  });
  const results = await Promise.allSettled([add("one"), add(""), add("two"), add("three")]);
  assert.deepEqual(results.map((r) => r.status), ["fulfilled", "rejected", "fulfilled", "fulfilled"]);
  assert.deepEqual((await N.readNotes(area)).map((n) => n.text), ["one", "two", "three"]);
});

// ---- reading for a site ---------------------------------------------------------------------------
test("notesFor: this site's notes and the all-sites notes apart, newest first", () => {
  const list = [
    note({ id: "a", createdAt: 1 }),
    note({ id: "b", createdAt: 3 }),
    note({ id: "c", host: "other.com", createdAt: 2 }),
    note({ id: "d", scope: "all", host: "", createdAt: 5 }),
    note({ id: "e", scope: "all", host: "", createdAt: 9 }),
  ];
  const r = N.notesFor(list, "github.com");
  assert.deepEqual(r.site.map((n) => n.id), ["b", "a"]);
  assert.deepEqual(r.all.map((n) => n.id), ["e", "d"]);
  assert.deepEqual(N.notesFor(list, "").site, []);
  assert.equal(N.notesFor(list, "").all.length, 2);
  assert.equal(N.headingFor(2, "site"), "2 notes for this site");
  assert.equal(N.headingFor(1, "all"), "1 note for all sites");
});

// ---- the badge --------------------------------------------------------------------------------------
test("noteBadge: the count of this site's notes only, never the all-sites ones", () => {
  const list = [note({ id: "a" }), note({ id: "b" }), note({ id: "c", scope: "all", host: "" }), note({ id: "d", host: "other.com" })];
  const tab = { url: "https://www.github.com/x", incognito: false };
  assert.deepEqual(N.noteBadge({ tab, notes: list, show: true, focusOn: false }), { text: "2", title: "2 notes for this site (github.com): click to open them", host: "github.com" });
  assert.deepEqual(N.noteBadge({ tab: { url: "https://other.com/" }, notes: list, show: true, focusOn: false }), { text: "1", title: "1 note for this site (other.com): click to open it", host: "other.com" });
});

test("noteBadge: nothing when the site has no notes, the setting is off, focus is on, or the tab is private or not a web page", () => {
  const list = [note({ id: "a" }), note({ id: "c", scope: "all", host: "" })];
  const tab = { url: "https://github.com/x" };
  assert.equal(N.noteBadge({ tab: { url: "https://nothing.com/" }, notes: list, show: true, focusOn: false }), null, "only an all-sites note");
  assert.equal(N.noteBadge({ tab, notes: list, show: false, focusOn: false }), null, "setting off");
  assert.equal(N.noteBadge({ tab, notes: list, show: true, focusOn: true }), null, "the focus dot wins");
  assert.equal(N.noteBadge({ tab: { ...tab, incognito: true }, notes: list, show: true, focusOn: false }), null);
  assert.equal(N.noteBadge({ tab: { url: "chrome://settings" }, notes: list, show: true, focusOn: false }), null);
  assert.equal(N.noteBadge({ tab: { url: own + "app/index.html" }, notes: list, show: true, focusOn: false }), null);
  assert.equal(N.noteBadge({ tab: null, notes: list, show: true, focusOn: false }), null);
  assert.equal(N.noteBadge({ tab, notes: [], show: true, focusOn: false }), null);
});

test("noteBadge: past 999 reads 999+; a loading tab counts by its pending address", () => {
  const many = Array.from({ length: 1000 }, (_, i) => note({ id: "n" + i }));
  assert.equal(N.noteBadge({ tab: { url: "https://github.com/" }, notes: many, show: true, focusOn: false }).text, "999+");
  assert.equal(N.noteBadge({ tab: { url: "", pendingUrl: "https://github.com/" }, notes: [note()], show: true, focusOn: false }).text, "1");
});

test("the notes badge setting is on by default and only false turns it off", () => {
  assert.equal(withDefaults({}).notesBadge, true);
  assert.equal(withDefaults({ notesBadge: false }).notesBadge, false);
  assert.equal(withDefaults({ notesBadge: "no" }).notesBadge, true);
  assert.equal(withDefaults({ badge: "off" }).notesBadge, true, "the tab-count badge setting does not touch it");
  assert.notEqual(N.NOTE_BADGE_COLOR.toLowerCase(), require("../lib/badge.js").BADGE_COLOR.toLowerCase(), "the notes badge has its own colour");
});

// ---- the dashboard section ---------------------------------------------------------------------------
test("groupNotes: All sites first, then the sites by name, each newest first; the summary counts sites", () => {
  const list = [
    note({ id: "a", host: "study.yazeed.si", createdAt: 1 }),
    note({ id: "b", host: "github.com", createdAt: 2 }),
    note({ id: "c", host: "github.com", createdAt: 7 }),
    note({ id: "d", scope: "all", host: "", createdAt: 4 }),
  ];
  const groups = N.groupNotes(list);
  assert.deepEqual(groups.map((g) => [g.key, g.label, g.notes.map((n) => n.id)]), [
    ["all", "All sites", ["d"]],
    ["github.com", "github.com", ["c", "b"]],
    ["study.yazeed.si", "study.yazeed.si", ["a"]],
  ]);
  assert.equal(N.notesSummary(list), "4 notes · 2 sites");
  assert.equal(N.notesSummary([note()]), "1 note · 1 site");
  assert.equal(N.notesSummary([note({ scope: "all", host: "" })]), "1 note · 0 sites");
  assert.equal(N.notesSummary([]), "0 notes · 0 sites");
  assert.deepEqual(N.groupNotes(list, "all").map((g) => g.key), ["all"]);
  assert.deepEqual(N.groupNotes(list, "site").map((g) => g.key), ["github.com", "study.yazeed.si"]);
});

test("filterNotes: the search matches the note's text and its site, every word, any case", () => {
  const list = [
    note({ id: "a", text: "Ask Faisal about the release branch" }),
    note({ id: "b", text: "Use the work account", host: "study.yazeed.si" }),
    note({ id: "c", text: "Renew the domain", scope: "all", host: "" }),
  ];
  assert.deepEqual(N.filterNotes(list, "faisal").map((n) => n.id), ["a"]);
  assert.deepEqual(N.filterNotes(list, "GITHUB").map((n) => n.id), ["a"], "by site");
  assert.deepEqual(N.filterNotes(list, "the yazeed").map((n) => n.id), ["b"], "every word, text or site");
  assert.deepEqual(N.filterNotes(list, "all sites").map((n) => n.id), ["c"], "an all-sites note answers to its heading");
  assert.deepEqual(N.filterNotes(list, "zebra"), []);
  assert.equal(N.filterNotes(list, "  ").length, 3);
});

test("noteDateText: today, yesterday, days ago within a week, then the day and month", () => {
  const now = at(2026, 12, 11, 15);
  assert.equal(N.noteDateText(at(2026, 12, 11, 9), now), "Today");
  assert.equal(N.noteDateText(at(2026, 12, 10, 23), now), "Yesterday");
  assert.equal(N.noteDateText(at(2026, 12, 8, 9), now), "3 days ago");
  assert.equal(N.noteDateText(at(2026, 12, 4, 9), now), "4 Dec");
  assert.equal(N.noteDateText(at(2025, 12, 4, 9), now), "4 Dec 2025");
  assert.equal(N.noteDateText(now + DAY, now), "12 Dec", "a clock that went back never says days ago");
});

// ---- export and import ----------------------------------------------------------------------------------
const session = () => ({ schema: 1, capturedAt: 5, windows: [{ id: 1, tabs: [{ id: 2, url: "https://a.com/", title: "A" }], groups: [] }] });

test("the JSON export carries the notes; without notes the file is as before", () => {
  const notes = [note({ id: "a" }), note({ id: "b", scope: "all", host: "" })];
  const withNotes = JSON.parse(X.toJsonFile(session(), { now: 7, version: "1.8.0", notes }).text);
  assert.deepEqual(withNotes.notes, notes);
  assert.equal(withNotes.schema, 1);
  const without = JSON.parse(X.toJsonFile(session(), { now: 7, version: "1.8.0" }).text);
  assert.equal("notes" in without, false);
  assert.equal("notes" in JSON.parse(X.toJsonFile(session(), { now: 7, version: "1.8.0", notes: [] }).text), false);
});

test("import: an old export without notes parses cleanly; one with notes hands them over", () => {
  const old = X.parseImport(JSON.stringify(session()));
  assert.equal("notes" in old, false);
  assert.equal(old.windows.length, 1);
  const notes = [note({ id: "a" })];
  const fresh = X.parseImport(X.toJsonFile(session(), { now: 7, version: "1.8.0", notes }).text);
  assert.deepEqual(fresh.notes, notes);
  const junk = X.parseImport(JSON.stringify({ ...session(), notes: "many" }));
  assert.equal("notes" in junk, false, "a notes key that is not a list is dropped");
});

test("import: a backup that holds only notes (no window) is still a backup", () => {
  const notes = [note({ id: "a" })];
  const text = X.toJsonFile({ schema: 1, capturedAt: 5, windows: [] }, { now: 7, version: "1.8.0", notes }).text;
  const parsed = X.parseImport(text);
  assert.equal(parsed.windows.length, 0);
  assert.deepEqual(parsed.notes, notes);
  assert.throws(() => X.parseImport(JSON.stringify({ schema: 1, windows: [] })), /no web pages/);
  assert.throws(() => X.parseImport(JSON.stringify({ schema: 1, windows: [], notes: [] })), /no web pages/);
});

test("mergeNotes adds what is not there, by id or by the same note, cleaned, up to the cap", () => {
  const current = [note({ id: "a", text: "keep", createdAt: 10 })];
  const incoming = [
    note({ id: "a", text: "same id, other text" }),
    note({ id: "z", text: "keep", createdAt: 10 }),
    note({ id: "b", text: "new one", host: "WWW.New.com" }),
    note({ id: "c", text: "for all", scope: "all", host: "x.com" }),
    { id: "bad" },
    note({ id: "b", text: "twice in the file" }),
  ];
  const r = N.mergeNotes(current, incoming);
  assert.equal(r.added, 2);
  assert.equal(r.skipped, 4);
  assert.deepEqual(r.list.map((n) => n.id), ["a", "b", "c"]);
  assert.equal(r.list[0].text, "keep", "an existing note is never overwritten");
  assert.equal(r.list[1].host, "new.com");
  assert.equal(r.list[2].host, "");
  assert.deepEqual(N.mergeNotes(current, undefined), { list: current, added: 0, skipped: 0, full: false });
  const nearFull = Array.from({ length: N.NOTES_MAX - 1 }, (_, i) => note({ id: "k" + i, text: "t" + i }));
  const capped = N.mergeNotes(nearFull, [note({ id: "p", text: "p" }), note({ id: "q", text: "q" })]);
  assert.equal(capped.added, 1);
  assert.equal(capped.full, true);
  assert.equal(capped.list.length, N.NOTES_MAX);
});

test("export then import into an empty store gives the same notes back", async () => {
  const from = fakeArea();
  let list = [];
  for (const [i, input] of [{ text: "one", scope: "site", host: "a.com", title: "A page" }, { text: "two", scope: "all" }].entries()) {
    const r = N.addNote(list, input, 100 + i);
    list = await N.writeNotes(from, r.list);
  }
  const file = X.toJsonFile(session(), { now: 7, version: "1.8.0", notes: await N.readNotes(from) }).text;
  const to = fakeArea();
  const merged = N.mergeNotes(await N.readNotes(to), X.parseImport(file).notes);
  await N.writeNotes(to, merged.list);
  assert.deepEqual(await N.readNotes(to), await N.readNotes(from));
  assert.equal(N.mergeNotes(await N.readNotes(to), X.parseImport(file).notes).added, 0, "a second import adds nothing");
});

// ---- the toolbar click (1.8.1) ------------------------------------------------------------------------
test("noteActionTitle: how many notes and what the click does, singular and plural", () => {
  assert.equal(N.noteActionTitle(1, "github.com"), "1 note for this site (github.com): click to open it");
  assert.equal(N.noteActionTitle(2, "github.com"), "2 notes for this site (github.com): click to open them");
  assert.equal(N.noteActionTitle(1000, "a.com"), "1000 notes for this site (a.com): click to open them");
});

// The 1.8.1 rules below are written for the full page and the side panel; since 1.9 a fresh
// install opens the popup, so the page mode is named here unless a test sets another.
const ctxOf = (over = {}) => ({ settings: withDefaults({ actionOpens: "page", ...(over.settings || {}) }), notes: over.notes || [note({ id: "a" }), note({ id: "b" })], focusOn: Boolean(over.focusOn) });
const webTab = (url, over = {}) => ({ id: 5, windowId: 2, url, status: "complete", incognito: false, ...over });
test("actionClickPlan: a tab with the notes badge opens the box; without it the click does what it did before", () => {
  const plan = (tab, over) => N.actionClickPlan({ tab, ctx: ctxOf(over), ownPrefix: own });
  assert.deepEqual(plan(webTab("https://github.com/x")), { do: "box", where: "page", host: "github.com" });
  assert.deepEqual(plan(webTab("https://www.github.com/x"), { settings: { actionOpens: "panel" } }), { do: "box", where: "panel", host: "github.com" }, "panel mode: the box too");
  assert.deepEqual(plan(webTab("https://other.com/")), { do: "open", where: "page", host: "" }, "no notes for this site");
  assert.deepEqual(plan(webTab("https://other.com/"), { settings: { actionOpens: "panel" } }), { do: "open", where: "panel", host: "" });
  assert.deepEqual(plan(webTab("https://other.com/"), { notes: [note({ scope: "all", host: "" })] }), { do: "open", where: "page", host: "" }, "an all-sites note gives no badge");
  assert.deepEqual(plan(webTab("chrome://settings/")), { do: "open", where: "page", host: "" });
  assert.deepEqual(plan(webTab(own + "app/index.html")), { do: "open", where: "page", host: "" }, "a TabVault page");
});

test("actionClickPlan: the notes badge off, Focus mode on, or a private tab: exactly as before", () => {
  const plan = (tab, over) => N.actionClickPlan({ tab, ctx: ctxOf(over), ownPrefix: own });
  const t = webTab("https://github.com/x");
  assert.deepEqual(plan(t, { settings: { notesBadge: false } }), { do: "open", where: "page", host: "" });
  assert.deepEqual(plan(t, { settings: { notesBadge: false, actionOpens: "panel" } }), { do: "open", where: "panel", host: "" });
  assert.deepEqual(plan(t, { focusOn: true }), { do: "open", where: "page", host: "" }, "the focus dot is on the badge, so the click is the usual one");
  assert.deepEqual(plan({ ...t, incognito: true }), { do: "open", where: "page", host: "" });
});

test("actionClickPlan: a site with notes whose page cannot take the box opens the Notes section for that site", () => {
  const plan = (tab, over) => N.actionClickPlan({ tab, ctx: ctxOf(over), ownPrefix: own });
  assert.deepEqual(plan(webTab("https://github.com/x", { status: "loading" })), { do: "notes", where: "page", host: "github.com" });
  assert.deepEqual(plan(webTab("", { status: "loading", pendingUrl: "https://github.com/x" }), { settings: { actionOpens: "panel" } }), { do: "notes", where: "panel", host: "github.com" });
  const store = [note({ id: "s", host: "chromewebstore.google.com" })];
  assert.deepEqual(plan(webTab("https://chromewebstore.google.com/detail/x"), { notes: store }), { do: "notes", where: "page", host: "chromewebstore.google.com" }, "the Web Store");
  assert.deepEqual(plan({ url: "https://github.com/x", status: "complete" }), { do: "notes", where: "page", host: "github.com" }, "no tab id: no box");
});

test("actionClickPlan: a cold worker (nothing read yet) waits, whatever the tab", () => {
  assert.deepEqual(N.actionClickPlan({ tab: webTab("https://github.com/x"), ctx: null, ownPrefix: own }), { do: "wait", where: "", host: "" });
  assert.deepEqual(N.actionClickPlan({ tab: webTab("https://github.com/x"), ctx: {}, ownPrefix: own }), { do: "wait", where: "", host: "" });
  assert.deepEqual(N.actionClickPlan(), { do: "wait", where: "", host: "" });
  assert.deepEqual(N.actionClickPlan({ tab: null, ctx: ctxOf(), ownPrefix: own }), { do: "open", where: "page", host: "" }, "no tab: the usual click");
});

test("groupNotes with a site (the click's fallback): only that site's notes, newest first, whatever the filter", () => {
  const list = [note({ id: "a", createdAt: 1 }), note({ id: "b", createdAt: 5 }), note({ id: "c", host: "other.com" }), note({ id: "d", scope: "all", host: "" })];
  assert.deepEqual(N.groupNotes(list, "", "github.com").map((g) => [g.key, g.notes.map((n) => n.id)]), [["github.com", ["b", "a"]]]);
  assert.deepEqual(N.groupNotes(list, "all", "www.github.com").map((g) => g.key), ["github.com"], "the host is cleaned; the filter does not apply");
  assert.deepEqual(N.groupNotes(list, "", "nothing.com"), []);
  assert.deepEqual(N.groupNotes(list, "", "not a host").map((g) => g.key), ["all", "github.com", "other.com"], "a bad site is no filter");
});

// ---- 1.8.1 review: the holder's "no box", the menu item in incognito ---------------------------------
test("isNoteHolderSender: only this extension's content script in frame 0 of a normal web tab", () => {
  const holder = (over = {}) => ({ id: RID, url: "https://github.com/x", frameId: 0, documentId: "D0", tab: { id: 7, incognito: false }, ...over });
  assert.equal(N.isNoteHolderSender(holder(), own, RID), true);
  assert.equal(N.isNoteHolderSender(holder({ frameId: 3 }), own, RID), false, "a sub-frame");
  assert.equal(N.isNoteHolderSender(holder({ id: "another" }), own, RID), false);
  assert.equal(N.isNoteHolderSender(holder({ tab: { id: 7, incognito: true } }), own, RID), false);
  assert.equal(N.isNoteHolderSender(holder({ tab: undefined }), own, RID), false);
  assert.equal(N.isNoteHolderSender(holder({ documentId: "" }), own, RID), false);
  assert.equal(N.isNoteHolderSender(holder({ url: own + "app/index.html" }), own, RID), false, "a TabVault page is not the holder");
  assert.equal(N.isNoteHolderSender(frameSender(), own, RID), false, "the frame is not the holder");
});

test("noteHolderAllows: the word of the tab's young grant, claimed by a frame or not", () => {
  const word = "0123456789abcdef0123456789abcdef";
  const g = { nonce: word, at: 1000, documentId: null };
  assert.equal(N.noteHolderAllows(g, { nonce: word, now: 9000 }), true);
  assert.equal(N.noteHolderAllows({ ...g, documentId: "DOC" }, { nonce: word, now: 9000 }), true, "the frame asked but never drew");
  assert.equal(N.noteHolderAllows(g, { nonce: "f".repeat(32), now: 9000 }), false, "another word");
  assert.equal(N.noteHolderAllows(g, { nonce: word, now: 1000 + N.NOTE_HOLDER_FAIL_MS + 1 }), false, "too old");
  assert.equal(N.noteHolderAllows(g, { nonce: word, now: 999 }), false);
  assert.equal(N.noteHolderAllows(undefined, { nonce: word, now: 9000 }), false, "no grant (already used)");
  assert.equal(N.noteHolderAllows({ ...g, nonce: "short" }, { nonce: "short", now: 9000 }), false);
});

test("menuNoteAction: the menu's Quick note opens the TabVault page in an incognito tab, else the shortcut's path", () => {
  assert.equal(N.menuNoteAction({ id: 1, windowId: 1, url: "https://a.com/", status: "complete", incognito: true }, own), "page");
  assert.equal(N.menuNoteAction({ id: 1, windowId: 1, url: "https://a.com/", status: "complete", incognito: false }, own), "note");
  assert.equal(N.menuNoteAction({ id: 1, windowId: 1, url: "chrome://settings/", status: "complete" }, own), "note", "the panel fallback");
  assert.equal(N.menuNoteAction(undefined, own), "note", "no tab: the dashboard fallback");
  assert.deepEqual(N.quickNoteTarget({ id: 1, windowId: 1, url: "https://a.com/", status: "complete", incognito: true }, own), { mode: "none", host: "" }, "the incognito rule itself is unchanged");
});

// ---- the popup (1.9) ---------------------------------------------------------------------------------
test("actionClickPlan (1.9): popup mode; a click that reaches the worker before the popup is set asks for the popup", () => {
  const plan = (tab, over) => N.actionClickPlan({ tab, ctx: ctxOf(over), ownPrefix: own });
  assert.deepEqual(plan(webTab("https://other.com/"), { settings: { actionOpens: "popup" } }), { do: "open", where: "popup", host: "" });
  assert.deepEqual(plan(webTab("https://github.com/x"), { settings: { actionOpens: "popup" } }), { do: "box", where: "popup", host: "github.com" }, "a noted site still gets its notes");
  assert.deepEqual(plan(webTab("https://github.com/x", { status: "loading" }), { settings: { actionOpens: "popup" } }), { do: "notes", where: "popup", host: "github.com" });
  assert.deepEqual(N.actionClickPlan({ tab: webTab("https://other.com/"), ctx: { settings: withDefaults({ actionVersion: 1 }), notes: [], focusOn: false }, ownPrefix: own }), { do: "open", where: "popup", host: "" }, "a fresh install");
});

test("popupSiteNotes (1.9): the front tab's site notes, newest first, for the top of the popup", () => {
  const list = [note({ id: "a", createdAt: 1 }), note({ id: "b", createdAt: 5 }), note({ id: "c", host: "other.com" }), note({ id: "d", scope: "all", host: "" })];
  const got = N.popupSiteNotes({ tab: webTab("https://www.github.com/pulls"), notes: list, show: true });
  assert.equal(got.host, "github.com");
  assert.deepEqual(got.notes.map((n) => n.id), ["b", "a"], "only this site's notes, never the all-sites ones");
  assert.equal(N.popupSiteNotes({ tab: webTab("https://other.org/"), notes: list, show: true }), null, "a site without notes");
  assert.equal(N.popupSiteNotes({ tab: webTab("https://github.com/"), notes: list, show: false }), null, "the notes count turned off in Settings turns this off too, as with the click");
  assert.equal(N.popupSiteNotes({ tab: webTab("https://github.com/", { incognito: true }), notes: list, show: true }), null, "never in a private window");
  assert.equal(N.popupSiteNotes({ tab: webTab("chrome://settings/"), notes: list, show: true }), null);
  assert.equal(N.popupSiteNotes({ tab: null, notes: list, show: true }), null);
  assert.equal(N.popupSiteNotes({ tab: webTab("https://github.com/"), notes: list, show: true, focusOn: true }).host, "github.com", "Focus mode does not hide notes inside the popup");
});

// ---- the note requests (1.9 review) -----------------------------------------------------------------
test("noteRequestForMe: a request is for one page only, and only while it is fresh", () => {
  const now = 100000;
  const show = (over = {}) => ({ at: now - 1000, kind: "show", target: "page", host: "", windowId: null, tabId: 7, ...over });
  const page = (over = {}) => ({ layout: "page", tabId: 7, windowId: 2, search: "", ...over });
  assert.equal(N.noteRequestForMe(show(), page(), now), true, "the page the worker chose (its tab)");
  assert.equal(N.noteRequestForMe(show(), page({ tabId: 8 }), now), false, "another open full page is not asked");
  assert.equal(N.noteRequestForMe(show({ tabId: null }), page({ tabId: 9, search: "?show=" + (now - 1000) }), now), true, "the new tab the worker opened for it");
  assert.equal(N.noteRequestForMe(show({ tabId: null }), page({ tabId: 9 }), now), false, "a page without the link is not asked");
  assert.equal(N.noteRequestForMe(show(), page({ layout: "panel" }), now), false);
  assert.equal(N.noteRequestForMe(show(), page({ layout: "popup" }), now), false);
  assert.equal(N.noteRequestForMe(show({ target: "panel", windowId: 2, tabId: null }), page({ layout: "panel", tabId: null }), now), true);
  assert.equal(N.noteRequestForMe(show({ target: "panel", windowId: 3, tabId: null }), page({ layout: "panel", tabId: null }), now), false, "another window's panel");
  assert.equal(N.noteRequestForMe(show({ at: now - 16000 }), page(), now), false, "older than 15 s");
  assert.equal(N.noteRequestForMe({ ...show(), kind: "write", target: "page", tabId: null }, page({ search: "?note=" + (now - 1000) }), now), true);
  assert.equal(N.noteRequestForMe({ ...show(), kind: "write", target: "page", tabId: null }, page(), now), false);
  assert.equal(N.noteRequestForMe({ ...show(), kind: "write", target: "own", tabId: 7 }, page(), now), true);
  assert.equal(N.noteRequestForMe({ ...show(), kind: "write", target: "own", tabId: 7 }, page({ tabId: 8 }), now), false);
  assert.equal(N.noteRequestForMe(null, page(), now), false);
  assert.equal(N.noteRequestForMe({ kind: "show" }, page(), now), false, "no time");
});
