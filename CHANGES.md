# Changes

TabVault's releases, newest first, written for the person who uses it. The
decision log with the details is `docs/HISTORY.md`.

## 1.9.0 — 2026-12-18 "Popup and sections"

The TabVault button can now open a small popup right under it, and the
TabVault page is split into three sections: Tabs, Notes and Recently closed.

- **A popup under the button.** Click the TabVault button and a small window
  opens under it with the search box ready: type, and your open tabs are
  filtered as you type. The tabs of the window you are in come first; your
  other windows are folded below (click one to open it). Arrows move, Enter
  goes to the tab (and its window), Esc closes the popup. Tick a few tabs
  and a small bar offers Move to, Group, Discard and Close, the same actions
  as on the page. "Open TabVault" and "Open in side panel" are always at the
  bottom.
- **Your notes are in the popup.** On a site you wrote notes for, the popup
  shows that site's notes at the top, with a field to add one more (Enter
  saves). Nothing is put on the web page for this.
- **If you already had TabVault, nothing changes by itself.** Your button
  keeps doing what it did (the full page, or the side panel if you chose
  it). The TabVault page shows one line, "New in 1.9: the TabVault button
  can open a small popup under it", with **Use the popup** and **Keep the
  full page** (or **Keep the side panel**). You can change it any time in
  Settings, Toolbar button opens: Popup, Full page or Side panel. A new
  install starts with the popup.
- **Three sections on the page.** Under the search box: **Tabs** (your
  windows, as before, with Shelves and Snoozed below them), **Notes** (all
  your quick notes, which used to be at the bottom of the page) and
  **Recently closed** (the closed tabs, which used to be folded under the
  windows). Each shows its count, and while you search, how many match
  ("Notes 2 of 9"). Press **1**, **2** or **3** to switch. The page, the side
  panel and the popup each remember the section you were in last. The
  search box searches the section you are in.
- **Recently closed, in full.** The section lists every closed tab TabVault
  remembers (the last 200), with Reopen, Reopen all for a closed window, and
  Clear. If remembering is off in Settings, it says so and offers **Turn
  on**.
- **Private windows: a change you should know.** Tabs you close in a private
  (incognito) window are no longer kept in Recently closed. Private tabs
  that earlier versions kept are still in the list until newer ones push
  them out or you press Clear (TabVault cannot tell them apart).
- Everything else is where it was: Find duplicates, Snapshots and the ⋯ menu
  (Export, Import, Settings and the rest), and the command palette (Alt+K).
- **Good to know.** The popup is for quick work. Things that open a dialog
  of the browser or a second window (Import, Settings, bookmarks, Focus
  mode) are in the full page; "Open TabVault" is one click away. In the
  popup, Esc closes it rather than clearing the search.

## 1.8.1 — 2026-12-16 "Quick note's key, and the click"

A fix: the Quick note shortcut now has a key that works, and it is shorter.
And a click on the TabVault button now opens your notes on a site that has
some.

- **Click the TabVault button on a site with notes and the notes open.**
  When the button shows the dark notes count for the tab you are on, one
  click opens the Quick note box on that page, the same box as Alt+N: your
  notes for the site are listed and you can type the next one straight
  away. The box now has an **Open TabVault** button, so the TabVault page is
  one click further. On a site without notes the click does what it always
  did (the full page, or the side panel if you chose that in Settings).
- **Where the page cannot take the box** (a page still loading, the Chrome
  Web Store), the click opens TabVault (the full page, or the side panel if
  you chose it) with the Notes section open and showing only that site's
  notes. A chip "Only <site>" shows every note again.
- **Point at the button** to see what the click does: "2 notes for this site
  (github.com): click to open them" on a site with notes, "Open TabVault"
  (or "Open TabVault side panel") elsewhere.
- **The button's right-click menu**, in this order: Open TabVault in a full
  page, Open TabVault in the side panel, Quick note for this site, Focus
  this window. So every place stays one right-click away, whatever the click
  does.
- **Turning off** "Show notes count on the icon" in Settings
  turns all of this off: the click is exactly what it was before.
- **Never a click that does nothing.** If the box cannot appear on a page
  (it has not drawn within 8 seconds), TabVault opens at that site's notes
  instead; this also covers Alt+N. In a private (incognito) window, where
  Quick note keeps nothing, the menu's "Quick note for this site" opens the
  TabVault page.
- **Good to know.** With "Toolbar button opens: Side panel" and two windows,
  a click in the very instant you switch windows can still follow the tab
  you came from: the side panel opens where the box was meant, or (rarely,
  right after Chrome had TabVault asleep) the full page opens where the
  panel was meant. A second click does the right thing.

- **Quick note is now Alt+N** (N for note). 1.8.0 asked Chrome for
  Alt+Shift+N, but Chrome on Windows and Linux keeps that key for its own
  split view, and Chrome never gives an extension a key it uses itself. So
  the shortcut had no key at all, and pressing it opened split view. Alt+N
  is not used by Chrome on Windows, Linux or ChromeOS (checked 2026-12-13).
  On a Mac the key stays Option+Shift+N: Option+N is the Mac keyboard's own
  key for typing ñ. Option+Shift+N is free in Chrome for Mac (not yet tried
  on a Mac); Chrome's Mac list puts split view on Command+Option+N.
- **If you already have 1.8.0** the update gives Quick note the new key by
  itself when it had none or still had the old default (checked with a
  local copy; a store update is on the checklist). A key you chose
  yourself is kept. If another extension already holds Alt+N, Quick note
  stays without a key: set one at `chrome://extensions/shortcuts`.
- **TabVault shows the key you really have.** The shortcuts panel (?), the
  ⋯ menu and the palette read each browser shortcut from Chrome instead of
  printing one from memory. When a shortcut has no key they say so and name
  the page where you set it, and the Notes section has a one-line reminder
  with a button that opens that page.
- **Good to know.** While Alt+N belongs to Quick note, a web page that uses
  Alt+N for something of its own no longer receives it (Option+Shift+N on a
  Mac, including the character it types). If that gets in
  your way, pick another key at `chrome://extensions/shortcuts`.
- **Found on the way, not changed.** Alt+Shift+T (Open TabVault) is Chrome's
  own "focus the toolbar" key on Windows, Linux and ChromeOS, so that
  shortcut has no key there until you set one; the shortcuts panel now says
  so. Alt+Shift+F (Focus mode) is free in Chrome's lists for every platform.

## 1.8.0 — 2026-12-11 "Quick note"

A place to leave yourself a note about a site, without leaving the page.

- **Quick note.** Press **Alt+Shift+N** (Alt+N since 1.8.1, see above) on any web page: a small box opens
  at the top right. Type, press Enter, done. The note is kept for that
  whole site (for example everything on github.com); the switch beside
  Save keeps it for **All sites** instead (Tab, then Space). Shift+Enter
  starts a new line, Esc closes the box.
- **It is there when you come back.** On a site that has notes, the
  TabVault icon shows how many, on a dark plate with amber digits so you
  can tell it from the tab count; point at it and it says "2 notes for
  github.com". Press the shortcut again and the box lists them above the
  text area, newest first, with your all-sites notes under their own
  heading. Every other tab keeps the badge it had. One switch in Settings
  turns the notes count off.
- **Notes on the TabVault page.** A new **Notes** section under Snoozed,
  grouped by site with All sites first: Open site, Edit, Delete (with
  Undo for ten seconds). The search box now finds notes too, by their text
  or their site. **New note** is in the section and in the ⋯ menu.
- **On pages Chrome protects** (its settings pages, the Web Store) or a
  page still loading, the box opens in the side panel instead; if the page
  refuses it (a PDF), TabVault opens its own page with the box ready.
- **Backed up with the rest.** The JSON export of this session carries your
  notes, and Import offers to add the ones you do not have yet.
- **What it touches.** The shortcut is the only thing that puts the box on
  a page. The box is a small frame of TabVault's own laid over the page,
  not a part of the page: the page's scripts cannot read your notes or what
  you type in it, and the little script that places it reads nothing from
  the page. (A page can still cover or hide the box, as it can anything
  shown over it.) A note holds what you typed,
  the site's name, the page's title when you wrote it, and the dates;
  never the page's address or anything on the page. No install warning: the
  new permission (`activeTab`) only lets TabVault draw the box on the tab
  you pressed the shortcut on. Nothing in private (incognito) windows.
- Limits: 2,000 characters a note, 500 notes.
- Fixed on the way: on a busy computer, a tab restored "unloaded" (from
  Import, a snapshot, a shelf, a bookmark folder or the palette) could come
  back as an empty tab with no address. TabVault now waits until the tab has
  its address before unloading it; a tab that is slow to get one is simply
  left loading.

Not in this version: notes for one exact page, reminders, tags, sync
between devices, a note pinned on the page, notes shown without the
shortcut.

## 1.7.0 — 2026-11-19 "Tidy"

Three ways for the browser to tidy itself, and nothing is ever lost.

- **Snooze a tab.** Select tabs and press Snooze (or the ⏾ on a group, or
  the palette): later, in 3 hours; tomorrow morning; next week; or a date
  and time you pick. The tabs close now and open again by themselves at
  that time, in their window if it is still open (else in a new one), with
  their group and pin. Until then they wait under **Snoozed**, below your
  windows, with Wake now, Reschedule and Cancel. A snooze survives a
  browser restart: if the time passed while Chrome was closed, the tab
  opens the next time Chrome starts. Snoozed tabs show up in the Alt+K
  search too.
- **Group rules.** ⋯ → Group rules: "pages of github.com go into the group
  Code, blue". New tabs, and tabs that go to a matching site, join that
  group by themselves. A rule never moves a pinned tab or a tab already in
  a group, and if you take a tab out of a group, TabVault leaves it alone
  until it goes to another site. "Run rules on open tabs now" shows what
  would move first, and Undo puts it all back. No rules, nothing happens.
  The rules travel inside the JSON export, and Import offers to add them.
- **Weekly tidy.** Once a week a quiet bar on the TabVault page says your
  tidy is ready (no pop-up; a notification only if you turn it on). The
  Tidy view lists tabs you have not visited for 14 days (you choose),
  duplicates, groups with one tab, and snoozed tabs that came back and you
  have not looked at. Tick what you are done with: **Close into the vault**
  puts them on a shelf named "Tidy" and the date, and **Restore** brings
  them back in one click; **Keep** leaves a page out of the tidy for 30
  days. The last line says what you tidied this week.
- One new permission, and only if you ask for it: turning on the tidy
  notification makes Chrome ask once. Nothing else changes in what
  TabVault may do; everything stays on your computer.

## 1.6.0 — 2026-11-17

- **Bookmarks, when you want them.** Settings, Bookmarks: turn it on and
  Chrome asks once to let TabVault read and change your bookmarks. Off (the
  default), TabVault never looks at them; turn it off again and the access is
  given back.
- **Find bookmarks in the palette.** Alt+K now also finds your bookmarks by
  title or address, marked with a star and their folder; type `b:` first for
  bookmarks only. Enter opens one, Shift+Enter in a new window. A folder opens
  as a window of its pages (it asks first above 50).
- **Save tabs as a bookmark folder.** The ☆ on a window card or a group, the
  Bookmark button for the selected tabs or a shelf: name the folder and it
  lands in Other bookmarks › TabVault.
- **Delete never deletes.** Removing a bookmark from TabVault (the × beside it
  in the palette, or Find duplicate bookmarks) moves it into a folder called
  Deleted in Other bookmarks, made when missing, and TabVault remembers where
  it was. Emptying Deleted is yours to do, in Chrome's bookmark manager.
- **Back up your bookmarks.** Bookmarks dialog (⋯ → Bookmarks): Back up now
  downloads every bookmark with its folders, order and dates, and TabVault
  keeps the last 5 copies itself (Settings sets how many). A copy is also
  taken by itself before any change to more than 10 bookmarks. Export as HTML
  gives the standard file every browser imports. Restoring from a backup
  comes in a later version.
- Everything stays on your computer; nothing is sent anywhere.

## 1.5.0 — 2026-11-17

- **The toolbar button can open the side panel.** Settings, "Toolbar button
  opens": Full page (as before, and still the default) or Side panel. With
  Side panel, one click on the TabVault icon opens TabVault beside the page
  you are on.
- **Both, whatever you pick.** Right-click the TabVault icon: "Open in side
  panel" and "Open full page" sit above "Focus this window". Alt+Shift+T
  still opens the full page.
- No new permission and no question at the update.

## 1.4.1 — 2026-11-09

- **The command palette opens again right after a command.** Running a
  command from the Alt+K palette (Snapshot now, for one) and pressing Alt+K
  at once could do nothing: the closed palette kept the keyboard and
  swallowed the keys. It now lets go as it closes.

## 1.4.0 — 2026-11-09

- **Focus mode.** Two windows open and you want to work in one: press
  Alt+Shift+F (or right-click the TabVault icon, Focus this window) and every
  other window is blurred and dimmed, with a pill on top: "Click to lift".
  The same keys lift it again; pressing them in another window moves the
  focus there. New tabs in the other windows are veiled too, the icon shows a
  dot while it is on, and the TabVault page shows a bar with Lift the focus.
- **One question the first time.** Drawing the veil needs Chrome's permission
  to touch your pages, asked once on the TabVault page; TabVault still reads
  nothing from them. Say no and Focus mode minimises the other windows
  instead. Pages Chrome keeps to itself (its own pages, the Web Store, PDFs)
  are not veiled; the page tells you how many.
- **Chrome 123 or later.** TabVault 1.4 needs Chrome (or Edge) 123 or newer, up
  from 120: Focus mode's toolbar menu uses a feature Chrome added in 123. A
  browser older than that keeps 1.3.0.
- **Behind the scenes.** The build tools were brought up to date (ESLint 10,
  Playwright 1.65 and the GitHub Actions steps), and every push now runs the
  lint, the tests and the package build on GitHub.

## 1.3.0 — 2026-11-08

- Shelf: idle rules per site (unload, shelve, never), shelves, compare a
  snapshot with now, search everything you saved, Markdown export and import.
