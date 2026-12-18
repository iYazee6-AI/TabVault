# TabVault Privacy Policy

Effective date: 2026-12-18

TabVault is a browser extension that shows every window and tab you have open
in one page, and keeps local snapshots of your session so you can get it back.
This policy explains what the extension stores, where, and what it never does.

## What TabVault stores

TabVault stores, on your device only:

- **Your session** — for every open window: its type, position and size,
  whether it is incognito, and for every tab in it the title, URL, favicon
  address, position, pinned state, muted state, and which tab group it belongs
  to. For every tab group: its name, colour, and whether it is collapsed.
- **Snapshots** — past copies of exactly that session data, taken
  automatically after your tabs stop changing for a while, on browser startup,
  and whenever you click **Snapshot now**. Each snapshot records the time it
  was taken and why.
- **Recently closed tabs** — the title, URL, favicon address, window and
  group name of each tab you close while TabVault is installed (and, for a
  tab saved to a shelf before it closed, that shelf's name), kept only in
  your browser's local extension storage, at most the last 200, cleared with
  the **Clear** button, and not recorded at all when you turn off **Remember
  recently closed tabs** in Settings. Since 1.9 a tab of a private
  (incognito) window is never recorded here. Tabs of a private window that
  versions 1.2 to 1.8.1 recorded carry no mark that says so, so they stay in
  the list until they are pushed out by newer ones or you press **Clear**.
- **Shelves** — for each shelf you create: its name, and for every tab you
  or one of your idle rules saved to it, the tab's title, URL, favicon
  address, the name and colour of its tab group, the time it was saved and
  which rule saved it. Kept only in your browser's local extension storage
  until you remove the tab or delete the shelf; never rotated out.
- **Your settings** — appearance (theme), density, whether URLs are shown under titles, the
  snapshot debounce in seconds, how many snapshots to keep, whether duplicate
  finding ignores the URL `#hash`, whether restored tabs load lazily, what the
  icon badge counts, whether the icon shows a site's notes count, what the
  toolbar button opens (the popup, the full page or the side panel) and,
  for an install from before 1.9, whether you have answered the one line
  that offers the popup, and a version number (actionVersion) that says
  this choice has been set up once, the idle-tab setting (on or off, the idle time, whether
  pinned tabs are spared) and your idle rules (for each: the site pattern you
  typed, the idle time, the action — unload, shelve to a named shelf, or
  never — whether it is on, and whether its dry run was shown).
- **Snoozed tabs** (1.7, only the tabs you snooze) — for each: its title,
  address, favicon address, whether it was pinned, its group's name and
  colour, the window it was in, when you snoozed it and when it should open
  again. Kept in your browser's local extension storage until it opens again;
  after that the entry keeps the new tab's number until you look at that tab,
  for at most 7 days, so the weekly tidy can show the ones you have not
  looked at. Cancel forgets a snooze.
- **Group rules** (1.7, only the rules you write) — for each: the site you
  typed, the optional title word, the group name and colour, and whether it
  is on, inside your settings. While the browser is open, TabVault also
  remembers which tabs you took out of a group and their site's host name
  (in `chrome.storage.session`, which the browser clears when it closes), so
  a rule leaves them alone.
- **The weekly tidy** (1.7) — when the last tidy was and when the next one
  became due; the addresses of the pages you chose to Keep (left out of the
  tidy for 30 days); and for the last 20 tidies only counts (how many tabs
  were closed, snoozed, kept or ungrouped). The tabs you close from the tidy
  go onto a shelf, as described under Shelves.
- **Bookmark backups and the Deleted list** (1.6, only when you turn
  Bookmarks on in Settings) — when you click **Back up now**, and by itself
  before TabVault changes more than 10 bookmarks at once, a copy of your
  whole bookmark tree (every folder and bookmark: title, address, position
  and the dates Chrome keeps) is stored in your browser's local extension
  storage; the last 5 are kept (Settings sets how many), the older ones are
  deleted. For each bookmark TabVault moves into the Deleted folder, it keeps
  where it came from (its folder and position) so it can be put back. The
  ids of the Deleted and TabVault folders are kept too.
- **Quick notes** (1.8, only the notes you write) — for each note: the text
  you typed into TabVault's note box; whether it is for one site or for all
  sites; for a site note the site's host name (for example `github.com`,
  never the address of the page) and, when you wrote it from that site, the
  title of the tab at that moment; and when it was written and last changed. Kept in your
  browser's local extension storage until you delete the note; at most 500
  notes. They are also written into the JSON export of your session, when
  you make one.
- **Window names** — any names you type for your windows. They are kept until
  the browser next starts and are also saved inside snapshots and exports.

Tab titles and URLs can contain personal information, because they are
whatever the pages you have open happen to be.

## What TabVault does not store

- TabVault never reads the **content** of any web page. It can see the
  address, title and favicon of a tab, and nothing inside it.
- Two features put something of TabVault's on a page: Focus mode's veil and
  Quick note's frame, described next. Each is put there by one small script
  from inside the extension, and neither script reads anything from the
  page. Nothing else in TabVault touches a page.
- **Quick note** (1.8, only when you press its shortcut, Alt+N by
  default; since 1.8.1 also when you click the TabVault toolbar button on a
  site you wrote notes for, or choose "Quick note for this site" in the
  button's right-click menu) shows a small box at the top right of the page
  you are on, so you can type a note. Your key press or click is what lets
  TabVault do that, on that one tab, through Chrome's `activeTab`
  permission; it happens at no other time and on no other tab. What is put on the page is a small script
  from inside the extension that does one thing: it places a frame. It reads
  nothing from the page: not its text, its forms, what you selected, its
  cookies or its address. The box itself is a page of TabVault shown inside
  that frame; it is not part of the web page. The notes it shows (the ones
  you wrote for that site and for all sites) and what you type stay in
  TabVault's frame. In our tests the page's own scripts could not read what
  is in the frame, did not receive the keys typed in it, got nothing from
  the browser's text selection when a note in it was selected, and had no
  way to send it a message. What the page can still do: notice that
  something was added to it and how large it is, and cover, move, hide or
  remove it, as a page can do with anything shown on top of it. It cannot
  make the box save, change or delete anything: the box can only save what
  you type, and TabVault answers a box only when your key press or click
  opened it on that tab a moment before, so a copy of the frame that a page loads by
  itself stays empty and is told nothing. While a box is open TabVault keeps
  a one-time code for that tab in `chrome.storage.session`. In the Chrome
  version we tested, a page could not load the frame by its fixed address,
  so it could not use it to find out whether TabVault is installed; in an
  older Chrome it may be able to learn that much, and nothing more. The box
  sends TabVault only what you type into it, whether the note is for this
  site or all sites, your click on "Open all notes" or "Open TabVault", and
  that it should close; if the box never appears, the small script tells
  TabVault so (with the same one-time code and nothing from the page), and
  TabVault opens at that site's notes instead; TabVault takes the site's name and the tab's title from
  Chrome's tab list, as it does for every tab. To show how many notes a
  site has, TabVault looks only at the address of each tab, which it
  already sees. Where Chrome does not allow the box (its own pages, the Web
  Store, the PDF viewer), nothing is put on the page: the box opens in
  TabVault's side panel or on its own page. The shortcut does nothing in an
  incognito window. When the toolbar button opens TabVault's popup (1.9),
  a click on a site with notes shows them inside that popup, which is
  TabVault's own page: nothing is put on the web page for it, and the popup
  reads only the tab's address and title, as the TabVault page does.
- **Focus mode** (1.4, only when you turn it on) draws a veil, a blurred
  overlay with a "Click to lift" pill, on top of the tabs in your other
  windows. For that it asks you, the first time, for Chrome's optional
  permission to access your pages; if you decline, it minimises your other
  windows instead and never touches a page. The veil reads nothing from the
  page, stores nothing about it and sends nothing anywhere; its only message
  is the lift request to TabVault itself. Focus mode never touches an
  incognito window: no veil, and the fallback never minimises one. While Focus mode is on, TabVault
  keeps in `chrome.storage.session` which window is focused, the ids of the
  tabs it could not veil, and, for the minimise fallback, which windows it
  minimised and their earlier state; the browser clears it when it closes.
  If you chose the minimise fallback, that choice is kept in
  `chrome.storage.local`. You can withdraw the permission at any time at
  `chrome://extensions` → TabVault → Site access.
- It never captures what you type into a web page, your cookies, your
  passwords, or your browsing history (the only typing it keeps is what you
  type into its own boxes: a quick note, a name, a rule), and it reads your
  bookmarks only while **Bookmarks** is on
  (1.6): to search them, find duplicates, back them up and export them, all
  in the page or the extension's own storage on your device. It changes them
  only when you ask: saving tabs creates a folder, and removing a bookmark
  moves it into the Deleted folder in Other bookmarks; TabVault never deletes
  a bookmark. Only tabs that are open right now, the
  snapshots you have kept, the shelves, and the recently closed list above are
  recorded.
- It has no account, no login, and no identifier for you.
- **Unload idle tabs and the idle rules** (off until you turn them on) read
  only the tab details Chrome already gives a tab manager (when each tab was
  last used, whether it is active, playing sound or pinned, its group's name
  and its site's host name). A run keeps none of them for unloading: it
  records only when it last ran and how many tabs it unloaded, shelved, could
  not handle or left for the next run, in `chrome.storage.session`, which
  the browser clears when it closes. A shelving rule stores, on the shelf you
  chose, the title, address and favicon address of each tab it files there
  (see Shelves above), and only then closes the tab. It never reads a page
  and sends nothing anywhere. Nothing is closed unless a rule you wrote says
  so: a shelving rule stays off until you have run its dry run and turned it
  on. An unloaded tab keeps its address and title in its window.
- **Saved-tab search** in the command palette builds its index of your
  snapshots, shelves and recently closed tabs (and, with Bookmarks on, your
  bookmarks) in the page's memory while the page is open, and stores nothing.

## Where the data is kept

All data is stored only on your device, in the browser's extension storage
(`chrome.storage.local`, which also holds your window names until the browser
next starts; `chrome.storage.session`, which the browser clears when it
closes, for short-lived values: the snapshot debounce timer, when the browser
session started, and when the idle-tab rule last ran and how many tabs it
unloaded; and the
extension page's own `localStorage`, for a copy of your Appearance choice
and, since 1.9, which of the page's three sections (Tabs, Notes, Recently
closed) you were last in, one for the page, one for the side panel and one
for the popup).
TabVault has no
server. It sends nothing to any server of its own, contains no analytics or
telemetry, and never transmits, syncs, sells or shares your data with anyone,
including the developer. The only network activity is the browser fetching
each tab's favicon from that tab's own site to show it in the list, which
version 1.0 did too.

**Back up now** and **Export as HTML** in the Bookmarks dialog (1.6) write a
file of your bookmarks to your download location, the same way.

If you use **Export**, a JSON or Markdown file containing the session,
selection, snapshot or shelf you chose is written to the download location
you pick, or the same text is put on your clipboard when you click **Copy to
clipboard**. The JSON file of your session also holds your group rules and
your quick notes. That file is yours and under your control. **Import** reads a
file you select, or text you paste, and nothing else; links that are not web
pages are skipped.

## How long the data is kept

- The current session is not "kept" at all: it is read from the browser every
  time you open the page.
- Automatic snapshots beyond the number you choose in Settings (20 by default)
  are deleted oldest first. Snapshots you mark **Keep** are never rotated out.
- Shelves are kept until you remove a tab from them or delete the shelf.
- Quick notes are kept until you delete them (**Delete** on a note in the
  Notes section; **Undo** brings it back for ten seconds).
- You can delete data at any time: **Delete** on a snapshot removes that
  snapshot, × or **Open and remove** on a shelved tab removes it, **Delete**
  on a shelf removes the shelf, and uninstalling the extension removes all of
  its storage.

## Permissions

- **tabs**: to list every window and tab with its title, URL and favicon, and
  to move, pin, unpin, unload, focus and close tabs when you ask, and to
  close the tabs a shelving rule you wrote has saved to its shelf. This is what
  produces Chrome's "Read your browsing history" warning at install: it refers
  to the tabs you have open, which is the whole point of a tab manager.
- **tabGroups**: to show your native tab groups, and to create, rename,
  recolour, collapse and restore them.
- **storage**: to save your snapshots and settings on your device.
- **unlimitedStorage**: to lift the usual few-megabyte cap on extension
  storage, so a large session history does not silently start failing to save.
- **alarms**: to run the debounce timer that takes an automatic snapshot after
  your tabs have stopped changing. A Manifest V3 service worker cannot hold a
  timer on its own, so this is how the delay is measured. A second alarm,
  every 5 minutes, refreshes the tab count on the icon and runs your idle
  rules: only if you turned on **Unload idle tabs** or wrote a rule, it
  unloads tabs idle past your threshold, and a shelving rule you dry-ran and
  turned on saves the idle tabs of its site to your shelf and then closes
  them. Nothing is closed unless a rule you wrote says so. Since 1.7 alarms
  also open your snoozed tabs again at the time you picked, and mark the
  weekly tidy as ready.
- **notifications** (optional, 1.7): asked for only when you turn on "Also
  tell me with a notification" in the Tidy view, and given back when you turn
  it off. With it TabVault shows one notification a week, "Your weekly tidy
  is ready", which names no tab. Without it the tidy waits quietly as a bar on
  the TabVault page.
- **sidePanel**: to show the same TabVault page in Chrome's side panel when
  you open it there. It grants no access to any website.
- **activeTab** (1.8): lets TabVault place the quick-note frame on the one
  tab you are on, at the moment you press the Quick note shortcut, click the
  toolbar button on a site with notes, or choose "Quick note for this site"
  in its right-click menu (1.8.1), and at no other time. It shows no warning at install and gives no standing access to
  any website; the access ends when that tab goes to another site or closes.
- **scripting**: the means by which the two packaged scripts above are put
  on a page: the one that places Quick note's frame, on the shortcut, the
  toolbar click on a site with notes or the menu item (under `activeTab`), and Focus mode's veil (only after you grant Focus mode's
  optional permission). It reaches no page by itself.
- **contextMenus**: four items in the right-click menu of TabVault's own
  toolbar icon (open the full page, open the side panel, Quick note for this
  site, Focus mode). It
  adds nothing to any web page's menu.
- **bookmarks** (optional, 1.6): asked for only when you turn **Bookmarks** on
  in Settings, and given back when you turn it off. With it TabVault reads
  your bookmarks (to search them, list duplicates, back them up and export
  them), creates a folder when you save tabs as bookmarks, and moves the
  bookmarks you remove into the Deleted folder. It never deletes a bookmark
  and sends nothing anywhere. Chrome shows it as "Read and change your
  bookmarks".

TabVault requests no access to websites at install (no required host
permissions). `activeTab` is not such an access: it works only on the tab
you are on, only when you press the Quick note shortcut, click the toolbar
button on a site with notes, or choose the menu's Quick note item. Its optional
permissions, access to your pages for Focus mode, `bookmarks` and
`notifications`, are asked for only when you turn on the feature that needs
them, and can be withdrawn at `chrome://extensions`.

## Incognito

TabVault can only see incognito windows if you explicitly allow it to run in
incognito at `chrome://extensions`. If you do not, incognito windows are
skipped entirely. If you do, incognito tabs are listed in the page and
included in snapshots that are stored locally, like any other tab, with
these exceptions, even when TabVault is allowed there: Focus mode never
touches an incognito window (no veil is drawn on an incognito page and the
minimise fallback never minimises an incognito window); snooze and the
weekly tidy skip incognito tabs entirely, so nothing of one is stored in the
snoozed list or in anything the tidy keeps or closes into the vault; and
group rules and idle rules never move, unload or close an incognito tab; and
the Quick note shortcut does nothing in an incognito window: no box is
drawn, no note is stored, and no notes count is shown on its tabs; and,
since 1.9, a tab you close in an incognito window is not added to
Recently closed, and the popup shows no notes for it.

## Children

TabVault is not directed at children and does not knowingly collect
information from children.

## Changes

If this policy changes, the new version will be published at the same address
with an updated effective date.

## Contact

Questions about this policy: iyazee6+store@gmail.com
