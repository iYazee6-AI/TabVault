# Chrome Web Store submission kit for TabVault

Everything below is ready to paste. Values in `<angle brackets>` are yours to
fill in. Fields are named as they appear in the Chrome Web Store Developer
Dashboard (https://chrome.google.com/webstore/devconsole).

## 0. Before you start (one time)

1. Pick the Google account that will own the extension. Turn on 2-Step
   Verification at https://myaccount.google.com/security (the dashboard
   refuses accounts without it).
2. Open https://chrome.google.com/webstore/devconsole, accept the developer
   agreement, and pay the one-time registration fee.
3. In **Account** (left sidebar):
   - **Publisher display name**: `<your name or company>`
   - **Contact email**: `iyazee6+store@gmail.com` → click **Verify email** and
     confirm the link Google sends.
4. Fill in `iyazee6+store@gmail.com` in `PRIVACY.md`, commit, and push. The
   policy URL will be
   `https://github.com/iYazee6-AI/TabVault/blob/main/PRIVACY.md`.
   That URL only resolves if the repository is **public** — check it in an
   incognito window before you paste it into the dashboard. If the repo is
   private, either make it public or host the same text somewhere public and
   use that address instead.

**Learned on the first submission (2026-09-23).** The developer account is
active. The contact email in this kit is `iyazee6+store@gmail.com`; the
Developer Dashboard's own contact-email field must be a verified address and
may refuse a plus-address, in which case use the plain Gmail address there
and keep the plus-address in `PRIVACY.md`. The privacy policy URL only works
once the repository is public.

## 1. Pre-submission checklist

- [ ] `npm test` passes (157 tests since 1.6).
- [ ] `npm run e2e` passes (35 scenarios since 1.6, run with `TABVAULT_HEADLESS=1` so
      no window opens; scenarios I-b and Z are expected to
      report LIMITED on this machine — `chrome.tabs.discard` crashes Playwright's
      bundled Chromium, see `e2e/README.md`. LIMITED is a pass for release
      purposes; FAIL or NOT RUN is not).
- [ ] The manual checks from `README.md` → "Manual checks before release",
      done in real Chrome with the extension loaded unpacked:
      - `Alt+Shift+T` (Open TabVault) is Chrome's own focus-the-toolbar
        shortcut on Windows, Linux and ChromeOS, so Chrome gives the command
        no key there (measured 2026-12-13); set one at
        `chrome://extensions/shortcuts` and see it in the ? panel.
      - Export, then Import, a session containing a `file://` tab (needs
        "Allow access to file URLs").
      - Lazy restore: Settings → "Load restored tabs only when opened (lazy)"
        on, then restore a snapshot, and confirm the non-first tabs open
        unloaded and load on click.
      - Unload idle tabs (1.2): Settings → "Unload tabs not used for" 15
        minutes on, leave a few tabs alone past that, and confirm they show
        `zz` within 5 minutes after, with the "last run" line under the
        setting; the active, playing and pinned tabs stay loaded.
      - Side panel (1.2): ⋯ → "Open in side panel" opens the one-column
        layout beside the page. The toolbar icon (1.5): see section 16.
      - Bookmarks (1.6): the checks in section 17.
      - The three 1.3 checks in section 14: Copy to clipboard from the Export
        dialog, a shelving rule at 15 minutes, and a shelved item whose
        group is gone.
- [ ] `PRIVACY.md` contact email filled in and the file is reachable at a
      public URL.
- [ ] `manifest.json` `version` is the base you want to publish (currently
      `1.6.0`). The Release workflow appends the run number, so the uploaded
      package is `1.6.0.<run number>`; every later upload must be higher.
- [ ] `manifest.json` `name` is `TabVault: Open-Source Tab Manager` (33 characters; Chrome
      allows 75, and this kit keeps the title at or under 45 so store cards
      and search do not cut it). The store title is read from this field, so
      the listing title changes only with a new package.
- [ ] The listing makes no claim the code does not back: the memory line says
      TabVault unloads the tabs you select (Discard, lazy restore) and, since
      1.2 and only when you turn it on, tabs idle past a threshold you pick;
      since 1.3 the promise reads "Nothing is closed unless a rule you wrote
      says so": only a shelving rule the user wrote, dry-ran and switched on
      closes tabs, each saved to a shelf first; there is no memory meter (the
      `processes` API is Dev channel only). Change that line only when the
      code changes.
- [ ] The zip you are about to upload came from **Actions → Release build →
      Run workflow**, and was downloaded from the GitHub Release
      `v<manifest version>.<run number>` that the workflow created (for
      example `v1.0.0.7`). That zip is the upload. Never hand-make one.
- [ ] **The 1.3.0 package supersedes 1.2.0.** If 1.2.0 has not been
      uploaded yet, upload 1.3.0 instead (it carries everything in 1.2.0;
      paste the NEW IN 1.3 block from section 14 and keep the NEW IN 1.2
      bullets below it if you like). If 1.2.0 is already in review, wait for
      it or cancel it first: one package in review at a time.
- [ ] **1.4.1 supersedes 1.4.0** (a palette fix, no new permission, section
      15): if 1.4.0 is not uploaded yet, upload 1.4.1 instead, with the 1.4
      texts as they are. Its local package: `dist/tabvault-1.4.1.zip`,
      554,550 bytes, SHA-256
      `87882e1734640a11ab2af69ffe2b89fac6a42ca1aa89a88dec6f529556548262`, reproducible from the `v1.4.1` tag on a
      Windows checkout as below.
- [ ] 1.4.0 (section 15) supersedes 1.3.0 the same way, and adds a
      permission prompt for existing users: none (`contextMenus` and
      `scripting` carry no warning, and `<all_urls>` is optional). Its local
      package: `dist/tabvault-1.4.0.zip`, 553,951 bytes, SHA-256
      `fc5d62b51d815bc72942b4b0d00fad710db138fa08b092d5dc1a18c25853b20c`.
      Since 1.4.0 `npm run pack` is reproducible (every entry carries the
      fixed time 2026-01-01 00:00 and the entries are sorted), so `npm run pack`
      on a Windows checkout of the `v1.4.0` tag (`core.autocrlf` true, the
      files with CRLF endings) gives this exact hash; a Linux checkout has LF
      endings and another hash, and a Release build zip differs too (its
      manifest carries the run number).
- [ ] If you upload the 1.3.0 local package instead (section 2 allows it), check
      it is the one built with the `v1.3.0` tag: `dist/tabvault-1.3.0.zip`,
      525,817 bytes, SHA-256
      `2c755a7d0e0bd782662d27067a75754366fd72ab537ad562cf0648aa62342b17`
      (`certutil -hashfile dist/tabvault-1.3.0.zip SHA256` or `sha256sum`).
      Its 32 files match the `v1.3.0` tag (built 2026-11-08 from the merged main, Windows line endings). The zip stamps its build time, so a rebuild has a new hash: upload the zip this hash names, or check a rebuilt one file by file. The 1.2.0
      package (`dist/tabvault-1.2.0.zip`, SHA-256
      `a9ea9bb801c39ccf75ce91f58ff2aec9069e88f5374686c4108e7b1cc6a5e541`)
      is no longer the one to upload. A Release build zip has its own hash,
      since the run number is stamped into its manifest.

## 2. Build the package

1. GitHub → **Actions** → **Release build** → **Run workflow** (optionally
   type release notes; leaving it empty auto-generates them from commits).
2. The workflow runs `npm test`, stamps the version as
   `<manifest major.minor.patch>.<run number>` in the runner only (nothing is
   committed back), runs `npm run pack`, and publishes a GitHub Release tagged
   `v<that version>` with `dist/tabvault-<version>.zip` attached.
3. Download that zip from the Release page. It is also kept as a workflow
   artifact for 90 days.

`npm run pack` locally produces the same layout and is useful for inspecting
what goes in — `manifest.json`, `background.js`, `app/`, `lib/`, `icons/` and
nothing else (no `docs/`, `test/`, `e2e/`, `tools/` or `node_modules/`) — but
the local zip carries the un-stamped three-segment version, so do not upload
it.

The zip written by `npm run pack` is the same package the Release workflow
builds; uploading the local one is fine when the workflow is slow or broken.
Since 2026-09-23 the workflow runs Trivy from the pinned image
`aquasec/trivy:0.74.0` (the `trivy-action` step died when upstream deleted
the `setup-trivy` tag it depended on).

## 3. Create the item and upload

1. Dashboard → **Items** → **New item**.
2. Upload the zip from the GitHub Release. The dashboard reads the name,
   version, description and icon from the manifest.
3. Work through the tabs below. Click **Save draft** often.

## 4. Store listing tab

**Product details**

| Field | Value |
|---|---|
| Title (from manifest `name`, 33 characters, kept at or under 45) | `TabVault: Open-Source Tab Manager` |
| Summary (from manifest `description`, 130 characters, max 132; 1.9) | `Every window and tab in a popup, a page or the side panel. Search, group, dedupe, unload idle tabs, reopen closed tabs, snapshots.` |
| Category | `Productivity` → subcategory `Tools`. TabVault manages the browser's own windows and tabs rather than acting on page content, which is what the Tools subcategory covers; if the dashboard offers only one level, choose `Productivity`. |
| Language | `English` |

**Description** (paste as is):

```
TabVault is an open-source tab manager. It puts every window and tab you have open into a single page, opens a small popup under its toolbar button for quick search and switching, and keeps local snapshots of your session so a crash or a stray click does not cost you your tabs.

Free memory on your terms: pick the tabs you are not using and click Discard, or turn on Unload idle tabs in Settings and TabVault unloads tabs you have not used for the time you choose (15 minutes to 4 hours). Unloaded tabs stay in their windows and reload when you click them; the tab you are on, tabs playing sound, pinned tabs (unless you allow it) and protected groups are never unloaded. Write a rule per site to unload its tabs sooner, never touch them, or file them onto a shelf. Nothing is closed unless a rule you wrote says so: a shelving rule stays off until you have run its dry run and turned it on, and every tab it closes is saved to the shelf first. All of it is off until you turn it on.

WHAT YOU CAN DO
• See every window as a card and every tab as a row with its favicon and site, with your native tab groups shown inline. The window TabVault is open in is marked CURRENT, and you can give any window a name.
• Search across all tab titles and URLs at once (press / to jump to the search box).
• Select tabs with checkboxes, Ctrl/Cmd-click or Shift-click ranges, then move them to another window, group them, pin them, unload them or close them in bulk.
• Drag a tab row onto another window's card, or onto a group, to move it there.
• Create, rename, recolour, collapse and ungroup native tab groups.
• Find tabs that share a URL, choose which copy to keep and which extra copies to close, row by row.
• Navigate entirely from the keyboard: j and k (or the arrows) to move, x to select, g to group, d for duplicates, Enter to go to a tab, Delete to close, ? for the full list. The shortcuts are always shown at the bottom of the page.
• Press Alt+K for the command palette: type a few letters to run any action or jump to any tab, or to find a tab you saved in a snapshot, on a shelf or in the recently closed list, highlighted, and open one or all of them.
• Shelves: named lists of saved tabs that are never rotated away. Move tabs to a shelf by hand, or let an idle rule file them there; reopen them one at a time or all at once, in their groups.
• Snooze: close the tabs you picked, or a whole group, and have them open again later in 3 hours, tomorrow morning, next week or at a time you choose, in their window with their group and pin. A snooze survives a browser restart.
• Group rules: "pages of this site go into this group". New tabs join their group by themselves; a pinned tab, a tab already in a group, or a tab you took out of a group is never moved. Preview, apply and undo on the tabs already open.
• Weekly tidy: once a week a quiet bar (a notification only if you ask for one) offers tabs you have not visited for two weeks, duplicates, groups with one tab and snoozed tabs you have not looked at. Close them into the vault, snooze or keep them; one click restores what you closed.
• Quick note: press Alt+N on any page (Option+Shift+N on a Mac; see or change the key at chrome://extensions/shortcuts) and a small box opens at the top right. Type, press Enter, and the note is kept for that site (or, with the switch, for all sites). Come back to the site and the TabVault icon shows how many notes it has; click it (or press the shortcut) to read them and add another. All your notes are on the TabVault page, grouped by site, searchable, editable, and part of the JSON backup.
• Open TabVault in Chrome's side panel for a one-column view beside the page you are reading; a setting makes the toolbar icon open it in one click.
• Focus mode: press Alt+Shift+F (or right-click the toolbar icon and choose Focus this window) and every other window is veiled with a blur, so only the window you are working in stays sharp. The same keys, or the pill on any veiled page, lift it. It asks once for access to your pages to draw the veil; say no and it minimises your other windows instead.
• The toolbar icon shows how many tabs you have open (or how many are unloaded, or nothing); on a site you wrote quick notes for, it shows that site's notes count instead, in its own colours (a setting turns that off).
• Reopen recently closed tabs, one at a time or a whole closed window at once.
• Light and dark themes that follow Chrome, or pick one in Settings.

SNAPSHOTS, EXPORT AND RESTORE
• Save and close: put a whole window away in one step. TabVault asks first with the count, keeps a named snapshot, then closes the tabs.
• Snapshots are taken after your tabs stop changing for a while, and on browser startup — not on a fixed timer, so an idle browser does not fill your storage. Identical sessions are never stored twice.
• Take one yourself with Snapshot now, and mark any snapshot Keep so it is never rotated away.
• Compare any snapshot with what is open now: see what is missing, what is new and what moved, and reopen just the missing tabs.
• Export the current session, the selected tabs, a snapshot or a shelf: as a JSON file with every window, tab, group, pinned state and position, or as Markdown, a list of links for your notes.
• Import a file or paste a list of links and restore only the windows you pick. Links that are not web pages (javascript:, data:, chrome: and the like) are skipped and counted. Restored tabs open unloaded by default: the first tab of each window loads, the rest load the moment you click them.

WHAT IT NEVER DOES
• It never reads the content of a page: it sees a tab's title, address and favicon and nothing more. Two features put something of TabVault's on a page, and neither reads anything from it. Focus mode, only after you allow it, draws a blurred veil on top of the tabs in your other windows. Quick note, only when you press its shortcut or click the TabVault icon on a site you wrote notes for, and only on the tab you are on, shows a small box to type a note in; the box is a frame of TabVault's own, which the page's scripts cannot read; it keeps what you typed, the site's name, the tab's title at that moment and the dates, never the page's address or anything on the page.
• It sends nothing to any server of its own, contains no analytics or telemetry, and has no account. The only network activity is the browser fetching each tab's favicon from that tab's own site, which 1.0 did too. Everything it stores stays in your browser's local extension storage on your machine.
• Export and import are manual file operations that you start.

GOOD TO KNOW
• Chrome and Edge only: TabVault uses the Chromium tab groups API.
• It shows the tabs you have open; it does not search your history, and it searches your bookmarks only when you turn Bookmarks on.
• Incognito windows are only visible if you allow the extension in incognito at chrome://extensions. Focus mode never veils or minimises an incognito window, and TabVault never snoozes, groups by a rule or tidies away an incognito tab; the Quick note shortcut does nothing there.

Open source, plain HTML and JavaScript, no build step and no dependencies, MIT licensed. Source: https://github.com/iYazee6-AI/TabVault
```

**Graphic assets**

| Field | File | Size |
|---|---|---|
| Store icon | `icons/icon128.png` | 128×128 |
| Screenshots for 1.7 (upload these five, in this order: 01, 07, 08, 09, 02; the dashboard takes at most five) | `docs/store/screenshots/07-snooze.png` — the snooze dialog for the "Japan" group (Later, in 3 hours; Tomorrow morning; Next week; a picked date) over the page, with the Snoozed section below listing three snoozed tabs and their wake times | 1280×800 |
| | `docs/store/screenshots/08-group-rules.png` — the Group rules dialog: three rules (docs → Reading, recipes → Cooking, the tracker with a title word → Release 2.4) and the preview of Run rules on open tabs now: 4 tabs that would move, with Move 4 tabs and Cancel | 1280×800 |
| | `docs/store/screenshots/09-tidy.png` — the weekly tidy: the bar on the page, the Tidy view with a snoozed tab that came back unseen, two duplicates ticked with Close 2 into the vault, and tabs not visited for 14 days | 1280×800 |
| Screenshots (every one kept, from earlier versions) | `docs/store/screenshots/01-all-windows.png` — the whole session: three named window cards (Research, Work, Personal), three colour-coded tab groups, a pinned tab, the header counter, the shortcut strip, and the Recently closed section opened below (a single tab, a closed window of three with Reopen all) | 1280×800 |
| | `docs/store/screenshots/02-command-palette.png` — the Alt+K palette after typing "s": actions with their keys first, then matching tabs with their window and site | 1280×800 |
| | `docs/store/screenshots/03-idle-rules.png` — Settings, Idle tabs: the global unload setting, the rules (a never rule, an unload rule, a shelving rule) and a shelving rule's dry run open in the editor, listing the tabs it would shelve now, with its On switch unlocked | 1280×800 |
| | `docs/store/screenshots/04-saved-search.png` — the Alt+K palette searching "quota": the open tab first, then the Saved section with matches from a snapshot (with "+N older"), a shelf and the recently closed list, the words highlighted, and "Open all saved matches in a new window" | 1280×800 |
| | `docs/store/screenshots/05-snapshots.png` — the snapshot list: a kept manual snapshot, a kept "Personal" save-and-close snapshot, automatic and startup ones, with Restore/Export/Keep/Delete | 1280×800 |
| Small promo tile | `docs/store/promo-tile-440x280.png` | 440×280 |
| Marquee promo tile | leave empty (optional) | 1400×560 |
| Video | leave empty (none) | |

All five screenshots were captured by `npm run screenshots` from the real
extension running in Chromium, using example pages served locally on port
8771 and mapped to `*.example.com`. Nothing in them is mocked up; the
snapshot history is seeded through the extension's own `lib/snapstore.js`,
the recently closed entries are real closes the worker recorded, and the
"last run" line under Unload idle tabs reads a run record the script writes
(a real run's `chrome.tabs.discard` crashes Playwright's Chromium).
Regenerated for 1.2.0 on 2026-11-08 in Chromium's new headless mode
(`TABVAULT_HEADLESS=1`; the other overrides, `TABVAULT_PLAYWRIGHT`,
`TABVAULT_SHOTS_DIR` and `TABVAULT_TMP_DIR`, are described at the top of
`tools/screenshots.js`); the promo tile came out byte for byte the same.

**Additional fields**

| Field | Value |
|---|---|
| Official URL | leave empty, or a verified site you own |
| Homepage URL | `https://github.com/iYazee6-AI/TabVault` |
| Support URL | `https://github.com/iYazee6-AI/TabVault/issues` |
| Mature content | `No` |

**Screenshot format rule (the dashboard's words):** up to 5, 1280x800 or
640x400, JPEG or 24-bit PNG with no alpha channel, at least one required.
Since 1.1, `tools/screenshots.js` writes every screenshot and the promo tile
as an 8-bit RGB PNG (colour type 2) itself, compositing Playwright's RGBA
output onto white; check byte 25 of each file is 2 after regenerating.

## 5. Privacy tab

**Single purpose** (paste):

```
TabVault lists every browser window and tab in one page (or in the side panel, or in a small popup under its toolbar button) so the user can search, organise, unload and clean them up, files idle tabs onto local shelves by the user's rules, puts tabs away until a time the user picks (snooze), groups new tabs by the user's site rules, offers a weekly review of stale and duplicate tabs, and keeps local snapshots of that session and a list of recently closed tabs so they can be exported, restored and reopened; on request it veils the user's other windows so one window stays in focus; on a keyboard shortcut it lets the user write a short note about the site they are on, kept locally and shown again on that site; and, when the user turns it on, it searches, saves, de-duplicates and backs up the user's bookmarks. All data stays in the browser's local extension storage.
```

**Permission justifications** (one box per permission; these are every
permission in `manifest.json`. Since 1.4 there is one optional host
permission, `<all_urls>` in `optional_host_permissions`, requested at run
time only when the user first turns on Focus mode, and no required host
permission; since 1.6 one optional API permission, `bookmarks` in
`optional_permissions`, requested only when the user turns Bookmarks on;
since 1.7 a second, `notifications`, requested only when the user turns on
the weekly tidy's notification; since 1.8 `activeTab`, a required permission
that shows no warning and gives no standing access to any site)

| Permission | When it is requested | Why | Without it |
|---|---|---|---|
| `tabs` | At install, for the life of the extension. | Reads the title, URL, favicon, pinned/muted state, position and group of every tab via `chrome.windows.getAll({populate:true})` so the page can list them, and calls `chrome.tabs.move`, `group`, `ungroup`, `update`, `discard`, `create` and `remove` when the user moves, groups, pins, unloads, opens or closes tabs — plus the same calls when restoring a snapshot or an imported file, and closes tabs a rule you wrote shelves, after saving them (only a shelving rule the user wrote, dry-ran and switched on; every such tab is written to a local shelf and read back before `chrome.tabs.remove`). Since 1.7: closes the tabs the user snoozes after saving them locally and opens them again with `chrome.tabs.create` or `chrome.windows.create` at the time the user picked; puts a tab that navigates to a site the user wrote a group rule for into that group (`chrome.tabs.group`), only a tab in no group and not pinned; closes the tabs the user ticks in the weekly tidy after saving them to a shelf. Since 1.8: compares the host name of each tab's URL with the sites the user wrote quick notes for, to show that site's notes count on the toolbar icon for that tab (`chrome.action.setBadgeText` with a `tabId`); only the URL is used, never page content. | The extension has nothing to show and nothing to restore. |
| `tabGroups` | At install. | Reads native tab groups (`chrome.tabGroups.query`) so they appear inline under their window, and calls `chrome.tabGroups.update` to rename, recolour and collapse them, including when recreating them during a restore, when a snoozed tab comes back, and when a group rule the user wrote makes its group (1.7). | Groups would be invisible in the listing and lost on restore. |
| `storage` | At install. | `chrome.storage.local` holds the user's settings (including the idle rules), the snapshot history, the shelves (the tabs the user or a rule saved there, kept until removed) and the recently closed list (at most 200 tabs, off switch in Settings); `chrome.storage.session` holds short-lived values: when the current burst of tab changes started (so a busy browser cannot postpone a snapshot forever), when the browser session started, and the idle-tab rule's last run. Since 1.7 `chrome.storage.local` also holds the snoozed tabs (title, address, group, window, wake time), the group rules inside the settings, and the weekly tidy's dates, kept pages and counts; `chrome.storage.session` holds the tabs the user took out of a group, so a rule leaves them alone. Since 1.8 `chrome.storage.local` also holds the user's quick notes (the text they typed into TabVault's note box, this site or all sites, the site's host name, the tab's title at writing time, the dates; at most 500), and `chrome.storage.session` a short-lived request telling TabVault's own page to open the note box. This is the only place any data is kept. | No snapshots, no settings, no recently closed list; the extension becomes a read-only viewer. |
| `unlimitedStorage` | At install. | A snapshot stores a full session, and the history is many snapshots; a user with hundreds of tabs exceeds the default extension storage quota, and a quota failure would silently lose a snapshot. This permission lifts that cap. It grants no additional access to anything — only more room in the extension's own local storage. | Snapshots would start failing to save once the history grew past the default quota. |
| `alarms` | At install. | Snapshots are debounced: after tabs stop changing for N seconds (30 by default) one is taken. A Manifest V3 service worker is torn down while idle and cannot hold a timer, so the delay is measured with a single re-armed `chrome.alarms` alarm. A second alarm fires every 5 minutes: it refreshes the tab count on the toolbar icon and runs your idle rules: only when the user has turned on Unload idle tabs or written a rule, it unloads tabs idle past the user's threshold, and a shelving rule the user wrote, dry-ran and switched on saves the idle tabs of its site to a local shelf and then closes them; at most 25 tabs a run. Since 1.7 a third alarm opens the user's snoozed tabs again at the time they picked (the 5-minute alarm also catches a wake missed while the browser was closed), and the 5-minute alarm marks the weekly tidy as ready a week after the last one. | Automatic snapshots, idle-tab unloading, the idle rules, snoozed tabs coming back and the weekly reminder would be impossible, and the icon count could go stale. |
| `sidePanel` | At install. | Shows the same TabVault page (`app/index.html?panel=1`, a one-column layout) in Chrome's side panel when the user opens it from TabVault's menu, the command palette, the toolbar icon's right-click menu, a keyboard shortcut they assign, or (when the user picks it in Settings) a click on the toolbar icon. Since 1.8 the Quick note shortcut opens it, with the note box, when the page in front cannot take the box (a chrome:// page, the Chrome Web Store, a page still loading); since 1.8.1, when the user chose the side panel for the toolbar icon, a click on the icon on a site with notes whose page cannot take the box opens it at that site's notes. It grants no access to any website. | TabVault could only be used as a full tab. |
| `contextMenus` | At install. (No warning.) | Adds four items to the right-click menu of TabVault's own toolbar icon (`contexts: ["action"]`): "Open TabVault in a full page", "Open TabVault in the side panel", "Quick note for this site" (1.8.1) and "Focus this window" ("Lift the focus" while it is on). It adds nothing to the menu of any web page. | Focus mode would start only from the keyboard shortcut or the TabVault page. |
| `scripting` | At install. (No warning; it reaches no page without a host permission or `activeTab`.) | Two uses, each one packaged file. Focus mode calls `chrome.scripting.executeScript` with `app/focus-veil.js` on the tabs of the windows the user is not focused on, to draw a blurred overlay with a "Click to lift" pill, and once more to remove it when the focus is lifted; that script reads nothing from the page and sends nothing but the lift request to the extension. Quick note (1.8) calls it with `app/quick-note.js` on the top frame of the one tab the user pressed the shortcut on, clicked the toolbar icon on (a site with notes, 1.8.1) or chose the icon menu's "Quick note for this site" on (under `activeTab`); that script reads nothing from the page and only places a frame whose content is the extension's own page `app/quick-note-frame.html`, where the note box is. | No veil (Focus mode could only minimise the other windows) and no note box on the page (notes could only be written on TabVault's own page). |
| `activeTab` (1.8) | At install. (No warning. It grants nothing until the user invokes the extension on a tab.) | Quick note is the only use: its keyboard shortcut (the `quick-note` command, Alt+N by default, Alt+Shift+N on a Mac), and since 1.8.1 a click on the toolbar icon on a site the user wrote notes for (the icon shows their count) or the icon menu's "Quick note for this site". The key press or the click grants access to the tab in front, and TabVault then injects one packaged file, `app/quick-note.js`, into that tab's top frame. The script reads nothing from the page (no text, forms, selection, cookies or address); it places a frame showing the extension's own page `app/quick-note-frame.html`, and the user types the note there, in the extension's frame, not in the page. The note is stored locally with the site's host name and the tab's title, both taken from `chrome.tabs`, not from the page. Nothing is injected at any other time or into any other tab, and `<all_urls>` is not used for this. | The note box could not be shown on the page the user is on; they would have to open TabVault's page to write a note. |
| `bookmarks` (optional permission, 1.6) | Never at install. Requested with `chrome.permissions.request` only when the user ticks Settings → Bookmarks, inside that click; unticking it calls `chrome.permissions.remove`. Chrome shows "Read and change your bookmarks" when it asks. | Reads the bookmark tree (`chrome.bookmarks.getTree`, `getSubTree`, `get`) to let the user search bookmarks in the command palette, open a bookmark folder as a window, list duplicate bookmarks and back the tree up (a JSON download plus the last 5 copies in local extension storage) or export the standard bookmarks HTML file; `create` makes a folder of the tabs the user chose to save (in Other bookmarks › TabVault); `move` puts a bookmark the user removes into a folder named "Deleted" in Other bookmarks. TabVault never calls `chrome.bookmarks.remove` or `removeTree`: nothing is ever deleted, and emptying "Deleted" is left to the user in Chrome's bookmark manager. Nothing is sent anywhere. | The Bookmarks features stay hidden; everything else works as before. |
| `notifications` (optional permission, 1.7) | Never at install. Requested with `chrome.permissions.request` only when the user ticks "Also tell me with a notification" in TabVault's Tidy view, inside that click; unticking it calls `chrome.permissions.remove`. Chrome shows "Display notifications" when it asks. | Shows one notification when the weekly tidy becomes ready (at most once a week): the title "TabVault" and "Your weekly tidy is ready. Click to look at it." It names no tab, no title and no address; a click opens TabVault's Tidy view. Nothing is sent anywhere. | The tidy waits quietly as a bar on the TabVault page; everything else works as before. |
| `<all_urls>` (optional host permission) | Never at install. Requested with `chrome.permissions.request` only when the user turns on Focus mode the first time, after TabVault's own page explains it ("Focus mode draws a veil over your other windows, which needs permission to touch those pages; TabVault still reads nothing from them"). The user can decline, or withdraw it later at chrome://extensions. | The veil must be drawn on whatever pages the user has open in the other windows, so the host cannot be narrowed to a list of sites. Used only to inject the veil and remove it; no page content is read, stored or sent. Incognito windows are never veiled, even when the extension is allowed in incognito. | Focus mode minimises the other windows instead of veiling them; everything else works as before. |

**Remote code**

| Field | Value |
|---|---|
| Are you using remote code? | `No, I am not using remote code` |
| Justification (if asked) | `All JavaScript ships inside the package: background.js, app/ and lib/. Two scripts are ever injected into pages, both packaged files: Focus mode's veil, app/focus-veil.js, and Quick note's frame holder, app/quick-note.js (only on the tab where the user pressed its shortcut or clicked the toolbar icon for it), which places a frame showing the packaged page app/quick-note-frame.html. There is no eval, no new Function, and no remotely hosted script or stylesheet. The extension sends nothing to any server of its own; the only network activity is the browser fetching each tab's favicon from that tab's own site.` |

**Data usage** — "What user data do you plan to collect from users now or in
the future?" Tick:

| Checkbox | Tick | Why |
|---|---|---|
| Personally identifiable information | No | TabVault asks for no personal data and has no account. |
| Health information | No | |
| Financial and payment information | No | |
| Authentication information | No | It reads no page content, no cookies and no credentials. |
| Personal communications | No | |
| Location | No | |
| Web history | Yes | The addresses and titles of the tabs the user has open, of the tabs in each stored snapshot, of the tabs saved on shelves, and of the last 200 tabs the user closed (the recently closed list, which can be turned off and cleared); since 1.6, only when the user turns Bookmarks on, the titles and addresses of the user's bookmarks, in the backups the user takes (and the automatic one before a change to more than 10 bookmarks); since 1.7, the title and address of each tab the user snoozes (until it opens again) and of the pages the user keeps out of the weekly tidy; since 1.8, for each quick note the user writes for a site, that site's host name and the tab's title at that moment (never the page address). Written only to local extension storage; never transmitted. |
| User activity | No | No clicks, keystrokes or analytics are recorded. |
| Website content | No | The optional host permission (Focus mode) is used only to draw a veil on top of pages; the veil script reads nothing from the page and stores and sends nothing. `activeTab` (Quick note, 1.8) is used only to place a frame of the extension's own on the tab where the user pressed the shortcut or clicked the toolbar icon for it; the script that places it reads nothing from the page either, and the note box is in that frame. The text of a quick note is what the user typed into TabVault's own box, stored locally and never transmitted. No content of any website is collected. |

Unload idle tabs (1.2) adds nothing to this table: each run reads the tab
details the `tabs` permission already gives (last used time, active,
audible, pinned, group name, host), stores none of them, and keeps only the
time of its last run and three counts in `chrome.storage.session`.
`PRIVACY.md` says the same under "What TabVault does not store".

Shelves and idle rules (1.3) add no new data type either: a shelf holds a
tab's title, address, favicon address, group name and colour and the time it
was saved, in `chrome.storage.local`, which is the Web history row above; a
rule is a site pattern the user typed, an idle time and an action. Nothing is
transmitted. The saved-tab search in the palette builds its index in the
page's memory and stores nothing.

Certifications (tick all three):

- [x] I do not sell or transfer user data to third parties, outside of the approved use cases
- [x] I do not use or transfer user data for purposes that are unrelated to my item's single purpose
- [x] I do not use or transfer user data to determine creditworthiness or for lending purposes

| Field | Value |
|---|---|
| Privacy policy URL | `https://github.com/iYazee6-AI/TabVault/blob/main/PRIVACY.md` |

## 6. Distribution tab

| Field | Value |
|---|---|
| Payments | `Free of charge` |
| Visibility | `Public` (use `Unlisted` if you want to share a link first without being searchable) |
| Distribution regions | `All regions` |

## 7. Submit

1. Every tab shows a green check when complete. Click **Submit for review**.
2. Leave **Publish automatically after it has passed review** ticked unless
   you want to time the release.
3. Review usually takes one to a few days.
4. You receive an email when the item is published or rejected. Rejections
   quote the policy section.
5. The rejection causes to expect for **this** extension, all pre-answered
   above:
   - **`tabs` is a broad permission.** Reviewers want the single purpose and
     the justification to line up. Both say the same thing: the product *is*
     the list of tabs.
   - **`unlimitedStorage` looks unnecessary.** The justification above gives
     the concrete reason (a session plus its history exceeds the default
     quota) and points out it grants no extra reach.
   - **Privacy policy URL unreachable.** It has to be publicly readable; a
     private GitHub repo returns a 404 to the reviewer. Check it signed out.
   - **Data disclosure mismatch.** "Web history" is ticked because tab URLs
     are stored locally; make sure `PRIVACY.md` still says the same thing if
     you edit either.
   - **Why does an extension close tabs without a click? (1.3)** Only a rule
     the user wrote closes tabs, and only after the user ran its dry run
     (which lists the tabs it would close) and turned its switch on; every
     closed tab is saved to a local shelf first and the write is read back
     before the close; the default is off, at most 25 tabs are handled a run,
     and the tab the user is on is never touched. The `tabs` and `alarms`
     justifications above say the same.
   - **Screenshot quality.** All five are 1280×800 PNGs of the real UI, which
     is what the store expects; do not crop or rescale them.

**If the dashboard says "Unable to publish" with a list**, every line maps
to the Privacy practices tab: "single purpose description" is the first
block of section 5; "a justification for <permission>" is that permission's
row in the table (one text box per permission); "a justification for remote
code use" is the Remote code block (choose No; if a text box still shows,
paste the justification); "certify that your data usage complies" is the
three certification checkboxes. Save draft after filling them, then Submit.

## 8. Publishing an update later

1. Bump `version` in `manifest.json` (for example `1.0.1` or `1.1.0`).
2. `npm test`, `npm run e2e`, the manual checks, commit, push.
3. GitHub → **Actions** → **Release build** → **Run workflow**, then download
   the zip from the new GitHub Release.
4. Dashboard → the item → **Package** → **Upload new package** → choose that
   zip → **Submit for review**. Listing text and images carry over; update the
   description and screenshots only if the UI actually changed.

## 9. Things the store may ask that are not settled here

- **Publisher display name and contact email**: pick the name users will see
  and verify the address. Not decided in this repo.
- **Trader status** (EU Digital Services Act prompt): answer according to
  whether you distribute the extension in a business capacity.
- **Verified official URL**: only needed if you want the listing to show a
  verified website; requires Search Console ownership of the domain.
- **Is the GitHub repository public?** Everything here assumes it is — the
  privacy policy URL, the homepage URL and the support URL all point at it.
- **Single listing or also Microsoft Edge Add-ons?** TabVault runs on Edge
  too, but the Edge store is a separate submission with its own account and
  is not covered here.
- **Account-level 2-Step Verification and the registration fee** must be done
  by you; nothing in this repo can do it.

## 10. The 1.1.1 rename (title "TabVault: Open-Source Tab Manager")

Decided 2026-11-02 (the owner's word `tabvault rename open-source`, from the
2026-11-01 competitor survey: at least 18 store items are called TabVault, and
the earlier draft title was 54 characters). 1.1.1 changes only the manifest
`name` (the store title), the manifest `description` (the summary) and this
kit; the code is the same as 1.1.0.

1. Build the 1.1.1 package (section 2) and upload it as in section 8. If 1.1.0
   is still in review, either wait until it is published or cancel that
   review in the dashboard first; a new package cannot be uploaded while one
   is pending.
2. Store listing tab: replace the whole description with the block in section
   4 (it now opens with "TabVault is an open-source tab manager" and the
   memory line), keeping the "NEW IN 1.1" block below on top while 1.1 is new.
3. The title and summary come from the package; check they read as in
   section 4 after the upload.

## 11. What's new in 1.1.0 (for the update)

Upload the 1.1.0 package as in section 8, replace all five screenshots with the
regenerated ones (same order), and paste this block at the top of the
description, above "TabVault is an open-source tab manager...", with one blank line after it:

```
NEW IN 1.1
• A new look: denser rows, a warm light theme and a dark theme that follow Chrome, or choose one in Settings → Appearance.
• Windows are cards in a grid; the window TabVault is open in is marked CURRENT. Name any window with the pencil; names are kept in snapshots and exports.
• Every tab shows its favicon (or a coloured letter), its site, and flags for pinned, playing, unloaded and duplicate tabs. The active tab of each window is marked.
• Pick a group's colour from eight dots.
• Selected tabs get a floating bar: Move to, Group, Pin, Discard, Close. Esc clears it.
• More keyboard: j and k to move, x to select, g to group, d for duplicates, ? for every shortcut, with a hint strip at the bottom.
• Duplicates: choose which copy to keep and which extra copies to close, row by row.
• About in the ⋯ menu: version, the open-source repository, privacy policy.
• Fonts are bundled with the extension. TabVault still sends nothing to any server of its own and has no analytics; the only network activity is the browser fetching each tab's favicon from that tab's own site, as in 1.0.
```

## 12. What's new in 1.2.0 "Keeper" (for the update)

1.2.0 supersedes 1.1.1 (spec assumption 6): upload 1.2.0 instead of 1.1.1; the
rename ("TabVault: Open-Source Tab Manager") goes out inside it. If 1.1.1 is
already in review, cancel that review first or wait for it (section 10). Upload the 1.2.0
package as in section 8 (the dashboard asks for the new `sidePanel`
justification from section 5 before it accepts the package), replace all five
screenshots with the regenerated ones in the new order (section 4: two files
changed name), update the description from section 4, and paste this block at
the top of it, above "TabVault is an open-source tab manager...", with one
blank line after it:

```
NEW IN 1.2
• Unload idle tabs: turn it on in Settings and tabs you have not used for 15 minutes to 4 hours are unloaded every few minutes, at most 25 at a time. Never the tab you are on, tabs playing sound, pinned tabs (unless you allow it), a group whose name starts with 📌, or the sites you list. Nothing is ever closed, and Settings shows when it last ran.
• The toolbar icon counts your tabs (or your unloaded tabs, or nothing).
• Recently closed: reopen a tab you closed, or a whole closed window at once. Kept on your computer only, the last 200, with a Clear button and an off switch.
• Command palette: press Alt+K and type to run any action or jump to any tab.
• Side panel: open TabVault beside the page you are reading, in one column, from the ⋯ menu or the palette.
• Save and close: put a window away in one step. TabVault asks first with the count, keeps a named snapshot you can restore, then closes the tabs.
```

The three owner's source images ("ChatGPT Image Sep 23 ...", untracked) now sit in
`docs/store/marketing-sources/`, not beside the store screenshots, so they are not
uploaded by mistake. Upload only the five `0*-*.png` files in
`docs/store/screenshots/` (the `marketing-0*` images are separate marketing art).

## 13. The 1.2.0 kit refresh (2026-11-08)

Checked against `manifest.json` as tagged `v1.2.0` (permissions `tabs`,
`tabGroups`, `storage`, `unlimitedStorage`, `alarms`, `sidePanel`; no
optional or host permissions), with every `chrome.*` call in `background.js`,
`app/` and `lib/`: section 5 has one row per permission and none for an API
that needs no permission (`windows`, `action`, `commands`, `runtime`).
The description (section 4, 3,762 characters, plus the 925-character NEW IN
1.2 block from section 12; the store allows 16,000) names the six Keeper
features: unload idle tabs, the icon count, the side panel, recently closed,
the command palette, save and close. The summary is 128 characters (132 max).

What changed in this refresh: the five screenshots were captured again from
the 1.2.0 code (same names and order as section 4), the local package's
SHA-256 is in section 1, `PRIVACY.md` (effective 2026-11-08) says in so many
words that Unload idle tabs touches no data, and section 5 says why it adds
no data disclosure. Nothing in the package changed; the version stays 1.2.0.

The upload is yours (section 12 has the order: package, the `sidePanel`
justification, the five screenshots, the description with NEW IN 1.2 on top).
Before it, the three hands-on checks no automation covers, in real Chrome
with the package loaded unpacked: the side panel from ⋯ and from the palette,
the `open-side-panel` command once bound at `chrome://extensions/shortcuts`,
and Unload idle tabs at 15 minutes (`zz` on the idle tabs, the "last run"
line, the active, playing and pinned tabs left loaded).

## 14. What's new in 1.3.0 "Shelf" (for the update)

1.3.0 goes up only after the 1.2.0 review has passed (one package in review
at a time; spec assumption 6). It asks for no new permission, so the
dashboard asks for no new justification; the `tabs` and `alarms` rows of
section 5 and the single purpose were reworded for the idle rules, so paste
those three again. Upload the 1.3.0 package as in section 8, replace
screenshots 03 and 04 with `03-idle-rules.png` and `04-saved-search.png`
(the duplicates shot `04-duplicates.png` is retired; 01, 02 and 05 were
captured again from 1.3.0), update the description from section 4, and paste
this block at the top of it, above "TabVault is an open-source tab
manager...", with one blank line after it (it replaces the NEW IN 1.2 block):

```
NEW IN 1.3
• Shelves: named lists of saved tabs that are never rotated away. Move tabs to a shelf by hand, or write a rule.
• Idle rules: per site, after the time you choose, unload the tab, shelve it (saved first, then closed), or never touch it. Nothing is closed unless a rule you wrote says so: a shelving rule stays off until you have run its dry run and turned it on, and at most 25 tabs are handled a run.
• Search everything you saved: the Alt+K palette now finds tabs in your snapshots, shelves and recently closed list, highlights the match, and opens one or all of them.
• Compare a snapshot with now: see what is missing, what is new and what moved since then, and reopen just the missing tabs.
• Markdown: export a window, a snapshot or a shelf as a list of links for your notes, and paste a list of links back in to open it as a window.
• Imports now skip links that are not web pages (javascript:, data:, chrome: and the like) and tell you how many.
```

Before the upload, the three real-install checks no automation covers, in
real Chrome with the package loaded unpacked:

1. Export dialog on the main page (`app/index.html`): **Copy to clipboard**
   puts the text on the clipboard without a `clipboardWrite` permission
   (`navigator.clipboard.writeText` from the click). If Chrome refuses it,
   the dialog shows the text selected with "press Ctrl+C" instead; no
   permission is added either way.
2. A shelving rule at 15 minutes on a test site: the dry run lists the tabs,
   the switch unlocks, the idle tabs land on the shelf with their group and
   are closed, the active tab stays, and each Recently closed entry says
   "shelved to" the shelf.
3. Open a shelved item whose group is gone: the group is recreated in the
   current window with its title and colour.

## 15. What's new in 1.4.0 (for the update)

Upload 1.4.1 in place of 1.4.0 when 1.4.0 has not gone up yet (section 1):
the same texts and screenshots; it only fixes the palette after a command.

1.4.0 goes up after 1.3.0 has passed review (one package in review at a
time). Its `minimum_chrome_version` is 123 (from 120): the promise form of
`chrome.contextMenus` that Focus mode uses arrived in Chrome 123; users on
120 to 122 stay on 1.3.0. It adds two permissions, `contextMenus` and `scripting`, neither of
which shows a warning, and one optional host permission, `<all_urls>`,
which Chrome asks for only when the user first turns Focus mode on; existing
users are not asked anything at the update. The dashboard asks for a
justification for each: paste the three new rows of section 5, the reworded
single purpose, and the reworded Website content row. Upload the package as
in section 8 (`dist/tabvault-1.4.0.zip`, SHA-256
`fc5d62b51d815bc72942b4b0d00fad710db138fa08b092d5dc1a18c25853b20c`, reproducible from the `v1.4.0` tag as section 1 says), replace the fifth screenshot,
`05-snapshots.png`, with `docs/store/screenshots/06-focus-mode.png` (the
store takes at most five; the snapshot list is the one the description
already explains best in words). Update the
description from section 4 and paste this block at the top of it, above
"TabVault is an open-source tab manager...", with one blank line after
it (it replaces the NEW IN 1.3 block):

```
NEW IN 1.4
• Focus mode: press Alt+Shift+F (or right-click the toolbar icon, Focus this window) and every other window is blurred and dimmed, with a "Click to lift" pill on top. The same keys lift it; in another window they move the focus there.
• It asks once for access to your pages, only to draw the veil; TabVault still reads nothing from them. Say no and it minimises your other windows instead.
```

The licence in the listing stays MIT and the title stays "TabVault:
Open-Source Tab Manager" (the owner's word of 2026-11-09, `tabvault title
keep`); nothing about the licence changes in this upload.

Before the upload, the real-install checks no automation covers, in real
Chrome with the package loaded unpacked:

1. `Alt+Shift+F` is bound at `chrome://extensions/shortcuts` (Chrome
   leaves a suggested key unbound when another extension holds it).
2. Right-click the TabVault icon: "Focus this window"; after it, the item
   reads "Lift the focus" and the icon shows a dot.
3. The first use: the TabVault page's question, then Chrome's own prompt;
   decline it once (the other windows minimise, the lift brings them back),
   then allow it from ⋯ → Focus this window.
4. A PDF tab and a `chrome://settings` tab in another window: not veiled,
   and the page's bar counts them.

## 16. What's new in 1.5.0 (for the update)

1.5.0 goes up after 1.4.x has passed review (one package in review at a
time). No new permission, no warning, nothing asked of existing users;
`minimum_chrome_version` stays 123. In section 5, paste the reworded
`contextMenus` and `sidePanel` rows. Upload the package as in section 8
(`dist/tabvault-1.5.0.zip`, 558,813 bytes, SHA-256
`58b9abb122568cb662a6621aa6b91552fa1204f5254e916d01d059d6c2e2184c`, reproducible from the `v1.5.0` tag on a Windows checkout as
section 1 says). The screenshots stay. Paste this block at the top of the
description, above "TabVault is an open-source tab manager...", with one
blank line after it (it replaces the NEW IN 1.4 block):

```
NEW IN 1.5
• The toolbar icon can open TabVault in the side panel: Settings, "Toolbar button opens", Side panel. The full page stays the default.
• Right-click the icon for "Open in side panel" or "Open full page", whatever you picked.
```

Before the upload, the real-install checks no automation covers, in real
Chrome with the package loaded unpacked:

1. Settings, Toolbar button opens, Side panel, Save: one click on the
   TabVault icon opens the side panel in that window, and the icon's tooltip
   reads "Open TabVault side panel".
2. Back to Full page: the click opens (or brings forward) the full page, and
   the tooltip reads "Open TabVault".
3. Right-click the icon, in each setting: "Open in side panel" and "Open
   full page" both work, and "Focus this window" is still there.

## 17. What's new in 1.6.0 (for the update)

1.6.0 goes up after 1.5.0 has passed review (one package in review at a
time). It adds one **optional** permission, `bookmarks` (in
`optional_permissions`, never in `permissions`): nothing is asked at install
or at the update, so existing users are not prompted and the extension is not
disabled; Chrome asks "Read and change your bookmarks" only when the user
ticks Settings → Bookmarks. `minimum_chrome_version` stays 123. In section 5,
paste the `bookmarks` row (the dashboard asks a justification for an optional
permission too), the reworded single purpose and the reworded Web history row.
Upload the package as in section 8 (`dist/tabvault-1.6.0.zip`, see the
size and SHA-256 below, reproducible from the `v1.6.0` tag on a Windows
checkout as section 1 says). The screenshots stay. Paste this block at the top
of the description, above "TabVault is an open-source tab manager...", with one
blank line after it (it replaces the NEW IN 1.5 block), and the reworded GOOD
TO KNOW line from section 4:

```
NEW IN 1.6
• Bookmarks, when you turn them on in Settings: find them in the Alt+K palette (b: for bookmarks only), open a folder as a window, save a window, a group or your selected tabs as a bookmark folder, and find duplicate bookmarks.
• TabVault never deletes a bookmark: removing one moves it into a "Deleted" folder that only you empty.
• Back up all your bookmarks with their folders (a file you keep, plus the last copies kept locally), or export the standard HTML file any browser imports.
```

**Justification for the optional `bookmarks` permission** (paste if the
dashboard asks for it in its own box):

```
Optional, requested only when the user turns on Settings > Bookmarks, inside that click; turning it off removes it. TabVault reads the bookmark tree to let the user search bookmarks in its command palette, open a bookmark folder as a window, find duplicate bookmarks, and back the tree up (a JSON file the user downloads, plus the last 5 copies in local extension storage) or export the standard bookmarks HTML file. It creates a folder when the user saves tabs as bookmarks, and moves a bookmark the user removes into a folder named "Deleted"; it never deletes a bookmark (chrome.bookmarks.remove and removeTree are never called). Nothing is sent anywhere.
```

Package (`npm run pack` on this branch, Windows checkout): see the line
"1.6.0 package" at the end of this section.

Before the upload, the real-install checks no automation covers, in real
Chrome with the package loaded unpacked (the e2e harness grants the
permission at install, because nobody can click Chrome's prompt there):

1. Settings → Bookmarks: tick it. Chrome's prompt says "Read and change your
   bookmarks"; Allow, and ⋯ → Bookmarks appears, with ☆ on the window cards.
2. Tick it again after declining once: the box stays unticked with "Chrome
   did not grant access to bookmarks", and nothing bookmark-related shows.
3. Untick it: chrome://extensions → TabVault → Details no longer lists the
   bookmarks permission, and ☆ and ⋯ → Bookmarks are gone.
4. With a real bookmark bar: Alt+K, `b:` and a word finds bookmarks with their
   folders; the × on one moves it into Other bookmarks › Deleted (open
   Chrome's bookmark manager: the title and address unchanged). Delete the
   Deleted folder there, then remove another bookmark from TabVault: Deleted
   is made again.
5. ⋯ → Bookmarks → Back up now downloads a JSON file; Export as HTML, then
   Chrome's bookmark manager → ⋮ → Import bookmarks reads it back into an
   "Imported" folder.

1.6.0 package: `dist/tabvault-1.6.0.zip`, 612,325 bytes, 36 files, SHA-256
`8611782b5d7249bd39d57a08ce440c34f7c6b2d6601d544cc3fef5f7185b07ef` (built twice from branch
`feat/bookmarks-1.6` on a Windows checkout, the same hash both times; rebuild from the `v1.6.0` tag
once it is merged and tagged, and check the hash again before the upload).

## 18. What's new in 1.7.0 "Tidy" (for the update)

The store shows 1.4.1.4 (read 2026-11-19); 1.5.0 and 1.6.0 were never
uploaded. 1.7.0 holds both of them, so upload only the 1.7.0 package (one
review round instead of three; `docs/store/upload-next.md` is the one-page
version for the owner). Compared with the live 1.4.1, the manifest gains two
**optional** permissions, `bookmarks` (1.6) and `notifications` (1.7), and no
required one: nothing is asked at install or at the update, so existing users
are not prompted and the extension is not disabled. `minimum_chrome_version`
stays 123. In section 5, paste the reworded single purpose, the `tabs`,
`tabGroups`, `storage` and `alarms` rows, the `bookmarks` and `notifications`
rows (the dashboard asks a justification for an optional permission too) and
the reworded Web history row. In section 4, paste the whole description (it
has the three new bullets) and replace the screenshots with the five named
there. Paste this block at the top of the description, above "TabVault is an
open-source tab manager...", with one blank line after it (it replaces any
earlier NEW IN block):

```
NEW IN 1.7
• Snooze tabs or a whole group until later, tomorrow morning, next week or a time you pick; they come back by themselves, in their window and group.
• Group rules put new tabs into the right group by site, and never move a tab you took out of a group.
• A calm weekly tidy: stale tabs, duplicates and lonely groups, closed into the vault and back in one click.
ALSO SINCE THE LAST UPDATE
• The toolbar button can open the side panel (Settings).
• Bookmarks, when you turn them on: search, save tabs as a folder, find duplicates, back up; a delete only moves a bookmark to a "Deleted" folder.
```

**Justification for the optional `notifications` permission** (paste if the
dashboard asks for it in its own box):

```
Optional, requested only when the user turns on "Also tell me with a notification" in TabVault's weekly Tidy view, inside that click; turning it off removes it. TabVault then shows at most one notification a week, "Your weekly tidy is ready. Click to look at it.", which names no tab, title or address; clicking it opens TabVault's Tidy view. Without the permission the tidy waits as a bar on TabVault's own page. Nothing is sent anywhere.
```

Before the upload, the real-install checks no automation covers, in real
Chrome with the package loaded unpacked (`docs/store/upload-next.md` has the
same list to tick):

1. Snooze a tab with a picked time two minutes ahead and quit Chrome; start it
   again after that time: the tab opens again and Snoozed is empty.
2. Write a group rule for a site and open a page of it: it joins the group.
   Drag that tab out of the group in Chrome's tab strip: it stays out, also
   after another page of the same site; it goes back only after it visited
   another site.
3. Tidy view: tick "Also tell me with a notification": Chrome asks "Display
   notifications"; Allow. Untick it: chrome://extensions, TabVault, Details no
   longer lists notifications.
4. The checks of sections 16 and 17 (the toolbar button in each setting, the
   bookmarks prompt), since 1.5.0 and 1.6.0 never ran in a store build.

1.7.0 package: `dist/tabvault-1.7.0.zip`, 696,138 bytes, 40 files, SHA-256
`d482a7f28a83092b9148cd2acfc56fcf628c384200e951d51bbf51c6fb9a0b42` (rebuilt after the review fixes of 2026-11-20, built twice from branch
`feat/tidy-1.7` on a Windows checkout, the same hash both times; rebuild from the `v1.7.0` tag
once it is reviewed and tagged, and check the hash again before the upload).

## 19. What's new in 1.8.0 "Quick note" (for the update)

Superseded by 1.8.1 (section 20) on 2026-12-13: the 1.8.0 package suggests
Alt+Shift+N, Chrome's own split-view key on Windows and Linux, so its
shortcut has no key there. Upload 1.8.1, not this package. The two paste
blocks below were corrected to name Alt+N; the checklist and the package
lines are kept as they were written for 1.8.0.

Built 2026-12-11, reviewed three times and tagged `v1.8.0` on 2026-12-12; not
yet uploaded to the store. Upload only this package (it holds 1.5.0, 1.6.0 and
1.7.0, none of which reached the store). Compared with 1.7.0 the manifest
gains one **required** permission, `activeTab`, one command,
`quick-note` (Alt+Shift+N), and one web accessible resource, the note box's
page `app/quick-note-frame.html` (see below). `activeTab` shows no warning and is not one of the
permissions that disable an extension at an update until the user accepts, so
existing users are not prompted. `minimum_chrome_version` stays 123. In
section 5, paste the reworded single purpose, the `tabs`, `storage`,
`sidePanel` and `scripting` rows, the new `activeTab` row, the reworded
remote-code justification and the Web history and Website content rows. In
section 4, paste the whole description (it has the Quick note bullet, the
reworded icon bullet and the reworded "WHAT IT NEVER DOES" line). Paste this
block at the top of the description (it replaces any earlier NEW IN block):

```
NEW IN 1.8
• Quick note: press Alt+N on any page (Option+Shift+N on a Mac), type, press Enter. The note is kept for that site, or for all sites.
• Back on the site, the TabVault icon shows how many notes it has; the shortcut lists them and takes another.
• All your notes on the TabVault page, grouped by site, searchable, and part of the JSON backup.
• The note box is TabVault's own frame: the page cannot read it, and nothing is read from the page. A note holds only what you typed, the site's name, the tab's title and the dates.
```

**Justification for `activeTab`** (paste into its box on the Privacy tab):

```
Used by one feature, Quick note, and only when the user presses its keyboard shortcut (the "quick-note" command, Alt+N by default, Alt+Shift+N on a Mac), clicks the toolbar icon on a site they wrote notes for (the icon shows their count), or chooses "Quick note for this site" in the icon's right-click menu. The key press or the click grants access to the tab in front, and TabVault then injects one packaged script, app/quick-note.js, into that tab's top frame. That script reads nothing from the page (no text, forms, selection, cookies or address) and does one thing: it places a frame whose content is the extension's own packaged page, app/quick-note-frame.html. The user types the note in that frame, which belongs to the extension and not to the page. The note is stored in the extension's local storage with the site's host name and the tab's title, both taken from chrome.tabs, never from the page. Nothing is injected at any other time or into any other tab, and no host permission is used for this. Without activeTab the user would have to leave the page and open TabVault's own page to write a note.
```

**If the dashboard asks about `web_accessible_resources`** (paste):

```
One packaged page, app/quick-note-frame.html, is web accessible (matches <all_urls>, use_dynamic_url true) so that it can be shown in a frame on the page where the user pressed the Quick note shortcut or clicked the toolbar icon for it: a page of the extension inside a frame cannot be read by the web page around it, which is why the note box lives there. The page is inert by itself: it draws nothing and the extension answers it nothing unless the Quick note command opened it for that tab moments before (a one-time code checked together with the tab, the time and the document). A website that loads it on its own gets an empty frame. It exposes no data and no action that changes or deletes anything.
```

The notes' text is content the user types into TabVault's own box; it is
stored only in `chrome.storage.local` and in the JSON export the user makes,
and is never transmitted. It is not "website content" (nothing is read from a
site) and not "user activity" (no clicks or keystrokes on pages are recorded),
which is why those two rows of the data-usage table stay No.

Before the upload, the real-install checks no automation covers, in real
Chrome with the package loaded unpacked (`docs/store/upload-next.md` has the
same list to tick):

1. `chrome://extensions/shortcuts` shows "Quick note for the site you are on"
   bound to Alt+Shift+N (Chrome leaves it unbound if another extension holds
   the keys; bind it there).
2. On a normal web page the shortcut opens the box with no permission prompt;
   Enter saves; the icon on that tab shows the count on a dark plate with
   amber digits and the tooltip "<n> notes for this site (<site>): click to open them" (1.8.1), readable on a light
   and on a dark toolbar; a tab on another site keeps the tab count.
3. On `chrome://extensions` and on the Chrome Web Store the shortcut opens
   the side panel with the note box (All sites on the first, the store's
   site on the second).
4. On a PDF tab the shortcut opens the TabVault page in a new tab with the
   box, scoped to the PDF's site.
5. In an incognito window (with TabVault allowed there) the shortcut does
   nothing.

1.8.0 package: `dist/tabvault-1.8.0.zip`, 777,812 bytes, 45 files, SHA-256
`10de145a86a819afaa75644994260037a6ef9a666ec46c4b335bfc72bf26a528` (built from the `v1.8.0` tag on 2026-12-12 on a Windows checkout; the same hash as
the reviewed build).

## 20. What's new in 1.8.1 (a fix: Quick note's key)

Built 2026-12-13 on branch `fix/quick-note-shortcut`; not reviewed, not
tagged, not uploaded. It replaces 1.8.0 as the package to upload (as a first
upload of 1.8 if 1.8.0 never reached the store, as an update if it did). No
permission changes and nothing new is asked: the manifest differs from 1.8.0
only in the version and in the `quick-note` command's suggested key, now
`Alt+N` (`Alt+Shift+N` on a Mac).

Why: 1.8.0 suggested Alt+Shift+N on every platform. Chrome on Windows and
Linux uses that key for split view and gives an extension no key that Chrome
uses itself, so the command had no key there and the listing promised a
shortcut that did nothing. Alt+N is not a Chrome shortcut on Windows, Linux
or ChromeOS (Chrome's shortcut list and Chromium's accelerator table, both
read 2026-12-13). A Mac keeps Option+Shift+N, which is free there and which
1.8.0 already gave: Option+N is the Mac keyboard's key for ñ.

What the update does for people who have 1.8.0 (Chromium's
`command_service.cc`; measured in Chromium 158 with an unpacked copy): the
new key is bound by itself when the command had no key or still had the old
default (checked with a local copy; a store update is on the checklist,
item 18 of `docs/store/upload-next.md`); a key the user chose is kept; when
another extension holds Alt+N the command stays without a key. The sentence to use wherever the key is named:

```
Quick note's key is Alt+N (Option+Shift+N on a Mac). Chrome gives it only when nothing else uses it; see or change it at chrome://extensions/shortcuts. TabVault's shortcuts panel (?) shows the key you really have.
```

The description in section 4, the `activeTab` row in section 5 and the two
paste blocks of section 19 now name Alt+N; paste them again if 1.8.0's texts
are already in the dashboard. This block goes at the top of the description
(it replaces the NEW IN 1.8 block's first bullet; keep the other three):

```
NEW IN 1.8.1
• Quick note's key is now Alt+N (Option+Shift+N on a Mac). The first key, Alt+Shift+N, is Chrome's own split-view key on Windows and Linux, so it never opened the box there. The update sets the new key by itself unless you chose your own or another extension holds it; see or change it at chrome://extensions/shortcuts.
• TabVault now shows the key each browser shortcut really has, and says where to set one when it has none.
• On a site you wrote notes for, a click on the TabVault icon opens them in the Quick note box, with an Open TabVault button. Elsewhere the click does what it did. Right-click the icon for the full page, the side panel or Quick note.
```

The toolbar click (added 2026-12-16, same branch, still 1.8.1): when the tab
shows the notes badge (setting `notesBadge`, on by default), a click on the
icon opens the Quick note box there; where the page cannot take the box
(still loading, the Web Store, a page that refuses the script) it opens the
full page, or the side panel when the user chose that, with the Notes
section showing only that site. Elsewhere, and with the notes badge off, the
click is as before. The tooltip says what the click does. The right-click
menu is "Open TabVault in a full page", "Open TabVault in the side panel",
"Quick note for this site", "Focus this window" (4 of Chrome's 6). No new
permission and nothing new stored: the click uses the same `activeTab` grant
as the key, which is a new moment of injection, so the `activeTab`, `scripting`,
`sidePanel` and `contextMenus` rows of section 5, the description, the
remote-code and Website content answers, and section 19's `activeTab` and
`web_accessible_resources` paste blocks were reworded: paste them again.

About the block's sentence "The update sets the new key by itself": it is
checked with a local copy only; a store update is on the checklist (item 18
of `docs/store/upload-next.md`).

Known and not changed in this package: Alt+Shift+T (Open TabVault) is
Chrome's focus-the-toolbar key on Windows, Linux and ChromeOS, so that
command has no key there until the user sets one. The description does not
promise that key.

Before the upload, the real-install checks no automation covers, in real
Chrome with the package loaded unpacked (`docs/store/upload-next.md` has the
same list to tick):

1. `chrome://extensions/shortcuts` shows "Quick note for the site you are on"
   bound to Alt+N (Chrome leaves it without a key if another extension holds
   Alt+N; set one there, and the TabVault page's ? panel shows it).
2. On a normal web page Alt+N opens the box with no permission prompt, and
   split view does not open; Enter saves; the icon on that tab shows the
   count.
3. With the keyboard layout switched to Arabic, the same physical key (Alt
   and the N key) still opens the box.
4. On `chrome://extensions` and on the Chrome Web Store Alt+N opens the side
   panel with the note box; on a PDF tab the TabVault page opens with the box.
5. The update path, once: load the unpacked 1.8.0 folder, see Quick note with
   no key at `chrome://extensions/shortcuts`, replace the folder's files with
   1.8.1 and press Reload: Quick note now reads Alt+N.
6. TabVault page: ?, the row "Quick note for the site you are on" shows
   Alt+N; the row "Open TabVault" says it has no key and where to set one
   (Windows, Linux); ⋯, About shows 1.8.1.
7. After the store publishes 1.8.1: one Chrome that had the store's 1.8.0
   updates and shows Quick note on Alt+N at `chrome://extensions/shortcuts`.
8. The click (no automation can click the toolbar icon): on a site with a
   note (the dark count), one click opens the box there with no permission
   prompt; its Open TabVault button brings the TabVault page; the tooltip
   reads "1 note for this site (<site>): click to open it". On a site with
   no notes the click opens the full page.
9. Settings, Toolbar button opens, Side panel: on a site with notes the
   click opens the box; on a site without notes it opens the side panel,
   also on the first click after a minute of not touching Chrome (the worker
   asleep), and in a second window.
10. On the Web Store with a note written for it: the click opens the side
   panel (or, with Full page, the TabVault page) with the Notes section
   showing only that site; on a PDF tab whose site has a note: the TabVault
   page at that site's notes.
11. Right-click the icon: the four items in order; "Quick note for this
   site" opens the box; Settings, notes count off: the click is as before
   and the tooltip is "Open TabVault".
12. Side panel setting, two windows, one on a site with notes and one
   without: switch windows and click at once, several times. Known: a click
   in the same instant may follow the window you came from (the panel instead
   of the box, or rarely the full page instead of the panel); a second click
   is right. In an incognito window, the menu's "Quick note for this site"
   opens the TabVault page.

1.8.1 package (with the toolbar click and the review fixes, 2026-12-16): `dist/tabvault-1.8.1.zip`, 801,044 bytes, 45 files, SHA-256
`35c32474aa5a06908aa0cf0ae9b48b8181cced987ccf31e034d78e6d3d901545` (built twice from branch
`fix/quick-note-shortcut` on a Windows checkout, the same hash both times;
rebuild from the `v1.8.1` tag once it is reviewed and tagged, and check the
hash again before the upload).

## 21. What's new in 1.9.0 "Popup and sections" (for the update)

Built 2026-12-18 and 2026-12-19 on branch `feat/popup-sections-1.9.0`; reviewed once by Naqid
(fix first, fixed), not tagged, not uploaded. No permission changes: the manifest differs from
1.8.1 in the version and the summary only (no `default_popup`: the popup is set by the worker,
`chrome.action.setPopup`, so an install that keeps the full page never sees one). The package
size and hash are in `docs/HISTORY.md` (the 1.9.0 review entry).

What changes in the dashboard: the summary (section 4's table, the manifest's `description`,
130 characters), the first paragraph of the description, the single purpose (section 5), and this
block at the top of the description (it replaces the NEW IN 1.8.1 block; keep NEW IN 1.8 below it):

```
NEW IN 1.9
• Click the TabVault button and a small popup opens under it: type to find any open tab, press Enter to go to it, or tick a few and move, group, unload or close them. On a site you wrote notes for, its notes are at the top with a field for one more. Open TabVault and Open in side panel are always at the bottom.
• If you already use TabVault, your button keeps doing what it did; the TabVault page offers the popup once, with Use the popup and Keep. A new install starts with the popup. Settings, Toolbar button opens: Popup, Full page or Side panel.
• The TabVault page has three sections: Tabs, Notes and Recently closed, with their counts. Press 1, 2 or 3 to switch; each place remembers the one you were in.
• Tabs closed in a private (incognito) window are no longer kept in Recently closed.
```

The reviewer's questions this may raise: the popup is the extension's own page
(`app/index.html?popup=1`) and reads nothing new; it shows the site's notes from the extension's
storage, with nothing put on the web page. The `tabs`, `storage` and `activeTab` rows of section 5
need no change.

The store sentence offered to the owner for elsewhere (a post, the GitHub page):

```
Click the TabVault button for a small popup: type to find any open tab, switch to it, or close, group and move several at once; your notes for the site you are on are right there too.
```
