# TabVault — project guide for Claude Code

Read this first. `docs/HISTORY.md` is the decision log; `docs/superpowers/`
holds the spec, plan, and build ledgers. The method is described in
`E:\OneDrive\Sources\Yazeed AGI\SYSTEM.md`.

## What this is

A Manifest V3 Chrome extension: one page showing every window, tab group and
tab; search, bulk move/close, native groups, duplicate cleanup; automatic
local snapshots on change; lossless JSON export; restore with lazy-loaded
tabs; Focus mode veils every other window; quick notes per site from a
shortcut. Plain HTML/JS, no build step, no
runtime dependencies, MIT.
Modeled on Tab Manager v2 (MIT) but written from scratch.

## Commands

```
npm test        # node --test over lib/ with a fake chrome API
npm run e2e     # Playwright harness, real extension in Chromium
npm run pack    # dist/tabvault-<version>.zip
npm run screenshots  # re-captures docs/store/ screenshots + promo tile (port 8771)
                     # TABVAULT_HEADLESS=1, TABVAULT_PLAYWRIGHT, TABVAULT_SHOTS_DIR:
                     # see the top of tools/screenshots.js
```

## Quality gates

Three commands, and they are the same three the release workflow runs:

```
npm run lint    # eslint 10 flat config: @eslint/js recommended + eslint-plugin-security
npm test        # node --test
npm run pack    # dist/tabvault-<version>.zip
```

CI also runs two scanners that need no local install beyond Docker:

```
docker run --rm -v "$PWD:/repo" ghcr.io/gitleaks/gitleaks:latest detect --source /repo --no-banner --redact
docker run --rm -v "$PWD:/repo" aquasec/trivy:latest fs --scanners vuln --severity HIGH,CRITICAL --ignore-unfixed /repo
```

`npm run lint` is clean here (0 errors; the remaining
`security/detect-object-injection` and `detect-non-literal-fs-filename` output
is warnings, which never fail the run), so the CI lint step is a hard gate — a
new error breaks the release build. Keep it that way: there is no `innerHTML`
or `insertAdjacentHTML` anywhere in this repo, and the house rules in
`eslint.config.js` exist to keep it so. Do not silence a finding to make the
run green.

## Store kit

Chrome Web Store submission is prepared in `docs/store/listing.md` (paste-ready
listing, permission justifications, checklists) and `PRIVACY.md` (policy; the
contact email is still the `<your contact email>` placeholder).

## Rules that are not obvious from the code

- Title changes are deliberately not a snapshot trigger (live titles would re-arm the debounce forever); URL, pinned, group and mute changes are; a max-wait cap (`pendingSince`) guarantees a snapshot within max(10 x debounce, 5 min).
- `stripVolatile` sorts windows by id so focus order never defeats snapshot dedup.
- Restore: if `chrome.windows.create` rejects for the first tab's URL, it retries without a URL and reports that tab as an error instead of dropping the window.
- The page pauses re-rendering while a group or window rename input is open (`state.editing`) or a `<select>` inside the grid/selection bar is focused; `state.renderPending` flushes on blur.
- Window names live in `chrome.storage.local` under `windowNames` (`TabVault.WINDOW_NAMES_KEY`; window id to name), not `storage.session`, because Chrome also wipes session storage on an extension update or reload; the worker clears the key on `chrome.runtime.onStartup`, since window ids reset with the browser. `buildSession` copies them into sessions as the optional `windowName`; restore re-applies them through a `nameWindow` step; a rename schedules a snapshot.
- Appearance: `settings.theme` (system/light/dark) is mirrored to `localStorage["tabvault.theme"]` and stamped on `<html data-theme>` before first paint by `app/theme-boot.js` (MV3 forbids inline scripts). "System" is pure CSS.
- Keyboard shortcuts exist in one table, `lib/shortcuts.js`: the key handler, the hint strip and the `?` panel read it. Add a binding there and nowhere else.
- Styles are one inline `<style>` in `app/index.html`, split by `/* == section == */` markers; the tokens are the spec's table (`docs/superpowers/specs/2026-09-28-console-ui-design.md`).
- `tools/pack.js` refuses to build without the four IBM Plex woff2 files and `app/fonts/LICENSE.txt`.
- `lazyRestore` (default on) controls whether restored tabs are discarded; the e2e harness turns it off for scenario I-a because `chrome.tabs.discard` crashes Playwright's Chromium.
- Settings defaults live in one place, `lib/settings.js` (`withDefaults`), read by the page and the worker; `settings.autoDiscard` is merged one level deep.
- Snapshot storage is version 2 (1.2): `snapIndex` (metadata, newest first) plus `snap:<id>` per snapshot, through `lib/snapstore.js` only; the worker migrates a 1.x `snapshots` array once at start (`ready`) and every snapshot write goes through its `enqueue` queue. Read `snapIndex`, never `snapshots`.
- Every write to `recentlyClosed` goes through the worker (`recentWrite` queue; the page sends `recentRemove` / `recentClear`). The worker's tab cache is memory only; a tab closed while the worker slept is described from the latest snapshot of this browser session (`sessionStartedAt` in `storage.session`).
- Idle tabs: alarm `tabvault-idle` every 5 minutes also refreshes the badge; the decision is `lib/discard-rule.js` `planIdle` (never active, audible, `autoDiscardable === false`, own pages, no `lastAccessed`, the pin-emoji group; the global keep-pinned wins over every rule; 25 per run, unloads first, then shelves, each oldest idle first); `runAutoDiscard` (alias `runIdleRules`) and `planAutoDiscard` are worker globals the e2e harness calls, and `self.idleClockOffset` moves the idle clock for it (nothing else sets it). The alarm and "Run idle rules now" apply the global setting only when it is on; the palette's "Discard idle tabs now" (`force`) applies it even when off.
- Idle rules (1.3): `settings.idleRules`, first enabled match wins (a disabled or locked rule is skipped, not decisive); no match falls back to the global setting. Only a shelving rule closes tabs, and only when `previewedFor === ruleKey(rule)` (`pattern|idleMinutes|action`): the dry run (worker message `idleDryRun`) sets it, editing the pattern, the time or the action locks it again (a dry run as Unload or Never never unlocks Shelve), and a dry run matching more than 50 open tabs needs the second "Allow it". Rules never touch incognito tabs, tabs still loading (or known only by `pendingUrl`), or anything but http and https pages (`hostOf` gives `file://server/share` no host). A Unicode pattern is stored in its ASCII (punycode) form. Shelved tabs are closed one by one (`closeEach`), so one tab the user closed meanwhile does not keep the rest open. A pattern must leave a registrable domain (`patternError`, the two-level suffix list in `lib/discard-rule.js`). The 1.2 `autoDiscard.allowlist` became `never` rules once (`migrateIdleRules`, `idleRulesVersion: 1`, at worker start); the allowlist key is kept for one release and no longer read.
- Shelves (1.3): `lib/shelves.js`, `shelfIndex` plus `shelf:<id>:<n>` chunks of 200 (count derived, never stored; a short middle chunk is packed on the next append). Every shelf write goes through the worker's `shelfWrite` queue; the page only reads. A shelved tab is written, read back, and only then closed (`executeShelve`); a failed write closes nothing. The worker's `shelvedTabs` map tags the Recently closed entry (`shelf: {id, name}`) through the existing `onRemoved` path, so nothing is written twice. Never the last tab of the last normal window (a New Tab is opened first, or the plan unloads instead). A shelf a rule points at cannot be deleted.
- The saved-tab index (palette, `lib/saved-index.js`) lives in the page's memory only: built on the first palette open of a page load, rebuilt (debounced 1 s) on `storage.onChanged` for `snap:`, `shelf:` and `recentlyClosed`.
- Import (1.3): JSON and Markdown both pass the scheme filter (`isImportableUrl`: http, https, file, about:blank); `parseImportText` picks JSON when the text starts with `{`. Markdown export writes `<!-- end of group -->` when ungrouped tabs follow a group, so the round trip keeps order.
- Settings written elsewhere (the worker's migration, another TabVault page) are taken over by the page on `storage.onChanged`, so a later save never writes back a stale copy.
- Save and close always confirms in the page (focus on Cancel) before the `saveAndClose` message; the worker closes only the tabs the snapshot saved (`lib/save-close.js`).
- The side panel is `app/index.html?panel=1` (`state.layout`, `data-layout="panel"`, CSS section `== panel ==`); `chrome.sidePanel.open` must be called inside the user gesture, never after an await. `contextMenus` (1.4) adds items only to the toolbar icon (`contexts: ["action"]`): since 1.5 "Open in side panel" and "Open full page", then Focus mode's. `settings.actionOpens` (1.5, `page` by default or `panel`) is applied by the worker's `applyActionBehavior` through `sidePanel.setPanelBehavior` and the action title; with `panel` Chrome opens the panel on the click and sends no `action.onClicked`.
- Bookmarks (1.6): `bookmarks` is in `optional_permissions` only. The feature runs only while `settings.bookmarks` is on AND Chrome has granted the permission (page `state.bm.on`, worker `bookmarkContext`); off, no bookmark API is called and nothing bookmark-related is drawn. The Settings switch requests the permission inside its change event and, off, saves the setting and removes the permission. **TabVault never deletes a bookmark**: `chrome.bookmarks.remove` and `removeTree` are never called anywhere; every removal (one or many, page, worker or any later tool, the AI tools included) goes through `lib/bookmarks.js` `moveToDeleted` (a move into "Deleted" under Other bookmarks, found by `bmDeletedFolderId`, then the name, else made; the origin in `bmTrash` keyed by bookmark id). Get the API only through `TV.safeBookmarks(chrome.bookmarks)` (no remove, no removeTree); `test/bookmarks.test.js` fails on any call in the sources. Bookmark writes go through the worker's `bookmarkWrite` queue. Backups: `bmBackupIndex` plus `bmBackup:<id>:<n>` chunks of 500 flat nodes in tree order, written, read back, then listed; the last `bookmarkBackupsKeep` (5) kept; one is taken inside `moveToDeleted` and `saveTabsAsFolder` before a change to more than 10 bookmarks. Restore is not built yet. The e2e harness grants the permission at install (AH) and stubs remove and removeTree to count calls.
- Snooze (1.7): `lib/snooze.js`; the list is `snoozed` in `storage.local`, written only through the worker's `snoozeWrite` queue, appended and read back before a tab closes (`appendSnoozes`, then `closeShelved`). One alarm `tabvault-snooze` at the earliest wake (`when`); `wakeDue()` also runs at every worker start, on `onStartup` and on the 5-minute idle tick, so a lost alarm or a wake missed while Chrome was closed still happens. An entry is marked woken only after its tab exists; before any tab opens, each due entry is written `waking` (its start time) and read back (`wakeEntries`), and only entries whose mark was stored are opened; at the next pass an entry still `waking` is woken when a tab with its address is open, else counted as one failed try (`resolveWaking`), so a cut-short wake never opens a tab twice. A failed wake keeps the entry with `attempts`/`error` (three tries, then it waits for Wake now). `snoozeTabs` runs whole inside the `snoozeWrite` queue and skips tab ids already snoozed (`freshSnoozeIds`, a double click); a tab that did not close has its entry removed again (read back) and the reply carries `notClosed`. Cancel promises a Recently closed copy only when `inRecentlyClosed` finds one (recording off or `RECENT_CAP` pushed it out: the row says it is the only copy and offers Wake instead). Entries carry `run` (the `sessionStartedAt` marker): back into the same window id only within the same browser run, else one new window. Woken entries keep the new `tabId` until that tab is activated (`markSeen`; tabs a wake just made are ignored for 5 s) or 7 days. Incognito tabs are never snoozed. `self.wakeDueSnoozes` and `self.snoozeClockOffset` are for the harness.
- Group rules (1.7): `settings.groupRules` (cleaned by `cleanGroupRule` in `lib/settings.js`), `lib/group-rules.js`. The worker acts on `tabs.onUpdated` with a `url` only; a rule moves only a tab in no group, not pinned, not incognito, in a normal window. Any change of a tab's group to none marks it left alone (`storage.session` `groupRulesLeftAlone`, tab id to its host then) until it navigates to another host. `chrome.tabs.group` always gets `createProperties.windowId` (without it Chrome moves the tab to the current window). Run now: `groupRulesPlan` (preview), `groupRulesApply` (only the previewed tab ids that still match; returns the undo list), `groupRulesUndo` (ungroup, then move back by the old index, ascending). The JSON export of this session carries `groupRules`; Import offers `mergeGroupRules`.
- Weekly tidy (1.7): `lib/tidy.js`; the page computes the sections from its session (woken, duplicates, not visited for N days, groups with one tab; one section per tab). The worker keeps `tidyState` (`lastAt`, `dueAt`, `notifiedAt`), `tidyKept` (30 days) and `tidyLog` (20), checks due on the idle tick and at start, and closes into the vault through `tidyClose` (the shelf "Tidy <date>", then the shelving path). `notifications` is in `optional_permissions` only, asked inside the Tidy dialog's switch; the notification names no tab. `window.tidyClockOffset` in the page is for the harness. Incognito windows and tabs are left out of `tidySections` entirely, and `tidyClose` refuses them again (`tidyClosable`).
- Quick notes (1.8): `lib/notes.js`; the list is `notes` in `storage.local` (`{ id, text, scope: "site" | "all", host, createdAt, updatedAt, title? }`, at most 500 notes of 2,000 characters), written only through the worker's `notesWrite` queue (`notesChange`: read, change, `writeNotes`, which reads back and compares) and cleaned on every read (`cleanNotes`); the pages and the injected box only read or ask (`noteAdd`, `noteEdit`, `noteDelete`, `noteRestore`, `notesImport`). The site is `noteHost(url)`: the exact host name of an http or https page, lower case, one leading `www.` removed; a subdomain is its own site, the port and the scheme are ignored, an IPv6 address has no site. A note never holds a page address: the host, plus the tab's title at writing time as the optional "written on" hint. The `quick-note` command (`Alt+Shift+N`) is the only thing that injects `app/quick-note.js` (one packaged file, `frameIds: [0]`, nothing read from the page), under `activeTab`; that script only places a frame, in a closed shadow root with CSSOM styles and one fixed size, whose content is the extension's own page `app/quick-note-frame.html` (the box: its script `app/quick-note-frame.js`, text nodes only). The box must stay in that frame: in the first build it was drawn in the page's own document, and a page's capture listener on `window` saw every key typed in it and the page's `getSelection` returned a shown note. Nothing about notes may pass through the injected script, the page, a window message or the frame's address. The frame page is the one `web_accessible_resources` entry (`use_dynamic_url: true`); any page can therefore frame it, so it trusts nothing about where it is: it draws nothing until the worker answers `noteBoxOpen`, listens to no window message, refuses to run as a tab or nested deeper than a tab's page, and offers no delete or edit. `injectNoteBox` issues a grant per tab in `storage.session` `noteGrants` (`{ nonce, at, documentId }`), checks the tab is still on the same site (once more for the new page, else nothing), then injects; `noteGrantAllows` lets a frame open only with the grant's one-time word within 15 s, binds the grant to that `documentId`, and from then on answers only that document; the frame's reply is built from `chrome.tabs.get` at that moment, so a tab that moved on is shown its new site. Close goes frame, worker, `chrome.tabs.sendMessage` to frame 0, where the holder removes itself; it never uses Focus mode's `<all_urls>` and must not come to depend on it. `runQuickNote(tab)` decides with `quickNoteTarget` before any await: `inject`; `panel` (chrome:// pages, the Web Store, a tab still loading: `chrome.sidePanel.open` called synchronously, then the request below); `own` (a TabVault page is in front); `page` (no tab, the panel did not open, or the page refused the script: the dashboard in a new tab, `?note=<at>`); `none` (an incognito tab: nothing shown, nothing stored). The worker asks a TabVault page to open the box or show the section through `storage.session` `noteRequest` (`kind: "write" | "show"`; a page acts once, within 15 s). The worker's gate (`isNoteFrameSender`): the box's four messages (`noteBoxOpen`, `noteAdd`, `noteOpenAll`, `noteBoxClose`) are taken only from the frame page in a sub-frame (`frameId > 0`, a `documentId`) of a tab that is not incognito, each checked against the grant, refused with a bare `{ ok: false }`; the site and title are taken from the tab, never from the message; a content script in a page is answered nothing. A TabVault page is `isOwnPageSender` (an extension address that is not the frame page, with no tab or in frame 0): never decide it by the address alone again. The per-tab badge: `noteBadge` decides, `applyNoteBadge` sets the tab's own text, colours (`NOTE_BADGE_COLOR`, never the tab count's) and title, or gives the tab the global look back; only site notes are counted; Focus mode's dot wins (no override while focus is on); `settings.notesBadge` (default on) turns it off and is independent of `settings.badge`. The global badge code (`refreshBadge`, its 2 s gate) is untouched: never call `chrome.action.setBadgeText` without a `tabId` for notes. Chrome drops a tab's own badge on navigation, so it is set again on `tabs.onUpdated` (url, status), `onActivated` and `onReplaced`, and every tab is swept when the notes, the settings or the focus change and at worker start; the tab ids that carry the override, and those given the global look back (they hold a copy of the toolbar title, since a tab's own title cannot be cleared), live in `storage.session` `noteBadgeTabs`, so a sweep costs a call only for a tab that needs one. The JSON export of this session carries `notes` (`toJsonFile`'s `notes` option; schema stays 1) and Import offers `mergeNotes` (by id, or the same scope, site, text and writing time; an existing note is never changed); a file with notes and no window is accepted. `self.runQuickNote` and `self.sweepNoteBadges` are for the harness.
- e2e on this PC: always `TABVAULT_HEADLESS=1` (the owner's word of 2026-11-17: no window may open on his screen).
- `/` is Search; the palette is `Alt+K`, handled before the modifier bail-out in the keydown handler (matched on `e.code === "KeyK"`).

- Pure logic lives in `lib/` with the UMD wrapper; everything that touches
  `chrome.*` goes through the page (`app/`) or the worker.
- Snapshots are event-driven (debounced), never on a timer; identical
  sessions are not stored twice; manual/pinned snapshots are never rotated out.
- Restore creates tabs inactive and discards them; nothing loads until clicked.
- Focus mode (1.4): `lib/focus.js` decides, the worker injects `app/focus-veil.js` with `chrome.scripting` into every tab outside the focused window (`planVeil`), re-veils on `tabs.onUpdated` status complete and `onAttached`, and keeps the state in `storage.session` under `focus` through its `focusWrite` queue. The only host permission is `<all_urls>` in `optional_host_permissions`, requested by the page's focus dialog inside the Allow click; without it the other windows are minimised (`focusFallback: "minimize"` in `storage.local` once chosen; the page's row always asks again). Pages that refuse injection are counted (`skipped`), never retried in a loop. The e2e harness grants the permission by moving it to `host_permissions` in its copy, sets `self.focusPermissionOverride = false` for the declined path, and calls `self.runFocusCommand` for the shortcut (Playwright cannot press a browser-level command).
- Two scripts are ever injected into a page, both packaged files, and no other: `app/focus-veil.js` (Focus mode, after the optional `<all_urls>`) and `app/quick-note.js` (the quick-note shortcut only, under `activeTab`; it places the frame of `app/quick-note-frame.html`). Neither reads the page. The texts claim about the frame only what e2e NF shows (no keys, no selection, no handle, copies refused) and say what a page can still do (see, cover, move, hide or remove the holder). PRIVACY.md and the listing say exactly this; a third injected script, or a new moment of injection, changes those texts first.
- No required host permissions, no downloads permission; `alarms` debounces the change-driven snapshots, runs the 5-minute idle/badge alarm (also the snooze fallback and the tidy check) and the snooze alarm.
- Never use alert/confirm/prompt; confirmations are inline.
- Commit messages carry no attribution trailer (owner, 2026-11-16).

## License

MIT (`LICENSE`; `package.json` `"license": "MIT"`). The owner's word of
2026-11-09 (`tabvault title keep`): TabVault stays MIT and keeps the
"Open-Source Tab Manager" title; a PolyForm Noncommercial change made on
`feat/focus-1.4` was reverted before 1.4.0. The IBM Plex fonts in
`app/fonts/` keep the SIL OFL 1.1.

## Known follow-ups (as of 2026-12-11)

- 1.8 real-install checks (no automation; the harness copy holds `<all_urls>`, so its injection does not prove `activeTab`): Alt+Shift+N bound and free at chrome://extensions/shortcuts; the box on a normal page with no permission prompt and no new warning at the update; the side panel really opening from the shortcut on a chrome:// page and on the Web Store (Playwright cannot drive the panel; ND stubs `sidePanel.open`); a PDF tab falling back to the dashboard tab; the badge plate and its tooltip in light and dark toolbars (listing section 19).

- 1.7 real-install checks (no automation): a snooze whose time passes while Chrome is closed, in real Chrome; a tab dragged out of a rule's group by hand in the tab strip stays out; Chrome's notifications prompt from the Tidy dialog and the permission gone when the switch is off (listing section 18).

- 1.6 real-install checks (no automation): Chrome's bookmarks prompt, its decline, and the permission removed when Bookmarks is turned off; the HTML export imported back by Chrome (listing section 17). Bookmark restore from a backup is the next step the owner may ask for.

- 1.4 real-install checks (no automation): Alt+Shift+F bound and free at chrome://extensions/shortcuts; the toolbar icon's right-click item; Chrome's permission prompt after Allow, and its decline; a PDF and a chrome:// tab in another window counted, not veiled.
- 1.3 real-install checks (no automation): Copy to clipboard from the Export dialog without `clipboardWrite`; a shelving rule at 15 minutes in real Chrome; opening a shelved item whose group is gone.

- Closed in 1.2: the cap-branch alarm fallback, no drops in `nodrop` columns, the snapshot storage split.
- The delegated `change` handler in wire() is a no-op (blur flushes pending renders).
- A window restored via the create-retry keeps an extra New Tab page; a group containing only that window's first tab throws into the per-step catch.
- Recently closed: a tab opened and closed between two snapshots while the worker slept is not recorded; when the browser quits, its last windows may be recorded as closed batches if the worker still receives those events (not verified).
- Not verified by automation: Alt+Shift+T on Windows (may collide with Chrome's focus-toolbar shortcut), restore with file:// tabs, lazy restore (discard) inside a real restore and the auto-discard run in real Chrome (Playwright's Chromium crashes on chrome.tabs.discard; e2e I-b and Z are LIMITED when that happens), the side panel itself (Playwright cannot drive it; Y asserts the layout), the `open-side-panel` command.
- Deferred minors are listed in docs/superpowers/ledgers/2026-09-17-tabvault/progress.md.
