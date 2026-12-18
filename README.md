# TabVault: Open-Source Tab Manager

<p align="center">
  <a href="https://chromewebstore.google.com/detail/tabvault-open-source-tab/igoihgannfpdkjlecbgpbnehgnpfjoea"><img src="icons/icon128.png" width="96" height="96" alt="TabVault"></a>
</p>
<p align="center">
  <a href="https://chromewebstore.google.com/detail/tabvault-open-source-tab/igoihgannfpdkjlecbgpbnehgnpfjoea"><img src="https://img.shields.io/chrome-web-store/v/igoihgannfpdkjlecbgpbnehgnpfjoea?label=Chrome%20Web%20Store&logo=googlechrome&logoColor=white" alt="Get TabVault on the Chrome Web Store"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/licence-MIT-blue" alt="MIT licence"></a>
</p>
<p align="center"><a href="https://chromewebstore.google.com/detail/tabvault-open-source-tab/igoihgannfpdkjlecbgpbnehgnpfjoea"><strong>Install from the Chrome Web Store</strong></a></p>

TabVault is an open-source tab manager for Chrome and Edge (Manifest V3) that puts every window and tab into one page: search across all of them, select and move tabs between windows, group and rename, clean up duplicates, unload the tabs you select (or, when you turn it on, the tabs you have left idle) to free their memory, file idle tabs onto shelves by rules you write, reopen recently closed tabs, search everything you saved, and keep your session safe with automatic snapshots plus JSON and Markdown export/import. It's a from-scratch reimplementation inspired by [Tab Manager v2](https://github.com/xcv58/Tab-Manager-v2), written in plain JavaScript with no build step and no runtime dependencies. Licensed under the [MIT License](LICENSE).

## Features

- Every window as a card in a responsive grid, every tab as a row with its favicon (or a coloured letter), site and flags, native tab groups shown inline; the window TabVault is open in is marked CURRENT
- Name windows inline (the pencil on each card); names last until the browser restarts and are kept in snapshots and exports
- Instant search across tab titles and URLs (`/` to focus)
- Multi-select with checkboxes, click, Ctrl/Cmd-click and Shift-click ranges
- Move selected tabs to another window (or a new one) via drag-and-drop or the "Move to…" menu
- Group, ungroup, rename and recolor tab groups
- Pin, unpin, discard (unload) or close selected tabs in bulk
- Find and close duplicate tabs (optionally ignoring the URL `#hash`)
- Automatic snapshots: taken after your tabs stop changing for a while (debounced), and on browser startup — not on a fixed timer
- Manual "Snapshot now", with the option to keep a snapshot so it's never rotated out
- Export the current session, the selected tabs, a snapshot or a shelf as JSON or Markdown (download or copy to the clipboard); import a JSON, Markdown or text file, or paste links, and restore the windows you pick; links that are not web pages are skipped and counted
- Restored tabs load lazily by default: only the first tab of each window loads immediately, the rest open discarded and load when you click them (configurable in Settings)
- Light and dark themes that follow Chrome, an Appearance override (System/Light/Dark), compact density, and an option to show URLs under titles; IBM Plex fonts bundled
- Unload idle tabs (1.2, off by default): every 5 minutes, tabs not used for 15 minutes to 4 hours are unloaded, at most 25 a run; never the active tab, a tab playing sound, a tab an extension marked as not discardable, pinned tabs (unless you allow it) or a group whose name starts with 📌; Settings shows the last run
- Idle rules (1.3): per site (`news.example.com`, or `*.example.com` for its subdomains), after 15 minutes to a day, unload the tab, shelve it, or never touch it; the first matching rule wins, and tabs no rule matches follow the setting above. Nothing is closed unless a rule you wrote says so: a shelving rule is created off and its switch unlocks only after its dry run (which lists the tabs it would shelve now, and asks again above 50); each tab is written to the shelf and read back before it closes; at most 25 tabs a run, unloads first; never the active tab or an incognito tab; `*.com` and `*.co.uk` are refused
- Shelves (1.3): named lists of saved tabs that are never rotated out, below the windows; Move to shelf from the selection bar or the palette; Open (into its group, recreated if gone), Open and remove, Remove, Open all, Export
- Search everything saved (1.3): the palette also finds tabs in your snapshots, shelves and recently closed list (one row per URL, "+N older"), highlighted; `s:` saved only, `t:` tabs, `a:` actions; Enter opens, Shift+Enter in a new window, "Open all" in one new window
- Compare a snapshot with now (1.3): missing, new since and moved, with Reopen missing and Select all new
- The toolbar icon counts your tabs (or the unloaded ones, or nothing)
- Recently closed tabs, kept locally (the last 200): reopen one in the current window, or a whole closed window at once; Clear and an off switch
- Command palette (`Alt+K`): every action by name and every tab, ranked as you type
- Save and close: a kept, named snapshot of a window, then its tabs close, always after a confirmation with the count
- Side panel: the same page in one column in Chrome's side panel (⋯ → Open in side panel, the palette, right-click the toolbar icon → Open TabVault in the side panel, or a shortcut you assign); since 1.5 the toolbar icon itself can open it (Settings → Toolbar button opens → Side panel)
- Bookmarks (1.6, off until you turn it on in Settings, which asks Chrome for access): the palette finds bookmarks and folders (`b:` for bookmarks only), opens one or a folder as a window; save a window, group, selection or shelf as a bookmark folder (Other bookmarks › TabVault); find duplicate bookmarks; back up every bookmark with its folders (a JSON download plus the last 5 kept locally, one taken by itself before any change to more than 10) or export the standard HTML file. TabVault never deletes a bookmark: a removal moves it into Other bookmarks › Deleted, which only you empty
- Snooze (1.7): close the selected tabs or a group now and have them open again later in 3 hours, tomorrow morning, next week or at a time you pick, in their window (or a new one) with their group and pin; the Snoozed section lists them with Wake now, Reschedule and Cancel; a wake missed while the browser was closed happens at the next start
- Group rules (1.7): "pages of this site (with this word in the title) go into this group"; new and navigated tabs join it by themselves; never a pinned tab or a tab already in a group, and a tab you take out of a group is left alone until it goes to another site; "Run rules on open tabs now" previews, applies and undoes; the rules travel in the JSON export
- Weekly tidy (1.7): once a week a quiet bar (a notification only if you turn it on, which asks Chrome for the optional `notifications` permission): tabs not visited for N days, duplicates, groups with one tab, snoozed tabs that came back unseen; Close into the vault (a shelf named "Tidy <date>", Restore in one click), Snooze, Keep (left out for 30 days); "Tidied this week"
- Quick notes (1.8): `Alt+N` (`Option+Shift+N` on a Mac; Chrome gives the key only when nothing else holds it, and the TabVault page shows the key you really have) on any web page opens a small box at the top right; type and press Enter to keep a note for that site (its host name) or, with the switch, for all sites. On a site that has notes the toolbar icon shows their count for that tab (its own colours; the other tabs keep the tab count), and the shortcut lists them above the text area. Since 1.8.1 a click on the icon there opens the same box (with an Open TabVault button); where the page cannot take the box (still loading, the Web Store, a PDF) the click opens TabVault's Notes section showing only that site; the tooltip says what the click does ("2 notes for this site (github.com): click to open them"); with the notes count turned off in Settings the click is as before. The TabVault page has a Notes section (grouped by site; Open site, Edit, Delete with Undo; found by the search box); the notes travel in the JSON export. The box is TabVault's own frame, which the page cannot read, and nothing is read from the page (see [Privacy](#privacy))
- Popup (1.9): the toolbar button opens a small popup under it (the default for a new install; an install from before 1.9 keeps its click and is offered the popup once): the search box is focused, the current window's tabs come first and the other windows are folded, arrows and Enter go to a tab, Esc closes; tick tabs for Move to, Group, Discard and Close; on a site with notes, that site's notes are on top with a field for one more; Open TabVault and Open in side panel at the bottom
- Three sections (1.9): Tabs (the windows, with Shelves and Snoozed below), Notes and Recently closed, under the search box with their counts; `1` `2` `3` switch; each place (page, side panel, popup) remembers its last one; `?section=notes` (or `tabs`, `recent`) opens the page on that section
- Focus mode (1.4): one command from any page (`Alt+Shift+F`, or right-click the toolbar icon → Focus this window) keeps the window you are in sharp and veils every tab of every other window with a blur and a "Click to lift" pill; the same command lifts it (see [Focus mode](#focus-mode))

## Installing (load unpacked)

1. Clone or download this repository.
2. Open `chrome://extensions` (or `edge://extensions` in Edge).
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and select the repository's root folder (the one containing `manifest.json`).
5. Click the TabVault icon in the toolbar, or press **Alt+Shift+T**, to open it. Since 1.9 the icon opens a small popup by default; Settings → **Toolbar button opens** → Full page or Side panel makes it open those instead (an install from before 1.9 keeps the full page or the side panel it had, and the page offers the popup once). In popup mode a site you wrote notes for shows its notes at the top of the popup; in the other two modes the click there opens the Quick note box instead (1.8.1). Right-clicking the icon always offers **Open TabVault in a full page**, **Open TabVault in the side panel**, **Quick note for this site** and **Focus this window**.

To load the extension from a distributable zip instead, see [Publishing](#publishing) below and unzip it somewhere first — Chrome and Edge load unpacked extensions from a folder, not a zip file directly.

## How to use

- **Search** — type in the search box at the top, or press `/` to focus it. Matching tabs stay visible; everything else is hidden. Press `Esc` to clear the search (and the selection).
- **Selection** — click a tab's checkbox, or click the row (Ctrl/Cmd-click to toggle one tab, Shift-click to select a range within a window). The floating selection bar at the bottom shows a count and the bulk actions.
- **Move** — drag a tab row onto another window's card (or onto a group, to move it into that group), or select tabs and choose a window from **Move to ▾** in the floating selection bar. "New window" opens the selection in a fresh window.
- **Groups** — select tabs and click **Group** to create a native tab group; click a group's ✎ to rename it, pick one of its eight colour dots to recolor it, and **⊟** to ungroup. Click a group's header to collapse/expand it.
- **Duplicates** — click **Find duplicates** to see tabs that share a URL (optionally ignoring `#hash`), and choose which copy to keep and which extra copies to close, row by row: each copy has a **Keep** radio (the most recently used copy is picked by default and marked "kept"), every other copy has a close checkbox (all ticked by default, with **Select all** / **Select none**), and **Close N selected** closes only the ticked rows.
- **Snapshots** — click **Snapshots** to browse automatic and manual snapshots, restore one (into new windows), export it to a file, keep it so it's never rotated away, or delete it. **Snapshot now** takes one immediately.
- **Sections** (1.9) — under the search box: **Tabs** (everything below in this list that concerns windows, groups, shelves and snoozed tabs), **Notes** and **Recently closed**, each with its count (while searching, how many match). Click one, or press `1`, `2` or `3`; inside the switcher the arrow keys move between them. The search box searches the section shown. The full page, the side panel and the popup each remember their last section; a link with `?section=notes`, `?section=recent` or `?section=tabs` opens on that one.
- **Popup** (1.9) — click the toolbar icon (with Settings → **Toolbar button opens** → Popup, the default for a new install). Type to search; `↓` moves into the list, `Enter` goes to the tab under the cursor (or the first match) and closes the popup, `Esc` closes it. Tick tabs for **Move to** (a window, or a new one), **Group**, **Discard** and **Close**. On a site you wrote notes for, its notes are at the top with a field: type and press `Enter` to add one for the site. **Open TabVault** and **Open in side panel** are at the bottom; Import, Export, Settings, Snapshots, duplicates, the palette and the rest are in the full page, since a popup closes as soon as a browser dialog or another window takes the focus.
- **Recently closed** — its own section (1.9; before, below the windows, collapsed). **Reopen** puts one tab back in the window TabVault is in; a closed window is listed as one block with **Reopen all**, which brings its tabs back in a new window. **Clear** forgets the list.
- **Command palette** — press `Alt+K` (or ⋯ → Command palette) and type: actions show their keys, tabs show their window and site, and saved tabs (snapshots, shelves, recently closed) follow under Saved with where they are; `s:`, `t:` or `a:` first narrows it to saved tabs, open tabs or actions; arrows move, `Enter` runs or opens, `Shift+Enter` opens a saved tab in a new window, `Esc` closes.
- **Shelves** — select tabs and choose **Move to shelf ▾** (or write an idle rule that shelves); the Shelves section under Recently closed lists each shelf with its count and the rules that fill it; open a tab again (it stays on the shelf), open and remove it, remove it, open them all, export the shelf, or delete it (asked first with the count).
- **Compare** — **Compare** on a snapshot (or "Compare latest snapshot with now" in the palette) lists what is missing, new and moved since; reopen the missing tabs in a new window or into their windows, or select the new ones.
- **Save and close** — the ⤓ on a window card, `Shift+S` with a row of that window focused, or the palette ("Save and close this window", "Save and close all windows"). TabVault asks first ("Save 23 tabs and close them?"), keeps a named snapshot, then closes the tabs; if that would close the last window, one New Tab keeps it open.
- **Side panel** — ⋯ → **Open in side panel** (or the palette, or the "Open TabVault in the side panel" shortcut you set at `chrome://extensions/shortcuts`). The panel shows its own window first and the others collapsed. The toolbar icon opens what Settings → **Toolbar button opens** says: Popup (1.9, the default for a new install), Full page or Side panel (1.5); right-click the icon for **Open TabVault in the side panel** or **Open TabVault in a full page** whatever it says.
- **Bookmarks** (1.6) — Settings → **Bookmarks** on (Chrome asks once). Then: the palette lists matching bookmarks under Bookmarks (★ and their folder) and folders (▤ "Open folder … as a window"); `b:` lists only those. **Enter** opens a bookmark (or goes to the open tab), **Shift+Enter** in a new window; the **×** on a bookmark row moves it to Deleted. The ☆ on a window card or a group, **Bookmark** in the selection bar or on a shelf: name the folder, and it is made in Other bookmarks › TabVault (only web pages; the rest are counted as skipped). ⋯ → **Bookmarks**: **Back up now**, **Export as HTML**, **Find duplicate bookmarks** (same address, oldest first, nothing ticked until you tick it, "Tick all but the oldest"), and the kept backups with **Download**. Restoring a backup comes in a later version.
- **Snooze** (1.7) — select tabs and press **Snooze** in the selection bar, or the ⏾ on a group's header, or "Snooze selected tabs" in the palette; pick **Later, in 3 hours**, **Tomorrow morning** (9:00), **Next week** (Monday 9:00) or a date and time. The **Snoozed** section below Shelves lists each tab with its wake time: **Wake now**, **Reschedule**, **Cancel** (asks once; when Recently closed no longer holds the page, because recording is off or 200 tabs closed since, it says this is the only copy and offers **Wake instead**). A double click snoozes a tab once, and a tab Chrome could not close (it refuses while you drag a tab) is not snoozed; the toast says so. Only web pages in normal windows are snoozed; private (incognito) tabs never are.
- **Group rules** (1.7) — ⋯ → **Group rules**: **Add a rule** (a site such as `github.com` or `*.example.com`, an optional title word, the group name and colour), the On box, ↑ ↓ (the first match wins), Edit, Delete; **Run rules on open tabs now…** lists what would move, **Move N tabs** applies it, **Undo** puts it back.
- **Tidy** (1.7) — ⋯ → **Tidy now** (or the weekly bar's **Open tidy**): tick rows in any section (or its select-all box), then **Close into the vault**, **Snooze…**, **Keep** (or **Ungroup** for a group with one tab); **Restore** after a close brings the tabs back; **Done for this week** starts the next week. The view's Settings: the weekly reminder, how many days count as not visited (3 to 90, 14 by default), and the optional notification.
- **Quick note** (1.8) — press `Alt+N` on a web page (`Option+Shift+N` on a Mac; see or change the key at `chrome://extensions/shortcuts`): type the note, **Enter** saves it for this site (`Shift+Enter` is a new line, `Esc` closes); `Tab` then `Space` moves the switch to **All sites**. The site is the page's host name without a leading `www.` (`gist.github.com` is not `github.com`). Press it again on that site to read the notes (this site's, then the all-sites ones) and add another; **Open all notes** goes to the TabVault page's **Notes** section, where each note has **Open site**, **Edit** and **Delete** (**Undo** for ten seconds), three chips filter the list, and **New note** (also in ⋯) writes one for a site you type or for all sites. Where a page cannot take the box (`chrome://` pages, the Web Store, a page still loading) it opens in the side panel; a page that refuses it (the PDF viewer) gets the TabVault page in a new tab with the box open. Settings → "Show notes count on the icon" turns the per-tab count off. Limits: 2,000 characters a note, 500 notes. Nothing happens in an incognito tab.
- **Export** — ⋯ → **Export**: choose what (this session, the selected tabs, a snapshot, a shelf) and the format (JSON with every detail, or Markdown: `## Window`, `### Group`, `- [title](url)`), then **Download** or **Copy to clipboard**.
- **Import** — ⋯ → **Import**: choose a file (a JSON export, or a `.md` or `.txt` list of links; up to 50 MB) or paste links (`## Name` starts a window, `### Name` a group, no headings means one window); the preview counts windows, tabs, groups and the links skipped because they are not web pages; choose which windows to restore and click **Restore selected windows** (above 100 tabs it asks again). Each window reopens with the same tabs, groups and pinned state; with the **Settings** → "Load restored tabs only when opened (lazy)" option on (the default), only the first tab in each window loads right away and the rest load the next time you click them.

## Focus mode

Two windows open and you want to work in one: press `Alt+Shift+F` in it (change the keys at `chrome://extensions/shortcuts`), right-click the TabVault toolbar icon and choose **Focus this window**, or use ⋯ → **Focus this window** (or the palette) on the TabVault page for the window that page is in.

- Every tab of every other normal window gets a veil (pop-up windows, such as a sign-in or payment window opened from the page you are on, stay clear): the page blurred and dimmed, with a pill at the top, "TabVault focus is on this other window. Click to lift.", which lifts the focus everywhere. Tabs opened, loaded or moved into another window while the focus is on get the veil too; a tab moved into the focused window loses it.
- The same command in the focused window lifts the focus; in another window it moves the focus there. The toolbar icon shows a dot while the focus is on, and the TabVault page shows a bar with **Lift the focus**. The state is kept in `chrome.storage.session`, so it survives the service worker sleeping and ends when the browser closes.
- Drawing on pages needs a permission TabVault does not otherwise ask for: the first time, the TabVault page explains why ("Focus mode draws a veil over your other windows, which needs permission to touch those pages; TabVault still reads nothing from them") and Chrome asks you. Say no, or choose **Minimise the other windows instead**, and Focus mode minimises the other windows instead of veiling them (and lifting puts them back); the shortcut remembers that choice, and ⋯ → Focus this window asks again.
- Pages Chrome does not let an extension draw on (`chrome://` pages, the New Tab page, the Chrome Web Store, the PDF viewer, other extensions' pages) are skipped and counted: the TabVault page shows "N tabs could not be veiled". An unloaded tab is veiled when it loads.
- The veil reads nothing from the page and stores nothing about it; it is an overlay in a closed shadow root drawn on top, removed when the focus is lifted. A page sees only one element with a random name (made once per install) and cannot reach the pill; only a real click on the pill, or Enter or Space with the pill focused, lifts the focus, never a click a page script makes.

## Settings

Available from **Settings** in the **⋯** menu (which also holds Export, Import, Help and **About**: the version, the repository, the issue tracker and the privacy policy): the snapshot debounce (how many seconds of no tab changes before an automatic snapshot is taken) and how many snapshots to keep; whether duplicate-finding ignores the URL `#hash`; Appearance (System/Light/Dark) and density (comfortable/compact); whether URLs are shown under titles; and **"Load restored tabs only when opened (lazy)"**, which controls whether Import/Restore loads only the first tab of each restored window immediately (the rest open discarded, loading on click) or loads every restored tab right away. It's on by default. Since 1.2 also: **Icon badge** (tab count, unloaded tabs, or off), **Remember recently closed tabs** (on by default), and **Unload idle tabs** (off by default: the idle time, whether pinned tabs are spared, the "last run" line). Since 1.3 the **Idle tabs** block also holds the **rules** (first match wins: + Add rule, the inline editor with Dry run, the On switch, ↑ ↓, Delete) and **Run idle rules now**; the 1.2 site list became `never` rules on the first start of 1.3. Since 1.6: **Bookmarks** (off by default; turning it on asks Chrome for the optional `bookmarks` permission, turning it off gives it back) and how many bookmark backups to keep (5 by default, 1 to 50).

## Keyboard shortcuts

| Key | Action |
|---|---|
| `/` | Search |
| `j` `↓` / `k` `↑` | Next / previous tab |
| `←` `→` | Previous / next window |
| `Enter` | Go to the focused tab |
| `x` or `Space` | Select / unselect the focused tab |
| `g` | Group the selected tabs (Ungroup when all are grouped) |
| `d` | Find duplicates |
| `Delete` | Close selected tabs |
| `Shift+S` | Save and close the focused tab's window (asks first) |
| `1` `2` `3` | Tabs, Notes, Recently closed section (1.9) |
| `Alt+K` | Command palette |
| `Ctrl`/`Cmd`+click | Toggle a tab's selection |
| `Shift`+click | Select a range of tabs |
| `Esc` | Close a menu; otherwise clear search and selection |
| `?` | All shortcuts |
| `Alt+Shift+T` | Open TabVault (browser-level shortcut, configurable at `chrome://extensions/shortcuts`; on Windows, Linux and ChromeOS Chrome keeps this key for itself, so set one there) |
| `Alt+Shift+F` | Focus this window: veil every other window; again to lift (browser-level, configurable there too) |
| `Alt+N` | Quick note for the site you are on (browser-level, configurable there too; `Option+Shift+N` on a Mac). The **?** panel shows the key each browser-level shortcut really has |

The list lives in one place, `lib/shortcuts.js`; the page's key handler, the hint strip and the `?` panel all read it.

## Files

| Path | Purpose |
|---|---|
| `manifest.json` | Extension manifest (Manifest V3) |
| `background.js` | Service worker: opens the app page, takes snapshots, the badge, the idle-tab alarm, recently closed, save and close, handles messages from the page |
| `app/index.html` | The full-page UI (and, with `?panel=1`, the side panel layout; with `?popup=1`, the toolbar button's popup, 1.9) |
| `app/app.js` | Rendering, selection, drag-and-drop, keyboard handling |
| `app/dialogs.js` | Duplicates, export, import/restore, snapshots, compare, move to shelf, settings (with the idle rules), help and about dialogs |
| `app/theme-boot.js` | Applies an explicit Light/Dark choice before first paint |
| `app/fonts/` | IBM Plex Sans (400/500/600) and Plex Mono (500), OFL 1.1 (`LICENSE.txt`) |
| `lib/ui.js` | Header counter text, tab domain, favicon fallback colour, duplicate flags |
| `lib/shortcuts.js` | The keyboard shortcut table |
| `lib/session.js` | Builds a normalized session snapshot from `chrome.windows`/`chrome.tabGroups` |
| `lib/search.js` | Tab search/filtering |
| `lib/dedupe.js` | Duplicate-tab detection |
| `lib/snapshots.js` | Snapshot creation, comparison and rotation; the change-debounce decision |
| `lib/snapstore.js` | Snapshot storage (an index plus one key per snapshot) and the migration from 1.x |
| `lib/settings.js` | The settings defaults, shared by the page and the worker; what the toolbar button does (popup, page or panel) and the one-time 1.9 migration |
| `lib/sections.js` | The page's three sections (1.9): their names, the start section (link, then memory), the keys |
| `lib/badge.js` | The toolbar badge text |
| `lib/discard-rule.js` | Which idle tabs a run unloads or shelves (`planIdle`, first match wins), the dry run, the pattern check and its two-level suffix list |
| `lib/shelves.js` | Shelf storage (an index plus chunks of 200), shelf items, and the save-then-close executor |
| `lib/diff.js` | Compare a snapshot with now |
| `lib/saved-index.js` | The in-memory index of saved tabs the palette searches |
| `lib/recent.js` | The recently closed list |
| `lib/palette.js` | Command palette entries and ranking |
| `lib/save-close.js` | Which tabs save and close closes, and the window kept open |
| `lib/focus.js` | Focus mode: which tabs get the veil, the toggle, the minimise fallback, the page's line |
| `app/focus-veil.js` | The veil Focus mode injects into the tabs of the other windows (a blur and the lift pill) |
| `lib/notes.js` | Quick notes (1.8): the site rule, the notes list (cleaned, capped, written and read back), where the shortcut's box goes, the per-tab badge decision, grouping, search, the import merge |
| `app/quick-note.js` | The one script the quick-note shortcut injects into the page in front: it places a frame (in a closed shadow root) and reads nothing from the page |
| `app/quick-note-frame.html`, `app/quick-note-frame.js` | The box itself: a page of the extension shown in that frame, out of the page's reach; it draws and answers only when the worker confirms the shortcut opened it for that tab |
| `app/notes.js` | The page's Notes section, the note box as a dialog, the import offer |
| `lib/exporters.js` | JSON and Markdown export, import parsing and the scheme filter |
| `lib/bookmarks.js` | Bookmarks (1.6): the only removal (`moveToDeleted`, a move into Other bookmarks › Deleted; `remove` and `removeTree` are never called), save tabs as a folder, backups (chunked, read back), the HTML export, the palette index, duplicates |
| `app/bookmarks.js` | The Bookmarks dialogs: save as a bookmark folder, backups and export, duplicate bookmarks |
| `lib/restore-plan.js` | Turns a session into an ordered list of `chrome.*` restore steps |
| `icons/` | Toolbar and store icons |
| `tools/pack.js` | Builds a distributable zip (see [Publishing](#publishing)) |
| `tools/make-icons.js` | Regenerates `icons/` |
| `test/` | Unit tests for `lib/` (`npm test`) |
| `test-pages/` | Minimal static pages used only by the e2e harness |
| `e2e/` | Playwright-based end-to-end harness (see [Testing](#testing)) |

## How data is stored

Everything lives in `chrome.storage.local` (the `unlimitedStorage` permission removes the usual ~10 MB cap, since sessions with many tabs and snapshots can grow):

- **`settings`** — theme, density, whether URLs are shown, the snapshot debounce (seconds) and how many snapshots to keep, whether duplicate-finding ignores `#hash`, whether restored tabs load lazily, the badge mode, whether closed tabs are remembered, `autoDiscard` (on/off, minutes, keep pinned; the 1.2 host list is kept one release for a downgrade) and `idleRules` (pattern, idle minutes, action, shelf, on, the dry-run key). A few hundred bytes.
- **`snapIndex`** and **`snap:<id>`** (storage version 2, since 1.2) — the index lists every snapshot's metadata newest first; each snapshot's full window/tab/group session lives under its own key, so a new snapshot no longer rewrites the whole history. Automatic snapshots beyond the configured "keep" count are rotated out oldest-first; snapshots you've explicitly kept (and save-and-close snapshots) are never rotated out. Typical size is a few KB per snapshot for a normal session. A 1.x store (one `snapshots` array) is moved over once when the 1.2 worker first starts.
- **`recentlyClosed`** — the last 200 closed tabs (title, URL, favicon, window, group name, time, and the shelf when one was saved there first), newest first; a window close shares one batch id. Since 1.9 a tab of a private (incognito) window is never added.
- **`settings.actionOpens`**, **`settings.popupOffer`**, **`settings.actionVersion`** (1.9) — what the toolbar button opens (`popup`, `page` or `panel`), whether the one line offering the popup to an install from before 1.9 is still waiting (`pending`) or was answered (`done`), and that the 1.9 migration ran.
- **`shelfIndex`** and **`shelf:<id>:<n>`** (1.3) — each shelf's name and chunk count; its items (title, URL, favicon, group title and colour, time, rule) in chunks of 200, the newest last. The item count is derived from the chunks.
- **`bmBackupIndex`** and **`bmBackup:<id>:<n>`** (1.6, only with Bookmarks on) — the kept bookmark backups (newest first: time, reason, counts) and each one's whole bookmark tree as a flat list in tree order, in chunks of 500; **`bmTrash`** — for each bookmark TabVault moved into Deleted, where it came from (folder id, position, folder path, time); **`bmDeletedFolderId`** and **`bmTabVaultFolderId`** — the ids of the Deleted and TabVault folders.
- **`snoozed`** (1.7) — the snoozed tabs (title, URL, favicon, pinned, group name and colour, window, browser run, when snoozed, when to wake) and, after a wake, the new tab's id until you look at it (at most 7 days). **`settings.groupRules`** and **`settings.tidy`** hold the group rules and the tidy's settings; **`tidyState`**, **`tidyKept`** and **`tidyLog`** the weekly tidy's dates, the pages you kept (30 days) and the counts of the last 20 tidies; `chrome.storage.session` **`groupRulesLeftAlone`** the tabs you took out of a group.
- **`notes`** (1.8) — the quick notes: for each, its text, whether it is for one site or all sites, the site's host name (never a page address), the tab's title when it was written (site notes only), and when it was written and last changed. At most 500 notes of 2,000 characters. **`settings.notesBadge`** turns the per-tab count on the icon off.
- **`windowNames`** — the names you give windows, keyed by window id. The worker clears it when the browser starts, because window ids change with every browser session; the names also travel inside snapshots and exports.

A few things live elsewhere: the page keeps a copy of your Appearance choice in its own `localStorage` so the right theme paints first, and since 1.9 the section you were last in for each place (`tabvault.section.page`, `.panel`, `.popup`: `tabs`, `notes` or `recent`), and `chrome.storage.session` (cleared when the browser closes) holds the snapshot debounce timer, when the browser session started, and the idle-tab rule's last run (`autoDiscard.lastRun`). There is no server, account or sync involved (see [Privacy](#privacy)).

## Limitations

- **Incognito** — TabVault can only see and restore incognito windows if it's explicitly allowed to run in incognito (`chrome://extensions` → TabVault → **Allow in Incognito**). Without that, incognito windows are skipped on export/import.
- **Restored tabs** — with lazy loading on (the default; **Settings** → "Load restored tabs only when opened (lazy)"), restored tabs load when opened: only the first tab in each restored window loads immediately, and the rest are created discarded and load the next time you click them, to avoid restoring dozens of tabs' worth of network traffic and memory at once. Turning the option off loads every restored tab immediately instead.
- **Chrome and Edge only** — TabVault uses `chrome.tabGroups` and other Chromium-only APIs; it does not run on Firefox or Safari.
- **No history search** — TabVault only shows tabs that are currently open (and the ones it saw close). It does not search browser history; it searches bookmarks only when Bookmarks is on (1.6).
- **No bookmark restore yet** (1.6) — backups are kept and downloaded, but restoring one from TabVault comes later; Chrome can import the HTML export today.
- **Chrome 123 or later** (since 1.4) — Focus mode uses the promise form of `chrome.contextMenus`, which Chrome added in 123. The idle rule reads each tab's `lastAccessed` (Chrome 121); a tab without it is skipped, never guessed.
- **Focus mode cannot veil every page** — Chrome does not let an extension draw on its own pages, the Web Store, the PDF viewer or other extensions' pages; those tabs are counted, not veiled. Incognito windows are never veiled or minimised, even when TabVault is allowed in incognito.

## Testing

```
npm install
npm test          # unit tests for lib/ (node's built-in test runner)
npm run e2e        # end-to-end tests against a real, unpacked build of the extension
```

`npm run e2e` needs Playwright's own bundled Chromium (`npx playwright install chromium` once) — the machine's installed Chrome refuses to honor `--load-extension`. See `e2e/README.md` for how the harness is put together and a documented environment limitation around `chrome.tabs.discard()` under that Chromium build.

### Manual checks before release

A few things the automated tests can't (fully) cover, worth checking by hand in real Chrome before shipping:

- `Alt+Shift+T` (Open TabVault): Chrome keeps it for its own focus-the-toolbar shortcut on Windows, Linux and ChromeOS and gives an extension no key it uses itself (measured 2026-12-13 in Chromium 158: the command has no key at install), so set a key at `chrome://extensions/shortcuts`; the **?** panel shows which key it has.
- Restore with `file://` tabs in the exported/imported session (these need "Allow access to file URLs" in `chrome://extensions` to reopen correctly).
- The 1.3 real-install checks: Copy to clipboard from the Export dialog (no `clipboardWrite`), a shelving rule at 15 minutes on a test site (dry run, unlock, shelved with the group and closed, the active tab kept), and opening a shelved item whose group is gone (recreated with its title and colour).
- Unload idle tabs in real Chrome (turn it on at 15 minutes, wait, and confirm `zz` on the idle tabs and the "last run" line), and the side panel itself (⋯ → Open in side panel): Playwright can neither run `chrome.tabs.discard()` (below) nor drive the panel.
- The toolbar button in real Chrome (1.5): with Settings → Toolbar button opens → Side panel, one click on the icon opens the side panel in that window (and Full page puts the old click back); right-click the icon → Open TabVault in the side panel and Open TabVault in a full page both work, whatever the setting. Playwright can click neither the icon nor its menu (e2e AG calls the handlers).
- The click on a noted site in real Chrome (1.8.1): on a site with notes (the dark count on the icon) one click opens the box there with no permission prompt (the click's `activeTab` grant; the harness copy holds `<all_urls>`, so e2e NI does not prove it), in both settings of Toolbar button opens; with Side panel chosen, a site without notes still opens the panel on the first click, also after the browser sat idle for a minute (the worker asleep); on the Web Store with a note for it, the panel opens at that site's notes; the right-click menu shows the four items in order and its Quick note item opens the box; with the notes count off the click is as before.
- The popup in real Chrome (1.9; Playwright cannot click the toolbar button, so e2e PA opens `app/index.html?popup=1` as a background tab of a window and PB reads `chrome.action.getPopup`): a new install's first click opens the popup under the button at 380 by 560, the search box taking the keys at once; Esc closes it; a click on a tab row switches to it and the popup goes; Move to → New window finishes moving every ticked tab; Open in side panel opens the panel in that window from the popup; on a site with notes they are on top. The update from the store's 1.8.1: the button still opens the full page (or the panel), the page shows the one line, and Use the popup makes the next click open the popup; Keep leaves it. Popup and Side panel modes switched back and forth from Settings never leave both behaviours at once, also after a browser restart. Also: a click in popup mode right after a browser start (the first instant, before the worker has set the popup: it must open the popup, not the page); the popup in an incognito window where TabVault is allowed (no notes on top, nothing recorded as closed); the same in Microsoft Edge; a 1.8.1 side panel user after the update, with notes for the site of the tab in front: the click still opens the Quick note box; a reload within 15 seconds of a note request (the click on a noted site the page cannot take, or Open all notes): the page stays on the section chosen, and no other open page moves.
- Focus mode in real Chrome (1.4): `Alt+Shift+F` is free and bound at `chrome://extensions/shortcuts`; right-click the toolbar icon → Focus this window; Chrome's permission prompt appears after Allow, and declining it falls back to minimising; a PDF tab and a `chrome://` tab in another window are counted, not veiled.
- Quick notes in real Chrome (1.8): `Alt+N` is bound at `chrome://extensions/shortcuts` and opens the box on a normal page with no prompt (the harness copy holds `<all_urls>`, so e2e NA does not prove the `activeTab` grant); on a `chrome://` page and on the Web Store the side panel opens with the box (Playwright cannot drive the panel; ND stubs the call); a PDF tab opens the TabVault page with the box; the count on the icon reads well on a light and a dark toolbar.
- Bookmarks in real Chrome (1.6): Settings → Bookmarks on shows Chrome's prompt ("Read and change your bookmarks"); declining keeps it off; off again removes the permission (chrome://extensions → TabVault → Details lists none). The harness grants the permission at install, so the prompt itself is not covered (e2e AH).
- Lazy restore (Settings → "Load restored tabs only when opened (lazy)") in real, non-automated Chrome, since `npm run e2e`'s `chrome.tabs.discard()` coverage is limited by a Playwright/Chromium environment defect (see `e2e/README.md`).

## Privacy

Chrome shows a permission warning for this extension because of the `tabs` permission: it means TabVault can read the URL, title and favicon of every tab in every window, and open, close, move or modify them — which is exactly what a tab manager needs to do. Focus mode (1.4) adds an optional permission to touch your pages, asked for only when you first turn Focus mode on and used only to draw the veil on top of them; nothing is read from any page. Quick note (1.8) adds `activeTab`, which shows no warning: pressing its shortcut (`Alt+N` by default) lets TabVault draw its note box on the tab you are on, then and only then; the box is a frame of TabVault's own that the page's scripts cannot read, the small script that places it (the second and last thing TabVault ever puts on a page) reads nothing from the page, and a note holds only what you typed, the site's host name, the tab's title at that moment and the dates. Bookmarks (1.6) adds the optional `bookmarks` permission, asked for only when you turn Bookmarks on in Settings: TabVault then reads your bookmarks to search, list duplicates and back them up, creates folders when you save tabs, and moves bookmarks into Deleted (never deletes one), all on your computer. The popup (1.9) is TabVault's own page under its button: it needs no new permission, and showing a site's notes there puts nothing on the web page. TabVault sends nothing to any server of its own, does not include any analytics or telemetry, and does not send tab data anywhere (the only network activity is the browser fetching each tab's favicon from that tab's own site, which 1.0 did too): everything it reads and writes stays in `chrome.storage.local` on your machine (see [How data is stored](#how-data-is-stored)). Export and import are manual, local file operations you initiate.

## License

TabVault is open source under the [MIT License](LICENSE).

The bundled IBM Plex Sans and Plex Mono fonts (`app/fonts/`) keep their own licence, the SIL Open Font License 1.1 (`app/fonts/LICENSE.txt`).

## Publishing

```
npm run pack
```

Writes `dist/tabvault-<version>.zip`, containing exactly the runtime files needed to load the extension (`manifest.json`, `background.js`, `app/`, `lib/`, `icons/` — no docs, tests or tooling), built by a small dependency-free zip writer in `tools/pack.js`.
