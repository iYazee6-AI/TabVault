# TabVault: what to upload next

Written 2026-11-19 for the owner. The store shows **1.4.1.4**. 1.5.0 and 1.6.0 are tagged and zipped but were never uploaded; 1.7.0 "Tidy" is built on branch `feat/tidy-1.7` and waits for Naqid's review and its tag.

## 1.8.1 "Quick note" with a key that works (added 2026-12-13; built on `fix/quick-note-shortcut`, not reviewed, not tagged)

1.8.1 replaces 1.8.0 as the zip to upload (it holds everything below). 1.8.0's shortcut, Alt+Shift+N, is Chrome's own split-view key on Windows and Linux, and Chrome gives an extension no key it uses itself, so Quick note had no key at all. The key is now **Alt+N** (Option+Shift+N on a Mac). Someone who already has 1.8.0 gets the new key by the update itself, unless they chose a key of their own or another extension holds Alt+N; the place to see or set it is `chrome://extensions/shortcuts`, and TabVault's ? panel shows the key Chrome really gave. Like 1.8.0 it adds one required permission, `activeTab`, which shows **no warning**: nothing is asked at install or at the update. Since 2026-12-16 1.8.1 also has the toolbar click: on a site with notes (the dark count on the icon) a click opens the Quick note box there, and the right-click menu reads Open TabVault in a full page, Open TabVault in the side panel, Quick note for this site, Focus this window. What to paste is in sections 19 and 20 of `docs/store/listing.md` (the click rewords several boxes: paste them again). Twelve more lines to tick in real Chrome first, and one (18) in two parts, the second after the store has published:

11. [ ] `chrome://extensions/shortcuts`: "Quick note for the site you are on" is bound to Alt+N.
12. [ ] On a normal web page press Alt+N: the box opens at the top right with no prompt, and split view does not open. Type a note, Enter: it closes. The TabVault icon on that tab now shows 1 on a dark plate; another site's tab still shows the tab count. Point at the icon: "1 note for this site (<site>): click to open it".
13. [ ] Press Alt+N again on that site: the note is listed above the text area. Tab, Space, type, Enter: a note for all sites. On another site the shortcut shows it under "1 note for all sites".
14. [ ] On `chrome://extensions` and on the Chrome Web Store press Alt+N: the side panel opens with the note box. On a PDF tab: the TabVault page opens in a new tab with the box.
15. [ ] TabVault page: the Notes section lists them by site; Edit, Delete then Undo, the search box finds a note. ⋯, Export, Download JSON; ⋯, Import that file, press Add notes: "Every note in this file is already there". About shows 1.8.1.
16. [ ] Switch the keyboard layout to Arabic and press Alt and the N key on a web page: the box still opens.
17. [ ] TabVault page, press ?: the Quick note row shows Alt+N; the Open TabVault row says it has no key and names `chrome://extensions/shortcuts` (Chrome keeps Alt+Shift+T for itself on Windows). Give it a key there if you want one, come back: the row shows it.
18. [ ] The update. Before the upload: load the unpacked 1.8.0 folder; `chrome://extensions/shortcuts` shows Quick note with no key. Replace the folder's files with 1.8.1 and press Reload: Quick note now reads Alt+N. After the store publishes 1.8.1: one Chrome that had the store's 1.8.0 updates and shows Alt+N there (until then the update is checked with a local copy only).
19. [ ] The click. On a site with a note (the dark count) click the TabVault icon: the box opens there with no prompt and lists the note; its Open TabVault button brings the TabVault page. On a site with no notes the click opens the TabVault page as before.
20. [ ] Settings, Toolbar button opens, Side panel, Save. On a site with notes the click opens the box; on a site without notes it opens the side panel, also on the first click after a minute of leaving Chrome alone, and in a second window. Set it back to Full page.
21. [ ] On the Chrome Web Store, write a note for it (Alt+N), then click the icon there: the TabVault page (or the side panel, with that setting) opens with Notes showing only that site and a chip "Only chromewebstore.google.com". On a PDF tab whose site has a note: the same in the TabVault page.
22. [ ] Right-click the icon: Open TabVault in a full page, Open TabVault in the side panel, Quick note for this site, Focus this window, in that order, each one working. Settings, turn off "Show notes count on the icon": the click on a noted site opens the TabVault page again and the tooltip reads "Open TabVault".
23. [ ] Side panel setting, two windows (one on a site with notes, one without): switch windows and click right away, a few times. Known and accepted: a click in that same instant may follow the window you came from (the panel instead of the box, or rarely the full page instead of the panel); a second click is right. In an incognito window, right-click the icon, Quick note for this site: the TabVault page opens.

## Which zip

Upload **only the newest**, once you have tried it: `dist/tabvault-1.7.0.zip` (rebuilt from the `v1.7.0` tag after the review; check its SHA-256 against the listing, section 18). It already holds everything in 1.5.0 (the toolbar button can open the side panel) and 1.6.0 (bookmarks). Every upload is a review round of its own, so three uploads would mean three waits; one upload means one. Skip the 1.5.0 and 1.6.0 zips.

What changes for people who have 1.4.1: nothing is asked at the update. The two new permissions, `bookmarks` and `notifications`, are optional: Chrome asks only when someone turns on Bookmarks or the tidy notification.

What to paste: section 18 of `docs/store/listing.md` says which boxes change (the description with its NEW IN 1.7 block, the single purpose, five permission rows, the Web history row, and five screenshots: 01, 07, 08, 09, 02).

## Ten minutes in real Chrome before you upload

Load the unzipped 1.7.0 folder at `chrome://extensions` (Developer mode, Load unpacked) in a Chrome profile you can play in. Tick each line:

1. [ ] Click the TabVault toolbar button: the full page opens. Settings, Toolbar button opens, Side panel, Save; click it again: the side panel opens. Right-click the button: "Open in side panel" and "Open full page" both work (named "Open TabVault in the side panel" and "Open TabVault in a full page" since 1.8.1). Set it back to Full page.
2. [ ] Settings, Bookmarks, tick it: Chrome asks "Read and change your bookmarks"; Allow. Alt+K, type `b:` and a word: your bookmarks show. Untick Bookmarks: at `chrome://extensions`, TabVault, Details, the bookmarks permission is gone.
3. [ ] Select a tab, press Snooze, pick a date and time two minutes ahead, Snooze until then. The tab closes and is listed under Snoozed (below your windows). Wait: it opens again in its window.
4. [ ] Snooze another tab two minutes ahead and quit Chrome completely. Start Chrome again after the two minutes: the tab opens again by itself, and Snoozed is empty.
5. [ ] Snooze a whole group (the ⏾ on its header), then Wake now on each row: the tabs come back in a group of the same name and colour.
6. [ ] ⋯, Group rules, Add a rule: a site you use (for example `github.com`), group "Code", Save. Open a page of that site: it joins "Code".
7. [ ] Drag that tab out of the "Code" group in Chrome's own tab strip: it stays out. Click a link to another page of the same site: still out. Go to a different site and back: it joins "Code" again.
8. [ ] Group rules, Run rules on open tabs now: the list shows what would move; Move, then Undo: everything is back where it was.
9. [ ] ⋯, Tidy now: tick a duplicate, Close into the vault, then Restore: it comes back. Tick "Also tell me with a notification": Chrome asks "Display notifications"; Allow, then untick it: at `chrome://extensions` the notifications permission is gone.
10. [ ] ⋯, About shows 1.7.0.

All ticked: say `tabvault 1.7 ok` and the tag and the final zip follow; then the upload is yours.
