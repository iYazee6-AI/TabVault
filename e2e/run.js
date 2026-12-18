const { chromium } = require("playwright");
const path = require("path");
const fs = require("fs");

const REPO = path.join(__dirname, "..");
const ROOT = path.join(__dirname, ".tmp");
const EXT_DIR = path.join(ROOT, "ext");
const USER_DATA_DIR = path.join(ROOT, "userdata");
const DOWNLOAD_DIR = path.join(ROOT, "downloads");
// TABVAULT_E2E_PORT: the port of e2e/server.js (8765 by default), for a second run beside another one.
const PORT = Number(process.env.TABVAULT_E2E_PORT) || 8765;
const BASE = `http://localhost:${PORT}/test-pages`;
// TABVAULT_HEADLESS=1 runs Chromium in the new headless mode (channel "chromium", which loads
// extensions), so no window appears on the screen; the same switch as tools/screenshots.js.
const HEADLESS = process.env.TABVAULT_HEADLESS === "1";

const ORDER = ["A", "B", "C", "D", "E", "F", "G", "H", "I-a", "I-b", "J", "K", "L", "M", "N", "O", "P", "Q", "R", "S", "T", "U", "V", "W", "X", "Y", "Z", "AA", "AB", "AC", "AD", "AE", "AF", "AG", "AH", "TA", "TC", "TD", "TE", "TF", "TG", "NA", "NB", "NC", "ND", "NE", "NF", "NG", "NH", "NI", "NJ", "NK", "PA", "PC", "PB", "SA", "TB"];
// --only W,X (or TABVAULT_E2E_ONLY=W,X) runs just those scenarios. The shared fixtures and the
// steps between scenarios still run, so a scenario alone sees the same setup as in the full run.
const onlyArg = process.argv.indexOf("--only");
const ONLY = new Set(String((onlyArg > 0 && process.argv[onlyArg + 1]) || process.env.TABVAULT_E2E_ONLY || "").split(",").map((x) => x.trim()).filter(Boolean));
for (const id of ONLY) if (!ORDER.includes(id)) { console.error(`--only: no scenario ${id}`); process.exit(2); }
function want(id) { return ONLY.size === 0 || ONLY.has(id); }
const byId = new Map();
const consoleErrors = { worker: [], app: [] };

// Seeded up front so a run that crashes or exits early still reports which
// scenarios never got to run, instead of silently omitting them.
for (const id of ORDER) byId.set(id, { id, status: "NOT RUN", evidence: "harness did not reach this scenario" });

function record(id, status, evidence) {
  byId.set(id, { id, status, evidence });
  console.log(`\n[${status}] ${id}\n${evidence}\n`);
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

async function waitFor(fn, { timeout = 5000, interval = 100 } = {}) {
  const start = Date.now();
  let lastErr;
  for (;;) {
    try {
      const v = await fn();
      if (v) return v;
    } catch (e) {
      lastErr = e;
    }
    if (Date.now() - start > timeout) throw lastErr || new Error("waitFor: timed out");
    await new Promise((r) => setTimeout(r, interval));
  }
}

async function waitForTextContains(page, selector, substr, timeout = 5000) {
  await page.waitForFunction(
    ({ sel, s }) => {
      const el = document.querySelector(sel);
      return el && el.textContent && el.textContent.includes(s);
    },
    { sel: selector, s: substr },
    { timeout }
  );
  return page.$eval(selector, (el) => el.textContent);
}

function consoleErrorSnapshot() {
  return { app: consoleErrors.app.length, worker: consoleErrors.worker.length };
}
function newConsoleErrorsSince(snap) {
  return { app: consoleErrors.app.slice(snap.app), worker: consoleErrors.worker.slice(snap.worker) };
}

// A disconnected/crashed target throws various shapes of "gone" error
// depending on exactly when in its lifecycle it died; this environment's
// crash (see the note above scenario I-b) has been observed to produce all
// of these phrasings from Playwright.
function looksLikeDisconnect(err) {
  return /closed|destroyed|crashed|disconnected/i.test((err && err.message) || String(err));
}

// Builds a fresh copy of the extension under e2e/.tmp/ext, with Focus mode's optional
// host permission granted at install (below).
function buildExtensionCopy() {
  fs.rmSync(EXT_DIR, { recursive: true, force: true });
  fs.mkdirSync(EXT_DIR, { recursive: true });
  const entries = ["manifest.json", "background.js", "app", "lib", "icons"];
  for (const entry of entries) {
    fs.cpSync(path.join(REPO, entry), path.join(EXT_DIR, entry), { recursive: true });
  }
  // Focus mode (1.4) asks for <all_urls> at run time (optional_host_permissions); no one can
  // click Chrome's prompt here, so the copy grants it at install. AF walks the declined path
  // with self.focusPermissionOverride instead.
  const mf = path.join(EXT_DIR, "manifest.json");
  const m = JSON.parse(fs.readFileSync(mf, "utf8"));
  m.host_permissions = m.optional_host_permissions || [];
  delete m.optional_host_permissions;
  // Bookmarks (1.6) are an optional permission too: granted at install the same way, so AH can
  // reach chrome.bookmarks; the page still turns the feature on through its Settings switch.
  m.permissions = [...(m.permissions || []), ...(m.optional_permissions || [])];
  delete m.optional_permissions;
  fs.writeFileSync(mf, JSON.stringify(m, null, 2));
}

function attachPageListeners(page) {
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.app.push(`${page.url()}: ${msg.text()}`);
  });
  page.on("pageerror", (err) => consoleErrors.app.push(`${page.url()}: ${String(err)}`));
}

async function main() {
  let server = null;
  let context = null;
  let ownPrefix = null;
  let appPage = null;

  const attachedWorkers = new WeakSet();

  // Always re-acquires a live service worker handle rather than trusting a
  // handle captured once at launch: the extension's MV3 service worker can
  // be torn down and respawned by Chrome (idle recycling, or as a side
  // effect of the environment crash documented at scenario I-b), and a
  // stale handle throws "Target ... closed" even though the browser itself
  // is fine. Every chrome.* call in this file goes through this.
  async function worker() {
    let w = context.serviceWorkers()[0];
    if (!w) w = await context.waitForEvent("serviceworker", { timeout: 10000 });
    if (!attachedWorkers.has(w)) {
      attachedWorkers.add(w);
      w.on("console", (msg) => {
        if (msg.type() === "error") consoleErrors.worker.push(msg.text());
      });
      w.on("pageerror", (err) => consoleErrors.worker.push(String(err)));
    }
    return w;
  }

  // Launches (or relaunches) the persistent-context browser, loads the
  // extension, and opens the app page as a second tab of the harness's own
  // (sole, therefore focused) browser window. Opening the app page before any
  // fixture window matters: chrome.windows.create defaults to focused:true,
  // so opening the app page any later would attach it (via
  // context.newPage()) to whichever fixture window was created most
  // recently instead of the harness window. Assigns the outer context/
  // ownPrefix/appPage directly rather than returning them, since every
  // caller just wants those refreshed in place (including after a
  // mid-scenario relaunch).
  async function launchAndOpenApp() {
    // A relaunch reuses the profile, and Playwright's Chromium dies on the first download of a
    // relaunched profile whose History database already records one (H's export does). Dropping
    // History (the downloads table lives there) avoids it; no scenario reads browsing history.
    const profileDir = path.join(USER_DATA_DIR, "Default");
    if (fs.existsSync(profileDir)) {
      for (const f of fs.readdirSync(profileDir)) if (f.startsWith("History")) fs.rmSync(path.join(profileDir, f), { force: true });
    }
    context = await chromium.launchPersistentContext(USER_DATA_DIR, {
      headless: HEADLESS,
      ...(HEADLESS ? { channel: "chromium" } : {}),
      acceptDownloads: true,
      args: [
        `--disable-extensions-except=${EXT_DIR}`,
        `--load-extension=${EXT_DIR}`,
        // headless has a small virtual screen; windows.create bounds must fit it
        ...(HEADLESS ? ["--screen-info={0,0 1920x1200}"] : []),
      ],
    });

    const w = await worker();
    const id = new URL(w.url()).host;
    ownPrefix = `chrome-extension://${id}/`;

    appPage = await context.newPage();
    attachPageListeners(appPage);
    await appPage.goto(`chrome-extension://${id}/app/index.html`);
    await appPage.waitForSelector("#toolbar");
  }

  // Waits for the environment crash (see scenario I-b) to fully settle, then
  // relaunches if the browser is actually gone. An immediate connectivity
  // check right after a discard-triggering click can still read "connected"
  // for a moment before the process actually dies (observed take ~150-300ms
  // in standalone repros), so a bare check without first waiting can miss a
  // disconnect that is already in progress.
  async function settleAndRelaunchIfDisconnected(label) {
    await new Promise((r) => setTimeout(r, 1500));
    if (!(context.browser() && context.browser().isConnected())) {
      console.log(`\nBrowser disconnected${label ? ` ${label}` : ""}; relaunching.\n`);
      await context.close().catch(() => {});
      await launchAndOpenApp();
      return true;
    }
    return false;
  }

  // Exercises the exact chrome.tabs.discard() call restoreSession() makes
  // (app/dialogs.js: chrome.tabs.discard(id).catch(() => {})), in isolation
  // on a freshly created real tab, as supporting evidence when the real
  // Restore flow couldn't be observed live. A standalone repro sweep showed
  // discard()'s own resolved Tab object is reliably observable (8/8) --
  // the crash instead hits any FOLLOW-UP call, so this reads discard()'s
  // own return value directly rather than a separate chrome.tabs.get()/
  // query() afterward, which reliably loses the race (failed 5/5 in that
  // sweep, even issued a full 1.5 real seconds later). Even so, the crash's
  // exact timing is racy enough that starting a fresh window+tabs from
  // scratch can occasionally lose too (observed as Chrome's own "No tab
  // with id" once a crash from a previous attempt was still underway), so
  // this retries a few times, relaunching the browser in between.
  async function runIsolatedDiscardCheck(oneUrl, twoUrl) {
    let isolated = null;
    let lastErr = null;
    for (let attempt = 1; attempt <= 5 && !isolated; attempt++) {
      try {
        isolated = await (await worker()).evaluate(async (urls) => {
          const w = await chrome.windows.create({ url: urls, focused: false });
          await new Promise((r) => setTimeout(r, 500)); // let the fresh tabs finish navigating first
          const tabs = (await chrome.tabs.query({ windowId: w.id })).sort((a, b) => a.index - b.index);
          const nonFirst = tabs[1];
          const after = await chrome.tabs.discard(nonFirst.id);
          return { windowId: w.id, tabId: after.id, url: after.url, discarded: after.discarded };
        }, [oneUrl, twoUrl]);
        if (isolated.discarded !== true) {
          lastErr = new Error(`attempt ${attempt}: discarded was not true: ${JSON.stringify(isolated)}`);
          isolated = null;
        }
      } catch (e) {
        lastErr = new Error(`attempt ${attempt}: ${e.message}`);
      }
      if (!isolated) await settleAndRelaunchIfDisconnected("during the isolated discard check retry loop");
    }
    if (!isolated) throw new Error(`isolated chrome.tabs.discard() did not report discarded=true in 5 attempts; last error: ${lastErr && lastErr.message}`);
    return isolated;
  }

  try {
    fs.rmSync(USER_DATA_DIR, { recursive: true, force: true });
    fs.rmSync(DOWNLOAD_DIR, { recursive: true, force: true });
    fs.mkdirSync(ROOT, { recursive: true });
    fs.mkdirSync(DOWNLOAD_DIR, { recursive: true });

    buildExtensionCopy();

    server = await require("./server.js").start();

    // The machine's installed Google Chrome refuses --load-extension /
    // --disable-extensions-except entirely (chrome://extensions stays empty,
    // no serviceworker event ever fires). Playwright's own managed Chromium
    // (installed via `npx playwright install chromium`) honors the unpacked
    // extension flags normally, so it is used here instead of channel: "chrome".
    await launchAndOpenApp();

    const oneUrl = `${BASE}/one.html`;
    const twoUrl = `${BASE}/two.html`;
    const threeUrl = `${BASE}/three.html`;

    async function expectedCounts() {
      const w = await worker();
      return w.evaluate(async (prefix) => {
        const windows = await chrome.windows.getAll({ populate: true });
        let winCount = 0;
        let tabCount = 0;
        for (const win of windows) {
          const tabs = (win.tabs || []).filter((t) => !String(t.url || t.pendingUrl || "").startsWith(prefix));
          if (tabs.length === 0) continue;
          winCount++;
          tabCount += tabs.length;
        }
        return { winCount, tabCount };
      }, ownPrefix);
    }

    async function clearSelection() {
      await appPage.click("#sel-clear").catch(() => {});
    }

    // Unconditional cleanup after a scenario's try/catch: close an open dialog or menu, clear the
    // search and the selection, so a failure part-way through cannot leave state for the next one.
    async function resetUi() {
      try {
        if (await appPage.$eval("#dialog-backdrop", (n) => !n.hidden)) {
          await appPage.click("#dialog-backdrop", { position: { x: 5, y: 5 } });
          await waitFor(async () => appPage.$eval("#dialog-backdrop", (n) => n.hidden));
        }
      } catch (e) {
        console.log("  resetUi: dialog did not close: " + e.message);
      }
      if (await appPage.$("#more-menu:not([hidden]), #move-menu:not([hidden])").catch(() => null)) {
        await appPage.keyboard.press("Escape").catch(() => {});
      }
      await appPage.fill("#search", "").catch(() => {});
      if (await appPage.$("#selbar:not([hidden])").catch(() => null)) await clearSelection();
      // 1.9: every scenario starts on the Tabs section.
      await appPage.evaluate(() => window.TabVaultApp.setSection("tabs")).catch(() => {});
    }

    // Export, Import, Settings and Help live in the header's "⋯" menu since 1.1.
    async function openMenuItem(selector) {
      await appPage.click("#btn-more");
      await appPage.click(selector);
    }

    // ---------------------------------------------------------------
    // Fixtures: two windows created directly via the service worker, with
    // window B's "two" tab placed in a blue "Grp" group.
    // ---------------------------------------------------------------
    const winB = await (await worker()).evaluate((urls) => chrome.windows.create({ url: urls }), [oneUrl, twoUrl]);
    // A newer Chromium can answer windows.create before its tabs carry their URL (only pendingUrl),
    // so the fixture waits until both tabs have committed theirs.
    let tabsB = await waitFor(async () => {
      const ts = await (await worker()).evaluate((id) => chrome.tabs.query({ windowId: id }), winB.id);
      return ts.length === 2 && ts.every((t) => t.url && t.url.endsWith(".html")) ? ts : null;
    }, { timeout: 15000 });
    tabsB.sort((a, b) => a.index - b.index);
    const oneInB = tabsB.find((t) => t.url.endsWith("one.html"));
    const twoInB = tabsB.find((t) => t.url.endsWith("two.html"));
    const grpGroupId = await (await worker()).evaluate((tabId) => chrome.tabs.group({ tabIds: [tabId] }), twoInB.id);
    await (await worker()).evaluate((gid) => chrome.tabGroups.update(gid, { title: "Grp", color: "blue" }), grpGroupId);

    const winC = await (await worker()).evaluate((urls) => chrome.windows.create({ url: urls }), [threeUrl, oneUrl]);

    await appPage.evaluate(() => window.TabVaultApp.refresh());
    await appPage.waitForSelector(".window");

    // ---------------------------------------------------------------
    // A. Initial listing
    // ---------------------------------------------------------------
    if (want("A")) try {
      await appPage.waitForFunction(() => document.querySelectorAll("#grid .window").length >= 2);
      const cols = await appPage.$$eval(".window", (nodes) =>
        nodes.map((n) => ({ window: n.dataset.window, count: n.querySelector(".whead .count")?.textContent }))
      );
      const colB = cols.find((c) => Number(c.window) === winB.id);
      const colC = cols.find((c) => Number(c.window) === winC.id);
      assert(colB && colB.count === "2", `window B column missing or wrong count: ${JSON.stringify(cols)}`);
      assert(colC && colC.count === "2", `window C column missing or wrong count: ${JSON.stringify(cols)}`);

      const groupTitles = await appPage.$$eval(".group .gtitle", (nodes) => nodes.map((n) => n.textContent));
      assert(groupTitles.includes("Grp"), `no group titled "Grp": ${JSON.stringify(groupTitles)}`);

      const expected = await expectedCounts();
      const countsText = await appPage.$eval("#counts", (el) => el.textContent);
      assert(
        countsText === `${expected.winCount} win · ${expected.tabCount} tabs`,
        `counts text "${countsText}" did not match expected ${JSON.stringify(expected)}`
      );

      fs.mkdirSync(ROOT, { recursive: true });
      await appPage.screenshot({ path: path.join(ROOT, "main-page.png") });

      record("A", "PASS", `columns=${JSON.stringify(cols)}, groups=${JSON.stringify(groupTitles)}, counts="${countsText}" (expected ${JSON.stringify(expected)}). Screenshot: main-page.png`);
    } catch (e) {
      record("A", "FAIL", e.message);
    }

    // ---------------------------------------------------------------
    // B. Search + Escape
    // ---------------------------------------------------------------
    if (want("B")) try {
      const expected = await expectedCounts();
      await appPage.fill("#search", "three");
      const countsText = await waitForTextContains(appPage, "#counts", " of ");
      assert(countsText === `${expected.winCount} win · 1 of ${expected.tabCount} tabs`, `counts text after search = "${countsText}"`);
      const visibleRows = await appPage.$$eval("#grid .tab", (nodes) => nodes.length);
      assert(visibleRows === 1, `expected 1 visible tab row, got ${visibleRows}`);
      const visibleTabId = await appPage.$eval("#grid .tab", (el) => el.dataset.tab);
      const threeTabsNow = await (await worker()).evaluate((url) => chrome.tabs.query({ url }), threeUrl);
      assert(threeTabsNow.length === 1, `expected exactly one three.html tab at this point, found ${threeTabsNow.length}`);
      assert(Number(visibleTabId) === threeTabsNow[0].id, `visible row's data-tab (${visibleTabId}) is not the three.html tab (${threeTabsNow[0].id})`);

      await appPage.focus("#search");
      await appPage.keyboard.press("Escape");
      await waitFor(async () => (await appPage.$eval("#search", (el) => el.value)) === "");
      const countsAfter = await appPage.$eval("#counts", (el) => el.textContent);
      assert(countsAfter === `${expected.winCount} win · ${expected.tabCount} tabs`, `counts after Escape = "${countsAfter}"`);

      record("B", "PASS", `search "three" -> counts="${countsText}", visible row data-tab=${visibleTabId} (matches three.html tab ${threeTabsNow[0].id}); Escape -> search cleared, counts="${countsAfter}"`);
    } catch (e) {
      record("B", "FAIL", e.message);
    }

    // ---------------------------------------------------------------
    // C. Move via "Move to…"
    // ---------------------------------------------------------------
    if (want("C")) try {
      await clearSelection();
      await appPage.click(`.tab[data-tab="${oneInB.id}"] input[type=checkbox]`);
      await appPage.click("#move-btn");
      await appPage.click(`#move-menu button[data-target="${winC.id}"]`);
      const moved = await waitFor(async () => {
        const t = await (await worker()).evaluate((id) => chrome.tabs.get(id), oneInB.id);
        return t.windowId === winC.id ? t : null;
      });
      assert(moved.windowId === winC.id, `tab did not move: ${JSON.stringify(moved)}`);
      record("C", "PASS", `moved tab ${oneInB.id} (one.html) from window ${winB.id} to window ${winC.id}; chrome.tabs.get confirms windowId=${moved.windowId}`);
    } catch (e) {
      record("C", "FAIL", e.message);
    }

    // ---------------------------------------------------------------
    // D. Drag row onto another window's column
    // ---------------------------------------------------------------
    if (want("D")) try {
      // C's move re-renders the grid; a drag that starts while a row is being replaced is lost
      // (the failures D had on a busy machine). Settle the page first, and drag once more if the
      // first drop did not land; the assertions below are unchanged.
      const dragOnce = async () => {
        await appPage.evaluate(() => window.TabVaultApp.refresh());
        await appPage.waitForTimeout(300);
        await appPage.locator(`.tab[data-tab="${twoInB.id}"]`).dragTo(appPage.locator(`.window[data-window="${winC.id}"] .whead`));
      };
      const landed = async () => (await (await worker()).evaluate((id) => chrome.tabs.get(id), twoInB.id)).windowId === winC.id;
      await dragOnce();
      if (!(await waitFor(landed, { timeout: 3000 }).catch(() => false))) await dragOnce();
      const moved = await waitFor(async () => {
        const t = await (await worker()).evaluate((id) => chrome.tabs.get(id), twoInB.id);
        return t.windowId === winC.id && t.groupId === -1 ? t : null;
      });
      assert(moved.windowId === winC.id, `tab did not move to window C: ${JSON.stringify(moved)}`);
      assert(moved.groupId === -1, `tab still grouped after drag: ${JSON.stringify(moved)}`);
      const winBGone = await (await worker()).evaluate((id) => chrome.windows.get(id).then(() => false, () => true), winB.id);
      record("D", "PASS", `dragged tab ${twoInB.id} (two.html) onto window ${winC.id}: windowId=${moved.windowId}, groupId=${moved.groupId} (ungrouped). Source window ${winB.id} auto-closed=${winBGone}`);
    } catch (e) {
      record("D", "FAIL", e.message);
    }

    // ---------------------------------------------------------------
    // E. Select two tabs, Close
    // ---------------------------------------------------------------
    if (want("E")) try {
      const tabsC = await (await worker()).evaluate((id) => chrome.tabs.query({ windowId: id }), winC.id);
      const threeTab = tabsC.find((t) => t.url.endsWith("three.html"));
      const oneTabs = tabsC.filter((t) => t.url.endsWith("one.html")).sort((a, b) => a.id - b.id);
      const toClose = oneTabs[0];

      await clearSelection();
      await appPage.click(`.tab[data-tab="${threeTab.id}"] input[type=checkbox]`);
      await appPage.click(`.tab[data-tab="${toClose.id}"] input[type=checkbox]`);
      await appPage.click("#sel-close");

      await waitFor(async () => {
        const w = await worker();
        const stillThere = await w.evaluate((ids) => Promise.all(ids.map((id) => chrome.tabs.get(id).then(() => true, () => false))), [threeTab.id, toClose.id]);
        return stillThere.every((x) => x === false);
      });
      record("E", "PASS", `closed tabs ${threeTab.id} (three.html) and ${toClose.id} (one.html); both gone per chrome.tabs.get`);
    } catch (e) {
      record("E", "FAIL", e.message);
    }

    // ---------------------------------------------------------------
    // F. Group + rename + color
    // ---------------------------------------------------------------
    if (want("F")) try {
      await appPage.evaluate(() => window.TabVaultApp.refresh());
      const tabsC = await (await worker()).evaluate((id) => chrome.tabs.query({ windowId: id }), winC.id);
      assert(tabsC.length === 2, `expected exactly 2 tabs in window C before grouping, got ${tabsC.length}: ${JSON.stringify(tabsC.map((t) => t.url))}`);

      await clearSelection();
      for (const t of tabsC) await appPage.click(`.tab[data-tab="${t.id}"] input[type=checkbox]`);
      await appPage.click("#sel-group");

      await appPage.waitForSelector(".group");
      await appPage.click('.group .ghead button[title="Rename group"]');
      const input = appPage.locator(".group .ghead input[type=text]");
      await input.fill("Renamed");
      await input.press("Enter");
      await waitForTextContains(appPage, ".group .gtitle", "Renamed");
      const before = (await (await worker()).evaluate(() => chrome.tabGroups.query({ title: "Renamed" })))[0];
      const target = before.color === "purple" ? "cyan" : "purple";
      await appPage.click(".group .ghead .gdot");
      await appPage.click(`.group .swatches button[data-color="${target}"]`);

      const groups = await waitFor(async () => {
        const gs = await (await worker()).evaluate(() => chrome.tabGroups.query({ title: "Renamed" }));
        return gs.length === 1 && gs[0].color === target ? gs : null;
      });
      record("F", "PASS", `grouped tabs ${tabsC.map((t) => t.id).join(",")}, renamed to "Renamed", colour ${before.color} -> ${target} via the colour dots; chrome.tabGroups.query confirms ${JSON.stringify(groups)}`);
    } catch (e) {
      record("F", "FAIL", e.message);
    }

    // ---------------------------------------------------------------
    // G. Duplicates
    // ---------------------------------------------------------------
    if (want("G")) try {
      await (await worker()).evaluate(({ windowId, url }) => Promise.all([1, 2].map(() => chrome.tabs.create({ windowId, url, active: false }))), { windowId: winC.id, url: oneUrl });
      await appPage.evaluate(() => window.TabVaultApp.refresh());

      await appPage.click("#btn-dupes");
      await appPage.waitForSelector("#dialog h2");
      const headerText = await waitForTextContains(appPage, "#dialog .muted", "duplicated URL");
      assert(headerText.includes("1 duplicated URL"), `duplicates header = "${headerText}"`);
      const rowCount = await appPage.$$eval("#dialog table tr", (rows) => rows.length - 1); // minus header row
      assert(rowCount === 3, `expected 3 duplicate rows, got ${rowCount}`);
      const expectedLabel = await (await worker()).evaluate(async (windowId) => {
        const { windowNames = {} } = await chrome.storage.local.get("windowNames");
        const [active] = await chrome.tabs.query({ windowId, active: true });
        return new Map(Object.entries(windowNames)).get(String(windowId)) || (active && (active.title || active.url)) || "";
      }, winC.id);
      const windowCells = await appPage.$$eval("#dialog table td.wcell", (cells) => cells.map((c) => c.textContent));
      assert(expectedLabel && windowCells.length === 3 && windowCells.every((c) => c === expectedLabel.slice(0, 40) && !/^[0-9]+$/.test(c)), 'Window column = ' + JSON.stringify(windowCells) + ', expected the window label ' + JSON.stringify(expectedLabel));
      const closeCount = rowCount - 1;
      const checked = await appPage.$$eval("#dialog table input[type=checkbox]", (bs) => bs.filter((b) => b.checked).length);
      const keptMarks = await appPage.$$eval("#dialog table .kept", (ks) => ks.length);
      assert(checked === closeCount && keptMarks === 1, `expected ${closeCount} checked rows and 1 kept marker, got ${checked} and ${keptMarks}`);

      await appPage.click(`#dialog button:has-text("Close ${closeCount} selected")`);
      const remaining = await waitFor(async () => {
        const tabs = await (await worker()).evaluate((url) => chrome.tabs.query({ url }), oneUrl);
        return tabs.length === 1 ? tabs : null;
      });
      record("G", "PASS", `header="${headerText}", duplicate rows=${rowCount}, Window column=${JSON.stringify(windowCells)}; clicked "Close ${closeCount} selected" -> exactly ${remaining.length} one.html tab remains (id=${remaining[0].id})`);
    } catch (e) {
      record("G", "FAIL", e.message);
    }

    // Close the harness window's leftover blank tab (Playwright's initial
    // about:blank tab) before exporting. This makes window C's clone the
    // *only* window Import has to restore, which matters for scenario I-b:
    // the chrome.tabs.discard() environment crash there interrupts whatever
    // window's steps are in progress when it hits, so a second window's
    // createWindow step -- and the "Import complete" screen -- would never
    // happen if the discard-requiring window weren't the only (and so also
    // the last) one restored.
    {
      const appTab = (await (await worker()).evaluate((prefix) => chrome.tabs.query({ url: prefix + "*" }), ownPrefix))[0];
      const blanks = await (await worker()).evaluate(
        ({ windowId, appTabId }) => chrome.tabs.query({ windowId }).then((tabs) => tabs.filter((t) => t.id !== appTabId).map((t) => t.id)),
        { windowId: appTab.windowId, appTabId: appTab.id }
      );
      if (blanks.length) await (await worker()).evaluate((ids) => chrome.tabs.remove(ids), blanks);
      await appPage.evaluate(() => window.TabVaultApp.refresh());
    }

    // ---------------------------------------------------------------
    // H. Export
    // ---------------------------------------------------------------
    let exportedJson = null;
    let exportedFilePath = null;
    if (want("H")) try {
      // Force a refresh: G's fixture mutations went through sw.evaluate/direct
      // chrome.* calls outside the app's own click handlers, so state.session
      // may still reflect an intermediate point in G (e.g. right after the two
      // extra duplicate tabs were added, before "Close 2 duplicates" ran) if
      // we rely on the page's own 100ms debounced refresh alone.
      await appPage.evaluate(() => window.TabVaultApp.refresh());
      await openMenuItem("#btn-export");
      await appPage.waitForSelector("#dialog h2");
      const downloadPromise = appPage.waitForEvent("download");
      await appPage.click('#dialog button:has-text("Download JSON")');
      const download = await downloadPromise;
      const suggested = download.suggestedFilename();
      exportedFilePath = path.join(DOWNLOAD_DIR, suggested);
      await download.saveAs(exportedFilePath);
      exportedJson = JSON.parse(fs.readFileSync(exportedFilePath, "utf8"));

      assert(exportedJson.schema === 1, `schema = ${exportedJson.schema}`);
      assert(exportedJson.app && exportedJson.app.name === "TabVault", `app.name = ${JSON.stringify(exportedJson.app)}`);

      const expected = await expectedCounts();
      const gotWindows = exportedJson.windows.length;
      const gotTabs = exportedJson.windows.reduce((n, w) => n + w.tabs.length, 0);
      assert(gotWindows === expected.winCount, `exported window count ${gotWindows} != live ${expected.winCount}`);
      assert(gotTabs === expected.tabCount, `exported tab count ${gotTabs} != live ${expected.tabCount}`);
      assert(gotWindows === 1, `expected exactly 1 exported window (the harness's blank tab was closed above), got ${gotWindows}`);

      await appPage.click("#dialog-backdrop", { position: { x: 5, y: 5 } }).catch(() => {});
      record("H", "PASS", `downloaded "${suggested}", schema=${exportedJson.schema}, app.name="${exportedJson.app.name}", windows=${gotWindows}, tabs=${gotTabs} (matches live ${JSON.stringify(expected)})`);
    } catch (e) {
      record("H", "FAIL", e.message);
    }

    // ---------------------------------------------------------------
    // I-a / I-b. Import
    //
    // NOTE ON ENVIRONMENT LIMITATION (see e2e/README.md for the full
    // writeup): calling chrome.tabs.discard() from the extension while
    // Playwright's Chromium is CDP-attached disconnects the entire browser
    // process, typically within ~150-300ms of the call. This was isolated
    // with several standalone repro scripts making a bare
    // chrome.tabs.discard() call directly (no Import, no TabVault code
    // involved at all): an active tab opened via context.newPage(), a
    // background tab created purely via chrome.tabs.create with no
    // Playwright Page object, and one inside a tab group -- all crash
    // identically. Racing it live was tried four ways (a tight sequential
    // poll, an 80-wide concurrent burst of reads issued the instant a
    // click's promise resolves, a MutationObserver running entirely in-page
    // so no Node<->CDP round trip is needed until the final read, and a
    // full-session-restore-on-relaunch recovery) and none reliably observed
    // a post-click chrome.* result. This is a genuine Playwright/Chromium
    // defect, not a TabVault bug or a harness bug in the usual sense.
    //
    // Task 8's settings.lazyRestore (app/dialogs.js, lib/restore-plan.js)
    // gives this harness a way to test Import for real without hitting that
    // crash at all: with lazy loading off, restoreSession() makes no
    // chrome.tabs.discard() calls. So:
    //   I-a (must PASS): lazy loading OFF. The real Restore flow is driven
    //     to completion and its outcome is verified live and for real --
    //     restored windows, tab URLs in order, pinned state, the recreated
    //     group's title/color, and the result dialog's reported counts.
    //   I-b (PASS or LIMITED, never silently skipped): lazy loading back ON
    //     (the default), so this exercises the actual discardTab step and
    //     therefore the actual crash. If the browser survives, the same
    //     kind of live discarded=true assertion I-a makes for URLs/groups is
    //     required to pass here too. If it doesn't (the expected outcome in
    //     this environment), the part is marked LIMITED -- not PASS, not
    //     silently green -- with the isolated discard check (which exercises
    //     the identical chrome.tabs.discard() call outside the crash-prone
    //     multi-step flow) run as supporting evidence, and the browser is
    //     relaunched so J, K, L can continue.
    // Full step-by-step plan generation, including that `discard: false`
    // emits no discardTab steps at all, is independently covered by the
    // already-passing unit test test/restore-plan.test.js.
    // ---------------------------------------------------------------

    async function setLazyRestore(wanted) {
      await openMenuItem("#btn-settings");
      await appPage.waitForSelector("#dialog h2");
      const lazyCheckbox = appPage.locator("#dialog label", { hasText: "lazy" }).locator("input[type=checkbox]");
      if (wanted) await lazyCheckbox.check();
      else await lazyCheckbox.uncheck();
      await appPage.click('#dialog button:has-text("Save")');
      await waitFor(async () => {
        const stored = await (await worker()).evaluate(() => chrome.storage.local.get("settings"));
        const lazy = stored.settings && stored.settings.lazyRestore !== false;
        return lazy === wanted;
      });
    }

    // ---------------------------------------------------------------
    // I-a. Import with lazy loading OFF: real, live restore verification
    // ---------------------------------------------------------------
    if (want("I-a")) try {
      assert(exportedFilePath, "no exported file from scenario H to import");
      await setLazyRestore(false);

      const beforeIds = (await (await worker()).evaluate(() => chrome.windows.getAll())).map((w) => w.id);
      const errSnap = consoleErrorSnapshot();

      await appPage.setInputFiles("#import-file", exportedFilePath);
      await appPage.waitForSelector("#dialog h2");
      await waitForTextContains(appPage, "#dialog h2", "choose windows to restore");
      const rows = await appPage.$$eval("#dialog .list label", (nodes) => nodes.map((n) => n.textContent));
      assert(rows.length === exportedJson.windows.length, `import dialog listed ${rows.length} window row(s), expected ${exportedJson.windows.length}: ${JSON.stringify(rows)}`);
      await appPage.click('#dialog button:has-text("Restore selected windows")');
      await waitForTextContains(appPage, "#dialog h2", "complete", 15000);

      const newErrors = newConsoleErrorsSince(errSnap);
      assert(newErrors.app.length === 0 && newErrors.worker.length === 0, `console errors appeared during restore: ${JSON.stringify(newErrors)}`);

      const resultText = await appPage.$eval("#dialog", (el) => el.textContent);
      assert(resultText.includes("Restored 1 windows and 2 tabs."), `result dialog did not report the expected restored counts: "${resultText}"`);
      assert(!resultText.includes("tabs load when you open them"), `result dialog still claims lazy loading, but it was off: "${resultText}"`);
      await appPage.click("#dialog-backdrop", { position: { x: 5, y: 5 } }).catch(() => {});

      const newWindows = await (await worker()).evaluate(async (beforeIdsArg) => {
        const beforeSet = new Set(beforeIdsArg);
        const windows = await chrome.windows.getAll({ populate: true });
        return windows.filter((w) => !beforeSet.has(w.id));
      }, beforeIds);
      assert(newWindows.length === 1, `expected exactly 1 new window, got ${newWindows.length}: ${JSON.stringify(newWindows.map((w) => w.id))}`);
      const newWin = newWindows[0];
      // With lazy loading off nothing waits for the addresses: a tab made a moment ago may still
      // report url "" with a pendingUrl on a busy machine (seen 2026-12-16). The URLs are compared
      // once every tab has committed one (at most 10 s), and must then be exactly the expected ones.
      await waitFor(async () => (await (await worker()).evaluate((id) => chrome.tabs.query({ windowId: id }), newWin.id)).every((t) => t.url && !t.pendingUrl), { timeout: 10000 }).catch(() => {});
      const tabs = (await (await worker()).evaluate((id) => chrome.tabs.query({ windowId: id }), newWin.id)).sort((a, b) => a.index - b.index);

      const expectedTabs = exportedJson.windows[0].tabs;
      const actualUrls = tabs.map((t) => t.url);
      const expectedUrls = expectedTabs.map((t) => t.url);
      assert(JSON.stringify(actualUrls) === JSON.stringify(expectedUrls), `restored URLs in order ${JSON.stringify(actualUrls)} != expected ${JSON.stringify(expectedUrls)}`);

      const actualPinned = tabs.map((t) => Boolean(t.pinned));
      const expectedPinned = expectedTabs.map((t) => Boolean(t.pinned));
      assert(JSON.stringify(actualPinned) === JSON.stringify(expectedPinned), `restored pinned state ${JSON.stringify(actualPinned)} != expected ${JSON.stringify(expectedPinned)}`);

      const discardedTabs = tabs.filter((t) => t.discarded);
      assert(discardedTabs.length === 0, `a tab was discarded even though lazy loading was off: ${JSON.stringify(tabs.map((t) => ({ id: t.id, discarded: t.discarded })))}`);

      const expectedGroup = exportedJson.windows[0].groups[0];
      assert(expectedGroup, "fixture export unexpectedly has no group to check against");
      const groups = await (await worker()).evaluate((windowId) => chrome.tabGroups.query({ windowId }), newWin.id);
      assert(groups.length === 1, `expected exactly 1 restored group, got ${groups.length}: ${JSON.stringify(groups)}`);
      assert(groups[0].title === expectedGroup.title, `restored group title "${groups[0].title}" != expected "${expectedGroup.title}"`);
      assert(groups[0].color === expectedGroup.color, `restored group color "${groups[0].color}" != expected "${expectedGroup.color}"`);

      record(
        "I-a",
        "PASS",
        `lazy loading off; import dialog listed ${rows.length} window row(s); result dialog: "${resultText.trim().replace(/\s+/g, " ")}"; new window ${newWin.id} has URLs in order ${JSON.stringify(actualUrls)} (expected ${JSON.stringify(expectedUrls)}), pinned ${JSON.stringify(actualPinned)}, 0 discarded tabs, group ${JSON.stringify(groups[0])} (expected title "${expectedGroup.title}" color "${expectedGroup.color}"); 0 new console errors.`
      );
    } catch (e) {
      record("I-a", "FAIL", e.message);
    }

    // ---------------------------------------------------------------
    // I-b. Import with lazy loading back ON: the real discardTab step, which
    // is expected to crash this environment (see the note above)
    // ---------------------------------------------------------------
    if (want("I-b")) try {
      assert(exportedFilePath, "no exported file from scenario H to import");
      await setLazyRestore(true);

      const beforeIds = (await (await worker()).evaluate(() => chrome.windows.getAll())).map((w) => w.id);
      const errSnap = consoleErrorSnapshot();

      await appPage.setInputFiles("#import-file", exportedFilePath);
      await appPage.waitForSelector("#dialog h2");
      await waitForTextContains(appPage, "#dialog h2", "choose windows to restore");
      await appPage.click('#dialog button:has-text("Restore selected windows")');

      let crashed = false;
      let v = null;
      // Evidence only: what the old read, in the instant after the click, would have seen.
      const early = await (await worker()).evaluate(async (beforeIdsArg) => {
        const beforeSet = new Set(beforeIdsArg);
        const out = [];
        for (const w of (await chrome.windows.getAll({ populate: true })).filter((x) => !beforeSet.has(x.id))) {
          const tabs = w.tabs.slice().sort((a, b) => a.index - b.index);
          for (let i = 1; i < tabs.length; i++) out.push({ index: i, discarded: tabs[i].discarded, url: tabs[i].url ? "set" : "none", pending: Boolean(tabs[i].pendingUrl) });
        }
        return out;
      }, beforeIds).catch(() => "unreadable");
      try {
        // The flags are read once the restore has finished (its result dialog), never in the
        // instant after the click: since 1.8.0 a restored tab is unloaded only after Chrome reports
        // its address (restoreSession waits up to 5 s a tab), so a read right after the click can
        // come before the last discard on a busy machine (seen 2026-12-16: one tab
        // discarded=false at the read). A crash while waiting is caught below as before.
        await waitForTextContains(appPage, "#dialog h2", "complete", 30000);
        v = await (await worker()).evaluate(async (beforeIdsArg) => {
          const beforeSet = new Set(beforeIdsArg);
          const windows = await chrome.windows.getAll({ populate: true });
          const newWindows = windows.filter((w) => !beforeSet.has(w.id));
          const discardFlags = [];
          for (const w of newWindows) {
            const tabs = w.tabs.slice().sort((a, b) => a.index - b.index);
            for (let i = 1; i < tabs.length; i++) discardFlags.push({ id: tabs[i].id, index: i, discarded: tabs[i].discarded });
          }
          return { newWindowCount: newWindows.length, discardFlags };
        }, beforeIds);
      } catch (e) {
        if (looksLikeDisconnect(e) || !(context.browser() && context.browser().isConnected())) crashed = true;
        else throw e;
      }
      if (!crashed && !(context.browser() && context.browser().isConnected())) crashed = true;

      const newErrors = newConsoleErrorsSince(errSnap);
      const hadConsoleErrors = newErrors.app.length > 0 || newErrors.worker.length > 0;

      if (hadConsoleErrors) {
        record("I-b", "FAIL", `console errors appeared between the Restore click and the outcome (this overrides what would otherwise be a LIMITED environment-crash result): ${JSON.stringify(newErrors)}`);
      } else if (crashed) {
        let isolatedEvidence;
        try {
          await settleAndRelaunchIfDisconnected("after the real Restore click with lazy loading on (expected)");
          const isolated = await runIsolatedDiscardCheck(oneUrl, twoUrl);
          isolatedEvidence = `Isolated chrome.tabs.discard() on a fresh real tab reliably reported discarded=true: ${JSON.stringify(isolated)}.`;
        } catch (e) {
          isolatedEvidence = `Isolated discard check (supporting evidence) also failed: ${e.message}`;
        }
        record("I-b", "LIMITED", `chrome.tabs.discard crashes Playwright's Chromium in this environment; discard verified in isolation. ${isolatedEvidence}`);
      } else {
        assert(v.newWindowCount > 0, "browser survived but no new windows appeared after import");
        assert(v.discardFlags.length > 0, "browser survived but there were no non-first tabs to check discard on");
        const allDiscarded = v.discardFlags.every((d) => d.discarded);
        if (allDiscarded) {
          record("I-b", "PASS", `browser survived the real Restore click with lazy loading on; ${v.newWindowCount} new window(s), non-first tabs report discarded=true: ${JSON.stringify(v.discardFlags)} once the restore had finished (read in the instant after the click: ${JSON.stringify(early)}); 0 new console errors.`);
        } else {
          record("I-b", "FAIL", `browser survived but not all non-first tabs were discarded once the restore had finished: ${JSON.stringify(v.discardFlags)} (in the instant after the click: ${JSON.stringify(early)})`);
        }
      }
    } catch (e) {
      record("I-b", "FAIL", e.message);
    }

    // Whichever path I-b took, make sure the browser is alive before J/K/L:
    // the crashed branch above already relaunches, but the isolated check's
    // own last (successful) attempt could itself be moments from crashing
    // again, same as after the main Restore click.
    await settleAndRelaunchIfDisconnected("after scenario I-b");
    // Playwright 1.65's Chromium survives chrome.tabs.discard, so I-b can PASS live and leave its
    // Restore result dialog open (a crash and relaunch used to close it): close it before J.
    await resetUi().catch(() => {});

    // ---------------------------------------------------------------
    // J. Snapshot now / delete / keep-unkeep
    // ---------------------------------------------------------------
    if (want("J")) try {
      await appPage.click("#btn-snapshots");
      await appPage.waitForSelector("#dialog h2");

      await appPage.click('#dialog button:has-text("Snapshot now")');
      const snap1 = await waitFor(async () => {
        const { snapshots = [] } = await (await worker()).evaluate(() => chrome.storage.local.get("snapIndex").then((r) => ({ snapshots: r.snapIndex || [] })));
        return snapshots.find((s) => s.reason === "manual" && s.pinned) || null;
      });
      await waitForTextContains(appPage, `[data-snapshot="${snap1.id}"]`, "manual");
      const row1Text = await appPage.$eval(`[data-snapshot="${snap1.id}"]`, (el) => el.textContent);
      assert(row1Text.includes("manual") && row1Text.includes("kept"), `first snapshot row text = "${row1Text}"`);

      fs.mkdirSync(ROOT, { recursive: true });
      await appPage.screenshot({ path: path.join(ROOT, "snapshots-dialog.png") });

      await appPage.click(`[data-snapshot="${snap1.id}"] button:has-text("Delete")`);
      await waitFor(async () => (await appPage.$(`[data-snapshot="${snap1.id}"]`)) === null);
      const gone = await (await worker()).evaluate((id) => chrome.storage.local.get("snapIndex").then((r) => ({ snapshots: r.snapIndex || [] })).then((r) => !(r.snapshots || []).some((s) => s.id === id)), snap1.id);
      assert(gone, "deleted snapshot still present in storage");

      await appPage.click('#dialog button:has-text("Snapshot now")');
      const snap2 = await waitFor(async () => {
        const { snapshots = [] } = await (await worker()).evaluate(() => chrome.storage.local.get("snapIndex").then((r) => ({ snapshots: r.snapIndex || [] })));
        return snapshots.find((s) => s.reason === "manual" && s.pinned) || null;
      });
      await waitForTextContains(appPage, `[data-snapshot="${snap2.id}"]`, "manual");

      await appPage.click(`[data-snapshot="${snap2.id}"] button:has-text("Unkeep")`);
      await waitFor(async () => {
        const { snapshots = [] } = await (await worker()).evaluate(() => chrome.storage.local.get("snapIndex").then((r) => ({ snapshots: r.snapIndex || [] })));
        const s = snapshots.find((x) => x.id === snap2.id);
        return s && s.pinned === false;
      });
      await waitForTextContains(appPage, `[data-snapshot="${snap2.id}"]`, "Keep");

      await appPage.click(`[data-snapshot="${snap2.id}"] button:has-text("Keep")`);
      await waitFor(async () => {
        const { snapshots = [] } = await (await worker()).evaluate(() => chrome.storage.local.get("snapIndex").then((r) => ({ snapshots: r.snapIndex || [] })));
        const s = snapshots.find((x) => x.id === snap2.id);
        return s && s.pinned === true;
      });
      await waitForTextContains(appPage, `[data-snapshot="${snap2.id}"]`, "Unkeep");

      await appPage.click("#dialog-backdrop", { position: { x: 5, y: 5 } }).catch(() => {});
      record(
        "J",
        "PASS",
        `snapshot ${snap1.id}: reason=manual, kept marker shown, deleted (storage confirms). snapshot ${snap2.id}: Unkeep -> pinned=false ("Keep" shown), Keep -> pinned=true ("Unkeep" shown). Screenshot: snapshots-dialog.png`
      );
    } catch (e) {
      record("J", "FAIL", e.message);
    }

    // ---------------------------------------------------------------
    // 1.1 Console scenarios M-R. They share one fresh fixture window,
    // created here because I-b may have relaunched the browser, which
    // leaves no earlier fixture window behind.
    // ---------------------------------------------------------------
    let winM = null;
    let tabsM = [];
    try {
      winM = await (await worker()).evaluate((urls) => chrome.windows.create({ url: urls, focused: false }), [oneUrl, twoUrl, threeUrl]);
      tabsM = await waitFor(async () => {
        const ts = await (await worker()).evaluate((id) => chrome.tabs.query({ windowId: id }), winM.id);
        return ts.length === 3 && ts.every((t) => String(t.url || "").startsWith(BASE)) ? ts.sort((a, b) => a.index - b.index) : null;
      }, { timeout: 15000 });
      await appPage.evaluate(() => window.TabVaultApp.refresh());
      await appPage.waitForSelector(`.window[data-window="${winM.id}"]`);
    } catch (e) {
      console.log(`M-R fixture window could not be created: ${e.message}`);
    }

    const LIGHT_G = "rgb(247, 247, 245)"; // --g light #F7F7F5
    const DARK_G = "rgb(19, 21, 24)"; // --g dark #131518
    const bodyBg = () => appPage.evaluate(() => getComputedStyle(document.body).backgroundColor);
    async function setAppearance(value) {
      await openMenuItem("#btn-settings");
      await appPage.waitForSelector("#dialog h2");
      await appPage.selectOption('#dialog select[aria-label="Appearance"]', value);
      await appPage.click('#dialog button:has-text("Save")');
      await waitFor(async () => (await appPage.evaluate(() => document.documentElement.dataset.theme)) === value);
    }
    async function blurAll() {
      await appPage.evaluate(() => { if (document.activeElement) document.activeElement.blur(); });
    }

    // ---------------------------------------------------------------
    // M. Dark theme via the Settings override
    // ---------------------------------------------------------------
    if (want("M")) try {
      await appPage.emulateMedia({ colorScheme: "light" });
      await setAppearance("dark");
      const darkBg = await bodyBg();
      assert(darkBg === DARK_G, `Appearance dark: body background ${darkBg}, expected ${DARK_G}`);
      const mirror = await appPage.evaluate(() => localStorage.getItem("tabvault.theme"));
      assert(mirror === "dark", `localStorage mirror = ${JSON.stringify(mirror)}`);
      await appPage.reload();
      await appPage.waitForSelector("#toolbar");
      const bootTheme = await appPage.evaluate(() => document.documentElement.dataset.theme);
      const bootBg = await bodyBg();
      assert(bootTheme === "dark" && bootBg === DARK_G, `after reload: data-theme=${bootTheme}, background ${bootBg}`);
      await appPage.waitForSelector(".window");

      await appPage.emulateMedia({ colorScheme: "dark" });
      await setAppearance("light");
      const lightBg = await bodyBg();
      assert(lightBg === LIGHT_G, `Appearance light under a dark OS: ${lightBg}`);

      await setAppearance("system");
      const systemDark = await bodyBg();
      await appPage.emulateMedia({ colorScheme: "light" });
      const systemLight = await bodyBg();
      assert(systemDark === DARK_G && systemLight === LIGHT_G, `System: dark OS -> ${systemDark}, light OS -> ${systemLight}`);
      record("M", "PASS", `dark override -> ${darkBg} (mirror "${mirror}"), after reload data-theme=${bootTheme} ${bootBg}; light override under dark OS -> ${lightBg}; System follows the OS: ${systemDark} / ${systemLight}`);
    } catch (e) {
      record("M", "FAIL", e.message);
    }
    await appPage.emulateMedia({ colorScheme: "light" }).catch(() => {});
    await resetUi();

    // ---------------------------------------------------------------
    // N. The window hosting TabVault is marked CURRENT with the --p ring
    // ---------------------------------------------------------------
    if (want("N")) try {
      const appTab = (await (await worker()).evaluate((prefix) => chrome.tabs.query({ url: prefix + "*" }), ownPrefix))[0];
      await (await worker()).evaluate(({ windowId, url }) => chrome.tabs.create({ windowId, url, active: false }), { windowId: appTab.windowId, url: threeUrl });
      await appPage.evaluate(() => window.TabVaultApp.refresh());
      await appPage.waitForSelector(`.window[data-window="${appTab.windowId}"]`);
      const cards = await appPage.$$eval(".window", (nodes) => nodes.map((n) => ({
        id: Number(n.dataset.window),
        current: n.classList.contains("current"),
        tag: (n.querySelector(".tag-current") || {}).textContent || "",
        ring: getComputedStyle(n).borderTopColor,
      })));
      const marked = cards.filter((c) => c.current || c.tag);
      assert(marked.length === 1 && marked[0].id === appTab.windowId, `expected only window ${appTab.windowId} marked: ${JSON.stringify(cards)}`);
      assert(marked[0].tag === "CURRENT", `tag text = ${JSON.stringify(marked[0].tag)}`);
      assert(marked[0].ring === "rgb(183, 121, 31)", `ring colour = ${marked[0].ring}, expected --p #B7791F`);
      record("N", "PASS", `window ${appTab.windowId} (TabVault's own) is the only card with .current and the CURRENT tag; ring ${marked[0].ring}; cards ${JSON.stringify(cards)}`);
    } catch (e) {
      record("N", "FAIL", e.message);
    }

    // ---------------------------------------------------------------
    // O. The bulk bar appears on selection and Esc closes it
    // ---------------------------------------------------------------
    if (want("O")) try {
      assert(winM, "no fixture window for M-R");
      await clearSelection();
      await blurAll();
      assert(await appPage.$eval("#selbar", (n) => n.hidden), "bulk bar visible with nothing selected");
      const first = tabsM[0];
      const second = tabsM[1];
      let cursor = null;
      for (let i = 0; i < 80 && cursor !== first.id; i++) {
        await appPage.keyboard.press("j");
        cursor = await appPage.$eval(".tab.cursor", (n) => Number(n.dataset.tab)).catch(() => null);
      }
      assert(cursor === first.id, `j never reached tab ${first.id} (cursor ${cursor})`);
      const focused = await appPage.evaluate(() => document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.tab : null);
      assert(Number(focused) === first.id, `the cursor row does not hold focus (active element data-tab=${focused})`);
      await appPage.keyboard.press("x");
      await appPage.waitForSelector("#selbar:not([hidden])");
      await appPage.click(`.tab[data-tab="${second.id}"] input[type=checkbox]`);
      await waitForTextContains(appPage, "#selcount", "2 selected");
      const counts = await appPage.$eval("#counts", (n) => n.textContent);
      assert(counts.endsWith(" · 2 sel"), `counter = "${counts}"`);
      const position = await appPage.$eval("#selbar", (n) => getComputedStyle(n).position);
      assert(position === "sticky", `bulk bar position = ${position}`);

      await appPage.click("#move-btn");
      await appPage.waitForSelector('#move-menu:not([hidden]) button[data-target="new"]');
      await appPage.keyboard.press("Escape");
      await appPage.waitForSelector("#move-menu[hidden]", { state: "attached" });
      const stillSelected = await appPage.evaluate(() => window.TabVaultApp.selection().length);
      assert(stillSelected === 2, `first Esc should close only the menu; selection is ${stillSelected}`);

      await appPage.keyboard.press("Escape");
      await appPage.waitForSelector("#selbar[hidden]", { state: "attached" });
      const after = await appPage.evaluate(() => window.TabVaultApp.selection().length);
      assert(after === 0, `selection after second Esc = ${after}`);

      // Carry-in (Task 5 review MEDIUM-1): x never acts on a cursor row the search hides.
      // The checkbox click moved the cursor to the second tab, so hide whichever row holds it now.
      const cursorNow = await appPage.$eval(".tab.cursor", (n) => Number(n.dataset.tab));
      const cursorTab = tabsM.find((t) => t.id === cursorNow);
      assert(cursorTab, `cursor ${cursorNow} is not a fixture tab`);
      const hideQuery = cursorTab.url.endsWith("three.html") ? "two.html" : "three.html";
      await appPage.fill("#search", hideQuery);
      await waitFor(async () => (await appPage.$(`.tab[data-tab="${cursorNow}"]`)) === null && (await appPage.$(".tab")) !== null);
      await blurAll();
      await appPage.keyboard.press("x");
      const hiddenSel = await appPage.evaluate(() => window.TabVaultApp.selection());
      assert(hiddenSel.length === 0, `x with the cursor row (${cursorNow}) hidden by the search "${hideQuery}" selected ${JSON.stringify(hiddenSel)}`);
      await appPage.fill("#search", "");
      await appPage.waitForSelector(`.tab[data-tab="${cursorNow}"]`);
      record("O", "PASS", `j reached tab ${first.id} with focus, x selected it, checkbox added ${second.id}: bar sticky, "2 selected", counter "${counts}"; Esc closed the Move-to menu only, Esc again cleared the selection and hid the bar; with the cursor row (${cursorNow}) hidden by the search "${hideQuery}", x selected nothing`);
    } catch (e) {
      record("O", "FAIL", e.message);
    }
    await appPage.fill("#search", "").catch(() => {});
    await clearSelection();

    // ---------------------------------------------------------------
    // P. The colour dots change a group's colour
    // ---------------------------------------------------------------
    if (want("P")) try {
      assert(winM, "no fixture window for M-R");
      const gid = await (await worker()).evaluate(async ({ tabId, windowId }) => {
        const id = await chrome.tabs.group({ tabIds: [tabId], createProperties: { windowId } });
        await chrome.tabGroups.update(id, { title: "Dots", color: "grey" });
        return id;
      }, { tabId: tabsM[2].id, windowId: winM.id });
      await appPage.evaluate(() => window.TabVaultApp.refresh());
      const g = `.group[data-group="${gid}"]`;
      await appPage.waitForSelector(g);
      await appPage.click(`${g} .gdot`);
      const offered = await appPage.$$eval(`${g} .swatches button`, (bs) => bs.map((b) => b.dataset.color));
      assert(JSON.stringify(offered) === JSON.stringify(["grey", "blue", "red", "yellow", "green", "pink", "purple", "cyan"]), `picker offers ${JSON.stringify(offered)}`);
      await appPage.click(`${g} .swatches button[data-color="green"]`);
      const live = await waitFor(async () => {
        const x = await (await worker()).evaluate((id) => chrome.tabGroups.get(id), gid);
        return x.color === "green" ? x : null;
      });
      const edge = await waitFor(async () => {
        const c = await appPage.$eval(`${g} .ghead`, (n) => getComputedStyle(n).borderLeftColor).catch(() => null);
        return c === "rgb(24, 128, 56)" ? c : null; // GROUP_COLORS.green #188038
      });
      const pickerOpen = (await appPage.$(`${g} .swatches`)) !== null;
      assert(!pickerOpen, "the picker is still open after choosing a colour");
      record("P", "PASS", `group ${gid}: picker offered ${offered.length} colours; clicked green -> chrome.tabGroups.get says ${live.color}; header bar ${edge}; picker closed`);
    } catch (e) {
      record("P", "FAIL", e.message);
    }

    // ---------------------------------------------------------------
    // Q. The ? panel, the hint strip, named icon buttons
    // ---------------------------------------------------------------
    if (want("Q")) try {
      await blurAll();
      await appPage.keyboard.press("?");
      await waitForTextContains(appPage, "#dialog h2", "Keyboard shortcuts");
      const rows = await appPage.$$eval("#dialog table.shortcuts tr", (r) => r.length);
      const expectedRows = await appPage.evaluate(() => self.TabVault.SHORTCUTS.length);
      assert(rows === expectedRows, `panel lists ${rows} rows, the table has ${expectedRows}`);
      await appPage.keyboard.press("Escape");
      await waitFor(async () => appPage.$eval("#dialog-backdrop", (n) => n.hidden));
      const hints = await appPage.$eval("#hints", (n) => n.textContent);
      assert(hints === "/ search · j k move · x select · g group · d duplicates · ? all shortcuts", `hint strip = "${hints}"`);
      const unnamed = await appPage.$$eval("#toolbar button, #grid button, #selbar button", (bs) => bs
        .filter((b) => !/[A-Za-z]{2}/.test(b.textContent) && !(b.getAttribute("title") && b.getAttribute("aria-label")))
        .map((b) => b.outerHTML.slice(0, 120)));
      assert(unnamed.length === 0, `glyph buttons without title and aria-label: ${JSON.stringify(unnamed)}`);

      // Carry-in (Task 5 review MEDIUM-2): the panel is opened from a row, a re-render replaces that row
      // while the panel is open (a real title change in a fixture tab), and closing it puts focus on a row, not <body>.
      const cursorId = await appPage.$eval(".tab.cursor", (n) => Number(n.dataset.tab));
      await appPage.focus(`.tab[data-tab="${cursorId}"]`);
      await appPage.evaluate((id) => { window.__e2eRow = document.querySelector(`.tab[data-tab="${id}"]`); }, cursorId);
      await appPage.keyboard.press("?");
      await waitForTextContains(appPage, "#dialog h2", "Keyboard shortcuts");
      const titled = context.pages().find((p) => p.url() === twoUrl);
      let rerender = "a title change in a fixture tab";
      if (titled) await titled.evaluate(() => { document.title = "Two retitled"; });
      else { rerender = "TabVaultApp.refresh()"; await appPage.evaluate(() => window.TabVaultApp.refresh()); }
      await waitFor(() => appPage.evaluate(() => !window.__e2eRow.isConnected));
      await appPage.keyboard.press("Escape");
      await waitFor(async () => appPage.$eval("#dialog-backdrop", (n) => n.hidden));
      const back = await appPage.evaluate(() => {
        const a = document.activeElement;
        return a ? { tag: a.tagName, row: a.classList.contains("tab"), tab: a.dataset ? a.dataset.tab || null : null } : null;
      });
      assert(back && back.row && Number(back.tab) === cursorId, `after the panel closed over a re-rendered row, focus is on ${JSON.stringify(back)}`);
      record("Q", "PASS", `? opened "Keyboard shortcuts" with ${rows} rows (= SHORTCUTS.length), Esc closed it; hint strip "${hints}"; every glyph-only button has title and aria-label; opened from row ${cursorId}, re-rendered by ${rerender}, Esc put focus back on row ${back.tab}`);
    } catch (e) {
      record("Q", "FAIL", e.message);
    }
    await resetUi();

    // ---------------------------------------------------------------
    // R. Window rename round-trips through storage, export and import
    // ---------------------------------------------------------------
    if (want("R")) try {
      assert(winM, "no fixture window for M-R");
      const card = `.window[data-window="${winM.id}"]`;
      await appPage.click(`${card} button[aria-label="Rename window"]`);
      const input = appPage.locator(`${card} input.wname-edit`);
      await input.fill("E2E Research");
      await input.press("Enter");
      await waitForTextContains(appPage, `${card} .wname`, "E2E Research");
      // Names live in chrome.storage.local (Task 3: storage.session is wiped on an extension update).
      const stored = await (await worker()).evaluate(() => chrome.storage.local.get("windowNames"));
      assert(stored.windowNames && stored.windowNames[String(winM.id)] === "E2E Research", `storage.local windowNames = ${JSON.stringify(stored)}`);

      await appPage.click(`${card} button[aria-label="Rename window"]`);
      await appPage.locator(`${card} input.wname-edit`).fill("Not saved");
      await appPage.locator(`${card} input.wname-edit`).press("Escape");
      const kept = await waitForTextContains(appPage, `${card} .wname`, "E2E Research");
      assert(!kept.includes("Not saved"), `Escape did not cancel: "${kept}"`);

      await openMenuItem("#btn-export");
      await appPage.waitForSelector("#dialog h2");
      const downloadPromise = appPage.waitForEvent("download");
      await appPage.click('#dialog button:has-text("Download JSON")');
      const download = await downloadPromise;
      const file = path.join(DOWNLOAD_DIR, `rename-${download.suggestedFilename()}`);
      await download.saveAs(file);
      const json = JSON.parse(fs.readFileSync(file, "utf8"));
      const exported = json.windows.find((w) => w.id === winM.id);
      assert(exported && exported.windowName === "E2E Research", `exported window ${winM.id}: ${JSON.stringify(exported && { id: exported.id, windowName: exported.windowName })}`);

      await appPage.setInputFiles("#import-file", file);
      await waitForTextContains(appPage, "#dialog h2", "choose windows to restore");
      const labels = await appPage.$$eval("#dialog .list label", (nodes) => nodes.map((n) => n.textContent));
      assert(labels.some((l) => l.includes("E2E Research")), `import list does not show the name: ${JSON.stringify(labels)}`);
      await appPage.click('#dialog button:has-text("Cancel")');
      record("R", "PASS", `renamed window ${winM.id} to "E2E Research" (storage.local confirms), Escape cancelled a second rename, export carries windowName, import list shows it`);
    } catch (e) {
      record("R", "FAIL", e.message);
    }
    await appPage.emulateMedia({ colorScheme: null }).catch(() => {});
    await resetUi();

    // ---------------------------------------------------------------
    // S. About dialog from the ⋯ menu: version from the manifest, links
    // ---------------------------------------------------------------
    if (want("S")) try {
      const REPO_URL = "https://github.com/iYazee6-AI/TabVault";
      const fileVersion = JSON.parse(fs.readFileSync(path.join(REPO, "manifest.json"), "utf8")).version;
      const live = await (await worker()).evaluate(() => { const m = chrome.runtime.getManifest(); return { version: m.version, homepage: m.homepage_url }; });
      await openMenuItem("#btn-about");
      await waitForTextContains(appPage, "#dialog h2", "TabVault");
      const version = await appPage.$eval("#dialog h2 .version", (n) => n.textContent);
      assert(version === live.version && version === fileVersion, `About shows version "${version}", manifest says "${live.version}" (file "${fileVersion}")`);
      const links = await appPage.$$eval("#dialog a", (as) => as.map((a) => ({ text: a.textContent, href: a.getAttribute("href"), target: a.getAttribute("target"), rel: a.getAttribute("rel") })));
      const repo = links.find((l) => l.text === "github.com/iYazee6-AI/TabVault");
      assert(repo && repo.href === REPO_URL && repo.target === "_blank" && repo.rel === "noopener", `repository link = ${JSON.stringify(repo)}`);
      assert(links.length === 3 && links.some((l) => l.href === REPO_URL + "/issues") && links.some((l) => l.href === REPO_URL + "/blob/main/PRIVACY.md"), `links = ${JSON.stringify(links)}`);
      assert(live.homepage === REPO_URL, `manifest homepage_url = ${live.homepage}`);
      await appPage.keyboard.press("Escape");
      await waitFor(async () => appPage.$eval("#dialog-backdrop", (n) => n.hidden));
      record("S", "PASS", `⋯ > About shows "TabVault ${version}" (= getManifest().version and manifest.json), repository link ${repo.href} (target=_blank rel=noopener), issues and privacy links, homepage_url set; Esc closed it`);
    } catch (e) {
      record("S", "FAIL", e.message);
    }
    await resetUi();

    // ---------------------------------------------------------------
    // T. Duplicates: choose per row. Two duplicate groups in the fixture
    // window (query strings keep them apart from every other one.html or
    // two.html in the session); one extra copy is unchecked and survives.
    // ---------------------------------------------------------------
    if (want("T")) try {
      assert(winM, "no fixture window for T");
      const urlA = oneUrl + "?dupT";
      const urlB = twoUrl + "?dupT";
      const created = await (await worker()).evaluate(async ({ windowId, urls }) => {
        const out = [];
        for (const url of urls) out.push((await chrome.tabs.create({ windowId, url, active: false })).id);
        return out;
      }, { windowId: winM.id, urls: [urlA, urlA, urlA, urlB, urlB] });
      await waitFor(async () => {
        const ts = await (await worker()).evaluate((ids) => Promise.all(ids.map((id) => chrome.tabs.get(id))), created);
        return ts.every((t) => String(t.url || "").endsWith("?dupT"));
      }, { timeout: 15000 });
      await appPage.evaluate(() => window.TabVaultApp.refresh());
      const idsA = created.slice(0, 3);
      const idsB = created.slice(3);

      await appPage.click("#btn-dupes");
      await waitForTextContains(appPage, "#dialog .muted", "duplicated URL");
      const buttonLabel = () => appPage.$eval("#dialog button.primary", (b) => ({ text: b.textContent, disabled: b.disabled }));
      const rowInfo = (id) => appPage.$eval(`#dialog tr[data-tab="${id}"]`, (tr) => ({ box: !!tr.querySelector("input[type=checkbox]"), kept: !!tr.querySelector(".kept") }));
      const infoA = await Promise.all(idsA.map(rowInfo));
      const infoB = await Promise.all(idsB.map(rowInfo));
      assert(infoA.filter((r) => r.kept && !r.box).length === 1 && infoA.filter((r) => r.box && !r.kept).length === 2, `group A rows = ${JSON.stringify(infoA)}`);
      assert(infoB.filter((r) => r.kept && !r.box).length === 1 && infoB.filter((r) => r.box && !r.kept).length === 1, `group B rows = ${JSON.stringify(infoB)}`);
      const keptA = idsA[infoA.findIndex((r) => r.kept)];
      const keptB = idsB[infoB.findIndex((r) => r.kept)];
      const extrasA = idsA.filter((id) => id !== keptA);
      const extraB = idsB.find((id) => id !== keptB);

      const total = await appPage.$$eval("#dialog table.dupes input[type=checkbox]", (bs) => bs.length);
      const allChecked = await appPage.$$eval("#dialog table.dupes input[type=checkbox]", (bs) => bs.every((b) => b.checked));
      const initial = await buttonLabel();
      assert(allChecked && initial.text === `Close ${total} selected` && !initial.disabled, `default: all checked=${allChecked}, button ${JSON.stringify(initial)}, ${total} boxes`);
      await appPage.click('#dialog button:has-text("Select none")');
      const none = await buttonLabel();
      assert(none.text === "Close 0 selected" && none.disabled, `after Select none: ${JSON.stringify(none)}`);
      await appPage.click('#dialog button:has-text("Select all")');
      const all = await buttonLabel();
      assert(all.text === `Close ${total} selected` && !all.disabled, `after Select all: ${JSON.stringify(all)}`);

      // Leave any duplicate outside this fixture alone, then uncheck one of group A's extra copies.
      const mine = created.map(String);
      const foreign = await appPage.$$eval("#dialog table.dupes input[type=checkbox]", (bs, ours) => {
        let n = 0;
        for (const b of bs) if (!ours.includes(b.dataset.tab)) { b.click(); n++; }
        return n;
      }, mine);
      const spared = extrasA[0];
      await appPage.click(`#dialog tr[data-tab="${spared}"] input[type=checkbox]`);
      // Keep the other copy in group B instead: the marker moves, the old kept copy gets a ticked checkbox.
      await appPage.click(`#dialog tr[data-tab="${extraB}"] input[type=radio]`);
      const swappedNew = await rowInfo(extraB);
      const swappedOld = await rowInfo(keptB);
      const oldBoxChecked = await appPage.$eval(`#dialog tr[data-tab="${keptB}"] input[type=checkbox]`, (b) => b.checked).catch(() => null);
      const sparedStill = await appPage.$eval(`#dialog tr[data-tab="${spared}"] input[type=checkbox]`, (b) => b.checked);
      assert(swappedNew.kept && !swappedNew.box && swappedOld.box && !swappedOld.kept && oldBoxChecked === true && sparedStill === false, `after Keep moved to ${extraB}: new ${JSON.stringify(swappedNew)}, old ${JSON.stringify(swappedOld)} checked=${oldBoxChecked}, spared checked=${sparedStill}`);
      const toClose = [extrasA[1], keptB];
      const chosen = await buttonLabel();
      assert(chosen.text === `Close ${toClose.length} selected` && !chosen.disabled, `after unchecking ${spared}: ${JSON.stringify(chosen)}`);
      await appPage.click(`#dialog button:has-text("Close ${toClose.length} selected")`);
      const open = await waitFor(async () => {
        const present = await (await worker()).evaluate(async (ids) => {
          const out = [];
          for (const id of ids) { try { await chrome.tabs.get(id); out.push(id); } catch { /* closed */ } }
          return out;
        }, created);
        return toClose.every((id) => !present.includes(id)) ? present : null;
      });
      const expectedOpen = [keptA, spared, extraB].sort((a, b) => a - b);
      assert(JSON.stringify([...open].sort((a, b) => a - b)) === JSON.stringify(expectedOpen), `tabs still open ${JSON.stringify(open)}, expected ${JSON.stringify(expectedOpen)}`);
      const toastText = await appPage.$eval("#toast", (n) => n.textContent);
      assert(toastText === `Closed ${toClose.length} duplicates`, `toast = "${toastText}"`);
      const foreignNote = foreign ? ` (and ${foreign} foreign row(s))` : "";
      record("T", "PASS", `two groups (${urlA} x3, ${urlB} x2): kept rows carry the kept marker and no checkbox; default "Close ${total} selected", Select none -> "Close 0 selected" disabled, Select all -> back; unchecked ${spared}${foreignNote}, moved Keep in group B from ${keptB} to ${extraB} (marker moved, ${keptB} got a ticked checkbox) -> "${chosen.text}"; closed exactly ${JSON.stringify(toClose)}; still open ${JSON.stringify(expectedOpen)} incl. the unchecked ${spared} and the newly kept ${extraB}, previously kept ${keptB} closed; toast "${toastText}"`);
      await (await worker()).evaluate((ids) => chrome.tabs.remove(ids).catch(() => {}), open);
    } catch (e) {
      record("T", "FAIL", e.message);
    }
    await resetUi();

    // ---------------------------------------------------------------
    // 1.2 Keeper scenarios U-Z. Z (auto-discard) may crash Playwright's
    // Chromium (chrome.tabs.discard), so it runs last of them and relaunches.
    // ---------------------------------------------------------------
    const badgeText = async () => (await worker()).evaluate(() => chrome.action.getBadgeText({}));
    async function expectBadge(label) {
      let want = null;
      let got = null;
      try {
        await waitFor(async () => {
          want = String((await expectedCounts()).tabCount);
          got = await badgeText();
          return got === want;
        }, { timeout: 8000 });
      } catch {
        throw new Error(`${label}: badge "${got}", expected "${want}"`);
      }
      return got;
    }
    async function anyNormalWindowId() {
      const wins = await (await worker()).evaluate(() => chrome.windows.getAll({ windowTypes: ["normal"] }));
      return wins[0].id;
    }

    // ---------------------------------------------------------------
    // U. The icon badge counts tabs after opening and closing one
    // ---------------------------------------------------------------
    if (want("U")) try {
      const first = await expectBadge("at start");
      const windowId = await anyNormalWindowId();
      const created = await (await worker()).evaluate(({ windowId: wid, url }) => chrome.tabs.create({ windowId: wid, url, active: false }), { windowId, url: `${oneUrl}?badge=1` });
      const opened = await expectBadge("after opening a tab");
      assert(Number(opened) === Number(first) + 1, `badge went ${first} -> ${opened} after opening a tab`);
      await (await worker()).evaluate((id) => chrome.tabs.remove(id), created.id);
      const closed = await expectBadge("after closing it");
      assert(closed === first, `badge went ${opened} -> ${closed} after closing the tab`);
      record("U", "PASS", `badge "${first}" -> "${opened}" after opening a tab -> "${closed}" after closing it (each equal to the non-TabVault tab count)`);
    } catch (e) {
      record("U", "FAIL", e.message);
    }

    // ---------------------------------------------------------------
    // V. Recently closed: a closed tab is listed and reopens in the
    // current window; a closed window's tabs reopen together
    // ---------------------------------------------------------------
    if (want("V")) try {
      const recentList = async () => (await worker()).evaluate(() => chrome.storage.local.get("recentlyClosed").then((r) => r.recentlyClosed || []));
      const windowId = await anyNormalWindowId();
      const rcUrl = `${threeUrl}?rc=1`;
      const t = await (await worker()).evaluate(({ wid, url }) => chrome.tabs.create({ windowId: wid, url, active: false }), { wid: windowId, url: rcUrl });
      await waitFor(async () => (await (await worker()).evaluate((id) => chrome.tabs.get(id), t.id)).url === rcUrl, { timeout: 10000 });
      await (await worker()).evaluate((id) => chrome.tabs.remove(id), t.id);
      const entry = await waitFor(async () => (await recentList()).find((e) => e.url === rcUrl), { timeout: 8000 });

      // 1.9: Recently closed is a section of its own, reached through the switcher.
      await waitFor(async () => (await appPage.$eval("#sec-recent-count", (n) => n.textContent)) !== "0", { timeout: 5000 });
      assert(!(await appPage.isVisible("#recent")), "the closed list shows in the Tabs section");
      await appPage.click("#sec-recent");
      await appPage.waitForSelector("#recent:not([hidden])");
      const heading = await appPage.$eval("#recent .stitle", (n) => n.textContent);
      await appPage.waitForSelector(`#recent-list [data-recent="${entry.id}"]`);
      const ownWindow = await appPage.evaluate(() => chrome.tabs.getCurrent().then((x) => x.windowId));
      await appPage.click(`#recent-list [data-recent="${entry.id}"] button.reopen`);
      const reopened = await waitFor(async () => {
        const ts = await (await worker()).evaluate((url) => chrome.tabs.query({ url }), rcUrl);
        return ts[0] || null;
      }, { timeout: 10000 });
      assert(reopened.windowId === ownWindow, `reopened in window ${reopened.windowId}, the current window is ${ownWindow}`);
      await waitFor(async () => !(await recentList()).some((e) => e.id === entry.id));
      await (await worker()).evaluate((id) => chrome.tabs.remove(id), reopened.id);

      const batchUrls = [`${oneUrl}?rcw=1`, `${twoUrl}?rcw=1`];
      const winV = await (await worker()).evaluate((urls) => chrome.windows.create({ url: urls, focused: false }), batchUrls);
      await waitFor(async () => {
        const ts = await (await worker()).evaluate((id) => chrome.tabs.query({ windowId: id }), winV.id);
        return ts.length === 2 && ts.every((x) => String(x.url || "").includes("?rcw=1"));
      }, { timeout: 15000 });
      await (await worker()).evaluate((id) => chrome.windows.remove(id), winV.id);
      const batch = await waitFor(async () => {
        const list = await recentList();
        const mine = list.filter((e) => batchUrls.includes(e.url) && e.batch);
        return mine.length === 2 && mine[0].batch === mine[1].batch ? mine[0].batch : null;
      }, { timeout: 8000 });
      await appPage.waitForSelector(`#recent-list [data-batch="${batch}"] button.reopen-all`);
      await appPage.click(`#recent-list [data-batch="${batch}"] button.reopen-all`);
      const back = await waitFor(async () => {
        const all = await (await worker()).evaluate(() => chrome.tabs.query({}));
        const mine = all.filter((x) => batchUrls.includes(x.url));
        return mine.length === 2 && mine[0].windowId === mine[1].windowId ? mine : null;
      }, { timeout: 10000 });
      await (await worker()).evaluate((id) => chrome.windows.remove(id), back[0].windowId);
      record("V", "PASS", `closed ${rcUrl}: listed in its section (heading "${heading.trim()}", not shown in Tabs), Reopen put it back in the current window ${ownWindow} and removed the entry; a closed 2-tab window was listed as batch ${batch} and Reopen all brought both back in one window`);
    } catch (e) {
      record("V", "FAIL", e.message);
    }
    await resetUi();

    // ---------------------------------------------------------------
    // W. Command palette: Alt+K opens it, typing filters actions and
    // tabs, Enter runs the action, Esc closes
    // ---------------------------------------------------------------
    if (want("W")) try {
      // V's Reopen can leave another tab active in TabVault's window; keys go to the page in front.
      await appPage.bringToFront();
      await appPage.evaluate(() => window.TabVaultApp.refresh());
      await blurAll();
      await appPage.evaluate(() => { window.__wkeys = []; document.addEventListener("keydown", (k) => window.__wkeys.push([k.key, k.code, k.altKey, (k.target && (k.target.id || k.target.tagName)) || ""]), true); });
      await appPage.keyboard.press("Alt+K");
      await appPage.waitForSelector("#palette-backdrop:not([hidden])", { timeout: 10000 });
      const focusedInput = await appPage.evaluate(() => document.activeElement && document.activeElement.id);
      assert(focusedInput === "palette-input", `focus after Alt+K is on ${focusedInput}`);
      const allRows = await appPage.$$eval("#palette-list .prow", (rs) => rs.length);

      await appPage.keyboard.type("duplicates");
      await waitFor(async () => (await appPage.$eval("#palette-list .prow.on", (n) => n.dataset.action).catch(() => null)) === "dupes");
      const dupeKeys = await appPage.$eval('#palette-list .prow[data-action="dupes"] .pkeys', (n) => n.textContent);
      assert(dupeKeys === "d", `the duplicates row shows keys "${dupeKeys}"`);

      await appPage.fill("#palette-input", "Three");
      const tabRow = await waitFor(async () => appPage.$eval('#palette-list .prow[data-kind="tab"]', (n) => n.textContent).catch(() => null));
      assert(/Three/.test(tabRow), `tab row text "${tabRow}"`);

      const indexBefore = await (await worker()).evaluate(() => chrome.storage.local.get("snapIndex").then((r) => (r.snapIndex || []).length));
      await appPage.fill("#palette-input", "snapshot now");
      await waitFor(async () => (await appPage.$eval("#palette-list .prow.on", (n) => n.dataset.action).catch(() => null)) === "snapshot");
      await appPage.keyboard.press("Enter");
      await appPage.waitForSelector("#palette-backdrop[hidden]", { state: "attached" });
      const newest = await waitFor(async () => {
        const index = await (await worker()).evaluate(() => chrome.storage.local.get("snapIndex").then((r) => r.snapIndex || []));
        return index.length > indexBefore && index[0].reason === "manual" ? index[0] : null;
      }, { timeout: 8000 });

      await appPage.keyboard.press("Alt+K");
      await appPage.waitForSelector("#palette-backdrop:not([hidden])");
      await appPage.keyboard.press("Escape");
      await appPage.waitForSelector("#palette-backdrop[hidden]", { state: "attached" });
      record("W", "PASS", `Alt+K opened the palette with focus in its input (${allRows} rows on an empty query); "duplicates" selected the dupes action showing key "d"; "Three" listed a tab row; "snapshot now" + Enter closed it and stored manual snapshot ${newest.id}; Esc closed it again`);
    } catch (e) {
      const why = await appPage.evaluate(() => ({
        active: document.activeElement && (document.activeElement.id || document.activeElement.tagName),
        dialog: !document.getElementById("dialog-backdrop").hidden,
        menus: [...document.querySelectorAll(".menu:not([hidden])")].map((m) => m.id),
        palette: !document.getElementById("palette-backdrop").hidden,
        visible: document.visibilityState, focused: document.hasFocus(), keys: window.__wkeys,
      })).catch((x) => String(x));
      record("W", "FAIL", `${e.message} | page state ${JSON.stringify(why)}`);
    }
    await appPage.keyboard.press("Escape").catch(() => {});
    await resetUi();

    // ---------------------------------------------------------------
    // X. Save and close: Shift+S and the card button both ask first with
    // the count; Cancel keeps the tabs; confirming stores a kept, named
    // snapshot and closes the window's tabs
    // ---------------------------------------------------------------
    if (want("X")) try {
      const xUrls = [`${oneUrl}?x=1`, `${twoUrl}?x=1`];
      const winX = await (await worker()).evaluate((urls) => chrome.windows.create({ url: urls, focused: false }), xUrls);
      const tabsX = await waitFor(async () => {
        const ts = await (await worker()).evaluate((id) => chrome.tabs.query({ windowId: id }), winX.id);
        return ts.length === 2 && ts.every((t) => String(t.url || "").includes("?x=1")) ? ts.sort((a, b) => a.index - b.index) : null;
      }, { timeout: 15000 });
      await appPage.evaluate(() => window.TabVaultApp.refresh());
      await appPage.waitForSelector(`.window[data-window="${winX.id}"]`);

      await appPage.click(`.tab[data-tab="${tabsX[0].id}"] input[type=checkbox]`);
      await blurAll();
      await appPage.keyboard.press("Shift+S");
      const askedByKey = await waitForTextContains(appPage, "#save-close-text", "Save 2 tabs and close them?");
      const focusOn = await appPage.evaluate(() => document.activeElement && document.activeElement.id);
      assert(focusOn === "save-close-cancel", `the confirmation opened with focus on ${focusOn}, not Cancel`);
      await appPage.click("#save-close-cancel");
      await waitFor(async () => appPage.$eval("#dialog-backdrop", (n) => n.hidden));
      await clearSelection();
      const stillOpen = await (await worker()).evaluate((id) => chrome.tabs.query({ windowId: id }).then((ts) => ts.length), winX.id);
      assert(stillOpen === 2, `after Cancel the window has ${stillOpen} tabs`);

      const indexBefore = await (await worker()).evaluate(() => chrome.storage.local.get("snapIndex").then((r) => (r.snapIndex || []).length));
      await appPage.click(`.window[data-window="${winX.id}"] .whead button[title="Save and close window"]`);
      await waitForTextContains(appPage, "#save-close-text", "Save 2 tabs and close them?");
      await appPage.click("#save-close-go");
      await waitFor(async () => (await worker()).evaluate((id) => chrome.windows.get(id).then(() => false, () => true), winX.id), { timeout: 10000 });
      const snap = await waitFor(async () => {
        const index = await (await worker()).evaluate(() => chrome.storage.local.get("snapIndex").then((r) => r.snapIndex || []));
        return index.length > indexBefore ? index.find((s) => s.reason === "save-close") : null;
      });
      assert(snap && snap.pinned === true && snap.tabs === 2 && snap.windows === 1 && /· [0-9]/.test(snap.name || ""), `save-close snapshot ${JSON.stringify(snap)}`);
      const full = await (await worker()).evaluate((id) => chrome.storage.local.get(`snap:${id}`), snap.id);
      const urls = full[`snap:${snap.id}`].session.windows[0].tabs.map((t) => t.url);
      assert(xUrls.every((u) => urls.includes(u)), `snapshot URLs ${JSON.stringify(urls)}`);
      record("X", "PASS", `Shift+S on a row of window ${winX.id} asked "${askedByKey}" with focus on Cancel; Cancel kept both tabs; the card button asked again and confirming stored kept snapshot "${snap.name}" (2 tabs, both URLs) and closed the window`);
    } catch (e) {
      record("X", "FAIL", e.message);
    }
    await resetUi();

    // ---------------------------------------------------------------
    // Y. Side panel layout (?panel=1). Playwright cannot drive Chrome's
    // side panel itself, so the page is opened as a narrow tab of a
    // fixture window: the layout is asserted, not the panel API.
    // ---------------------------------------------------------------
    let panelPage = null;
    if (want("Y")) try {
      const options = await (await worker()).evaluate(() => (chrome.sidePanel ? chrome.sidePanel.getOptions({}) : null));
      assert(options && String(options.path || "").endsWith("app/index.html?panel=1"), `side panel options ${JSON.stringify(options)}`);
      const winY = await (await worker()).evaluate((urls) => chrome.windows.create({ url: urls, focused: false }), [`${oneUrl}?y=1`, `${twoUrl}?y=1`]);
      const tabsY = await waitFor(async () => {
        const ts = await (await worker()).evaluate((id) => chrome.tabs.query({ windowId: id }), winY.id);
        return ts.length === 2 && ts.every((t) => String(t.url || "").includes("?y=1")) ? ts.sort((a, b) => a.index - b.index) : null;
      }, { timeout: 15000 });
      const panelUrl = `${ownPrefix}app/index.html?panel=1`;
      const pageEvent = context.waitForEvent("page", { timeout: 10000 });
      await (await worker()).evaluate(({ wid, url }) => chrome.tabs.create({ windowId: wid, url, active: true }), { wid: winY.id, url: panelUrl });
      panelPage = await pageEvent;
      attachPageListeners(panelPage);
      await panelPage.setViewportSize({ width: 380, height: 760 });
      await panelPage.waitForSelector(".window");

      const layout = await panelPage.evaluate(() => document.documentElement.dataset.layout);
      assert(layout === "panel", `data-layout = "${layout}"`);
      const columns = await panelPage.$eval("#grid", (n) => getComputedStyle(n).gridTemplateColumns.trim().split(/ +/).length);
      assert(columns === 1, `the grid has ${columns} columns`);
      const cards = await panelPage.$$eval("#grid .window", (ns) => ns.map((n) => ({ id: Number(n.dataset.window), current: n.classList.contains("current"), collapsed: n.classList.contains("collapsed") })));
      assert(cards.length >= 2, `expected the panel window and at least one other, got ${JSON.stringify(cards)}`);
      assert(cards[0].id === winY.id && cards[0].current && !cards[0].collapsed, `first card ${JSON.stringify(cards[0])}, the panel's window is ${winY.id}`);
      assert(cards.slice(1).every((c) => c.collapsed && !c.current), `other cards not all collapsed: ${JSON.stringify(cards.slice(1))}`);
      const searchTop = await panelPage.$eval("#search", (n) => n.getBoundingClientRect().top);
      await panelPage.$eval("#main", (n) => { n.scrollTop = n.scrollHeight; });
      const searchTopAfter = await panelPage.$eval("#search", (n) => n.getBoundingClientRect().top);
      assert(searchTop < 120 && searchTopAfter === searchTop, `search box top ${searchTop} -> ${searchTopAfter} after scrolling`);
      const panelEntry = await panelPage.$eval("#btn-panel", (n) => n.hidden);
      assert(panelEntry === true, "the Open in side panel entry is visible inside the panel");
      await panelPage.click(`.tab[data-tab="${tabsY[1].id}"] input[type=checkbox]`);
      await panelPage.waitForSelector("#selbar:not([hidden])");
      const bar = await panelPage.$eval("#selbar", (n) => { const r = n.getBoundingClientRect(); return { bottom: Math.round(r.bottom), width: Math.round(r.width) }; });
      const vh = await panelPage.evaluate(() => window.innerHeight);
      assert(bar.bottom >= vh - 60, `bulk bar bottom ${bar.bottom} in a ${vh} px panel`);
      await panelPage.screenshot({ path: path.join(ROOT, "panel-layout.png") });
      record("Y", "PASS", `side panel path ${options.path}; ?panel=1 page: data-layout=panel, 1 grid column, cards ${JSON.stringify(cards.map((c) => [c.id, c.current ? "current" : c.collapsed ? "collapsed" : "open"]))}, search pinned at ${searchTop}px through a scroll, menu entry hidden, bulk bar bottom ${bar.bottom}/${vh}px. Screenshot: panel-layout.png`);
      await (await worker()).evaluate((id) => chrome.windows.remove(id), winY.id).catch(() => {});
    } catch (e) {
      record("Y", "FAIL", e.message);
    }
    if (panelPage && !panelPage.isClosed()) await panelPage.close().catch(() => {});
    await appPage.bringToFront().catch(() => {});

    // == 1.2 next ==    // ---------------------------------------------------------------
    // Z. Auto-discard: the settings round-trip, the plan on real tabs,
    // then the run itself. chrome.tabs.discard crashes Playwright's
    // Chromium here (see I-b), so the run is PASS when it survives and
    // LIMITED when the browser dies; the plan part must pass either way.
    // ---------------------------------------------------------------
    if (want("Z")) try {
      const winZ = await (await worker()).evaluate((urls) => chrome.windows.create({ url: urls, focused: false }), [`${oneUrl}?z=1`, `${twoUrl}?z=1`, `${threeUrl}?z=1`]);
      const tabsZ = await waitFor(async () => {
        const ts = await (await worker()).evaluate((id) => chrome.tabs.query({ windowId: id }), winZ.id);
        return ts.length === 3 && ts.every((t) => String(t.url || "").includes("?z=1")) ? ts.sort((a, b) => a.index - b.index) : null;
      }, { timeout: 15000 });
      await (await worker()).evaluate((id) => chrome.tabs.update(id, { pinned: true }), tabsZ[1].id);

      await appPage.evaluate(() => window.TabVaultApp.refresh());
      await openMenuItem("#btn-settings");
      await appPage.waitForSelector("#ad-enabled");
      const lineBefore = await appPage.$eval("#ad-last-run", (n) => n.textContent);
      // Naqid finding 2: only autoDiscardable can be checked, so no promise about forms is made.
      const note = await appPage.$eval("#dialog", (n) => n.textContent);
      assert(note.includes("tabs an extension marked as not discardable") && !/form you are/i.test(note), "the never-unloaded note still promises unsaved forms or lacks the not-discardable line");
      await appPage.check("#ad-enabled");
      await appPage.selectOption("#ad-minutes", "15");
      await appPage.click('#dialog button:has-text("Save")');
      const saved = await waitFor(async () => {
        const { settings } = await (await worker()).evaluate(() => chrome.storage.local.get("settings"));
        const ad = settings && settings.autoDiscard;
        return ad && ad.enabled === true && ad.minutes === 15 ? ad : null;
      });
      // Off again before anything can fire: the 5-minute alarm must not discard during L and K.
      await (await worker()).evaluate(async () => {
        const { settings } = await chrome.storage.local.get("settings");
        await chrome.storage.local.set({ settings: { ...settings, autoDiscard: { ...settings.autoDiscard, enabled: false } } });
      });

      const later = Date.now() + 3 * 3600000;
      const { plan } = await (await worker()).evaluate((now) => self.planAutoDiscard({ now }), later);
      const [activeZ, pinnedZ, idleZ] = tabsZ;
      assert(plan.ids.includes(idleZ.id), `the idle tab ${idleZ.id} is not in the plan ${JSON.stringify(plan)}`);
      assert(!plan.ids.includes(activeZ.id), `the active tab ${activeZ.id} is in the plan`);
      assert(!plan.ids.includes(pinnedZ.id), `the pinned tab ${pinnedZ.id} is in the plan`);
      assert(plan.ids.length <= 25, `plan exceeds the cap: ${plan.ids.length}`);
      const planEvidence = `settings saved ${JSON.stringify(saved)} (line before: "${lineBefore}"); plan at +3h: ${plan.ids.length} of ${plan.eligible} eligible, includes idle ${idleZ.id}, excludes active ${activeZ.id} and pinned ${pinnedZ.id}`;

      let run = null;
      let threw = false;
      try {
        run = await (await worker()).evaluate((now) => self.runAutoDiscard({ now, force: true }), later);
      } catch (e) {
        if (!looksLikeDisconnect(e)) throw e;
        threw = true;
      }
      const relaunched = await settleAndRelaunchIfDisconnected("after the auto-discard run");
      if (threw || relaunched) {
        record("Z", "LIMITED", `${planEvidence}; the run's chrome.tabs.discard crashed Playwright's Chromium (the documented quirk), browser relaunched`);
      } else {
        assert(run && run.ok && run.unloaded >= 1, `run result ${JSON.stringify(run)}`);
        const lastRun = await (await worker()).evaluate(() => chrome.storage.session.get("autoDiscard.lastRun"));
        assert(lastRun["autoDiscard.lastRun"] && lastRun["autoDiscard.lastRun"].unloaded === run.unloaded, `lastRun ${JSON.stringify(lastRun)}`);
        await appPage.evaluate(() => window.TabVaultApp.refresh());
        const zz = await waitFor(async () => appPage.$eval(`.tab[data-tab="${idleZ.id}"] .flags`, (n) => n.textContent).catch(() => null).then((x) => (x && x.includes("zz") ? x : null)), { timeout: 8000 }).catch(() => "(row replaced: discard gave the tab a new id)");
        await openMenuItem("#btn-settings");
        const line = await waitForTextContains(appPage, "#ad-last-run", "unloaded");
        record("Z", "PASS", `${planEvidence}; run: ${JSON.stringify(run)}; flags of ${idleZ.id}: ${zz}; settings line "${line}"`);
      }
    } catch (e) {
      record("Z", "FAIL", e.message);
    }
    await resetUi().catch(() => {});

    // ---------------------------------------------------------------
    // 1.3 Shelf scenarios AA-AE. Restores in them run with lazy restore
    // off (chrome.tabs.discard crashes Playwright's Chromium, see I-b);
    // the idle rules run with the global unload setting off, so nothing
    // is discarded. The AA fixture uses 127.0.0.1 (the same server) so a
    // rule for that host touches no other fixture tab.
    // ---------------------------------------------------------------
    const ipBase = `http://127.0.0.1:${PORT}/test-pages`;
    const settingsNow = async () => (await (await worker()).evaluate(() => chrome.storage.local.get("settings"))).settings || {};
    async function patchSettings(patch) {
      await (await worker()).evaluate(async (p) => {
        const { settings = {} } = await chrome.storage.local.get("settings");
        await chrome.storage.local.set({ settings: { ...settings, ...p } });
      }, patch);
      await appPage.evaluate(() => window.TabVaultApp.refresh()).catch(() => {});
    }
    async function openWindowWith(urls) {
      const w = await (await worker()).evaluate((u) => chrome.windows.create({ url: u, focused: false }), urls);
      const tabs = await waitFor(async () => {
        const ts = await (await worker()).evaluate((id) => chrome.tabs.query({ windowId: id }), w.id);
        return ts.length === urls.length && urls.every((u) => ts.some((t) => t.url === u && t.title && t.status === "complete")) ? ts.sort((a, b) => a.index - b.index) : null;
      }, { timeout: 15000 });
      return { win: w, tabs };
    }
    const tabGone = async (id) => (await worker()).evaluate((tid) => chrome.tabs.get(tid).then(() => false, () => true), id);
    const shelfItems = async (shelfId) => (await worker()).evaluate((id) => self.TabVault.readShelf(chrome.storage.local, id), shelfId);
    let aaShelfId = null;
    let aaUrls = [];
    try {
      await appPage.evaluate(() => window.TabVaultApp.saveSettings({ lazyRestore: false }));
    } catch (e) {
      console.log("  could not turn lazy restore off: " + e.message);
    }

    // ---------------------------------------------------------------
    // AA. Idle rules: a shelving rule is created off, its switch stays
    // locked until the dry run, the dry run lists the fixture tabs, and
    // Run idle rules now shelves the idle ones (never the active tab),
    // tags their Recently closed entries, and records nothing there
    // when "Remember recently closed tabs" is off
    // ---------------------------------------------------------------
    if (want("AA")) try {
      aaUrls = [`${ipBase}/one.html?aa=1`, `${ipBase}/two.html?aa=1`, `${ipBase}/three.html?aa=1`];
      const { win: winAA, tabs: tabsAA } = await openWindowWith(aaUrls);
      const [activeAA, idle1, idle2] = tabsAA;
      assert(activeAA.active, `the first fixture tab is not the active one: ${JSON.stringify(tabsAA.map((t) => [t.id, t.active]))}`);
      const gid = await (await worker()).evaluate(({ tabId, windowId }) => chrome.tabs.group({ tabIds: [tabId], createProperties: { windowId } }), { tabId: idle2.id, windowId: winAA.id });
      await (await worker()).evaluate((g) => chrome.tabGroups.update(g, { title: "AA Grp", color: "red" }), gid);

      await appPage.evaluate(() => window.TabVaultApp.refresh());
      await openMenuItem("#btn-settings");
      await appPage.waitForSelector("#rule-add");
      await appPage.click("#rule-add");
      await appPage.waitForSelector("#rule-editor");
      await appPage.fill("#rule-pattern", "*.com");
      await appPage.click("#rule-dry-run");
      const refused = await waitForTextContains(appPage, "#rule-error", "whole domain ending");
      await appPage.fill("#rule-pattern", "127.0.0.1");
      await appPage.selectOption("#rule-minutes", "15");

      // Naqid fix 1: a dry run made as Unload (here on 60 more tabs of the host) must not unlock
      // the rule once it is switched to Shelve; the Shelve dry run brings back the 50-tab question.
      const bigUrls = Array.from({ length: 60 }, (_, n) => `${ipBase}/one.html?big=${n}`);
      const bigWin = await (await worker()).evaluate((u) => chrome.windows.create({ url: u, focused: false }), bigUrls);
      await waitFor(async () => {
        const ts = await (await worker()).evaluate((id) => chrome.tabs.query({ windowId: id }), bigWin.id);
        return ts.length === 60 && ts.every((x) => x.status === "complete" && String(x.url).includes("?big="));
      }, { timeout: 60000, interval: 500 });
      await (await worker()).evaluate(() => { self.idleClockOffset = 3 * 3600000; });
      await appPage.check('input[name="rule-action"][value="unload"]');
      await appPage.click("#rule-dry-run");
      await waitForTextContains(appPage, "#rule-dry-result", "would be unloaded now");
      assert(!(await appPage.$eval("#rule-on", (n) => n.disabled)), "an Unload rule's switch is locked");
      await appPage.check('input[name="rule-action"][value="shelve"]');
      assert(await appPage.$eval("#rule-on", (n) => n.disabled), "switching from Unload to Shelve after an Unload dry run left the switch unlocked");
      assert((await appPage.$eval("#rule-dry-result", (n) => n.textContent)) === "", "the Unload preview is still shown for the Shelve rule");
      await appPage.selectOption("#rule-shelf", "new");
      await appPage.fill("#rule-new-shelf", "E2E Shelf");
      const lockedBefore = await appPage.$eval("#rule-on", (n) => n.disabled);
      assert(lockedBefore === true, "the On switch is not locked before the dry run");
      await appPage.click("#rule-dry-run");
      const largeText = await waitForTextContains(appPage, "#rule-confirm-box", "Turn it on anyway?");
      assert(/matches 6[0-9] open tabs/.test(largeText), `the large-match question said "${largeText}"`);
      assert(await appPage.$eval("#rule-on", (n) => n.disabled), "the switch unlocked above 50 matches without the second confirmation");
      await (await worker()).evaluate((id) => chrome.windows.remove(id), bigWin.id);
      await waitFor(async () => (await (await worker()).evaluate((id) => chrome.windows.get(id).then(() => false, () => true), bigWin.id)));

      await appPage.click("#rule-dry-run");
      const dryText = await waitForTextContains(appPage, "#rule-dry-result", "would be shelved now");
      assert(/2 tabs would be shelved now/.test(dryText) && dryText.includes("Two") && dryText.includes("Three") && !dryText.includes("One"), `dry run said "${dryText}"`);
      const lockedAfter = await appPage.$eval("#rule-on", (n) => n.disabled);
      assert(lockedAfter === false, "the On switch did not unlock after the dry run");
      await appPage.selectOption("#rule-minutes", "30");
      assert(await appPage.$eval("#rule-on", (n) => n.disabled), "changing the idle time did not lock the switch again");
      await appPage.selectOption("#rule-minutes", "15");
      assert(!(await appPage.$eval("#rule-on", (n) => n.disabled)), "going back to the dry-run values did not unlock it");
      await appPage.check("#rule-on");
      await appPage.click("#rule-save");
      const savedRule = await waitFor(async () => {
        const s = await settingsNow();
        const r = (s.idleRules || []).find((x) => x.pattern === "127.0.0.1");
        return r && r.enabled === true && r.previewedFor === "127.0.0.1|15|shelve" && r.shelfId ? r : null;
      });
      aaShelfId = savedRule.shelfId;
      const recordedBefore = (await settingsNow()).recordClosed !== false;

      await appPage.click("#idle-run-now");
      await waitFor(async () => (await tabGone(idle1.id)) && (await tabGone(idle2.id)), { timeout: 10000 });
      assert(!(await tabGone(activeAA.id)), "the active tab was shelved");
      const items = await shelfItems(aaShelfId);
      assert(items.length === 2 && items.some((x) => x.url === aaUrls[1]) && items.some((x) => x.url === aaUrls[2]), `shelf items ${JSON.stringify(items.map((x) => x.url))}`);
      const grouped = items.find((x) => x.url === aaUrls[2]);
      assert(grouped.group && grouped.group.title === "AA Grp" && grouped.group.color === "red", `the grouped item kept ${JSON.stringify(grouped.group)}`);
      const tagged = await waitFor(async () => {
        const list = (await (await worker()).evaluate(() => chrome.storage.local.get("recentlyClosed"))).recentlyClosed || [];
        const mine = list.filter((e) => aaUrls.slice(1).includes(e.url));
        return mine.length === 2 && mine.every((e) => e.shelf && e.shelf.id === aaShelfId) ? mine : null;
      }, { timeout: 8000 });
      const line = await waitForTextContains(appPage, "#ad-last-run", "2 shelved");

      const extraUrl = `${ipBase}/one.html?aa=2`;
      const extra = await (await worker()).evaluate(({ wid, url }) => chrome.tabs.create({ windowId: wid, url, active: false }), { wid: winAA.id, url: extraUrl });
      await waitFor(async () => (await (await worker()).evaluate((id) => chrome.tabs.get(id), extra.id)).status === "complete", { timeout: 10000 });
      await patchSettings({ recordClosed: false });
      const run2 = await (await worker()).evaluate(() => self.runIdleRules({ manual: true }));
      assert(run2.ok && run2.shelved === 1, `second run ${JSON.stringify(run2)}`);
      await waitFor(async () => tabGone(extra.id));
      await new Promise((r) => setTimeout(r, 1500));
      const after = (await (await worker()).evaluate(() => chrome.storage.local.get("recentlyClosed"))).recentlyClosed || [];
      assert(!after.some((e) => e.url === extraUrl), "a shelved tab was recorded while Remember recently closed tabs was off");
      assert((await shelfItems(aaShelfId)).some((x) => x.url === extraUrl), "the third tab is not on the shelf");
      await patchSettings({ recordClosed: recordedBefore });
      record("AA", "PASS", `"*.com" refused ("${refused.trim()}"); an Unload dry run on 60 more tabs left the switch locked once the action became Shelve, and the Shelve dry run asked "${largeText.trim()}" with the switch still locked; rule 127.0.0.1 / 15 min / shelve to a new shelf created with the switch locked; the dry run said "${dryText.trim()}" and unlocked it (a changed time locked it again); saved on ${JSON.stringify(savedRule)}; Run idle rules now shelved ${idle1.id} and ${idle2.id} (the active ${activeAA.id} stayed), the grouped item kept AA Grp/red, both Recently closed entries tagged with the shelf (${tagged.map((e) => e.shelf.name).join(", ")}); line "${line}"; with Remember recently closed off a third shelved tab left no entry`);
    } catch (e) {
      record("AA", "FAIL", e.message);
    }
    // The rule off and the clock back, so the 5-minute alarm cannot shelve anything later.
    await (await worker()).evaluate(async () => {
      self.idleClockOffset = 0;
      const { settings = {} } = await chrome.storage.local.get("settings");
      await chrome.storage.local.set({ settings: { ...settings, idleRules: (settings.idleRules || []).map((r) => ({ ...r, enabled: false })) } });
    }).catch(() => {});
    await resetUi().catch(() => {});

    // ---------------------------------------------------------------
    // AB. The Shelves section: listed with its count and rule, Open
    // brings the grouped item back into a recreated group (the item
    // stays), Open and remove takes it off the shelf
    // ---------------------------------------------------------------
    if (want("AB")) try {
      assert(aaShelfId, "no shelf from AA");
      await appPage.evaluate(() => window.TabVaultApp.refresh());
      await appPage.waitForSelector("#shelves:not([hidden])");
      assert(await appPage.$eval("#shelves-list", (n) => n.hidden), "the Shelves section is not collapsed by default");
      await appPage.click("#shelves-toggle");
      const head = await waitForTextContains(appPage, `.shelf[data-shelf="${aaShelfId}"] .btitle`, "3 tabs");
      assert(head.includes("E2E Shelf") && head.includes('from rule "127.0.0.1"'), `shelf header "${head}"`);
      await appPage.click(`.shelf[data-shelf="${aaShelfId}"] .s-toggle`);
      await appPage.waitForSelector(`.shelf[data-shelf="${aaShelfId}"] .srow`);
      const items = await shelfItems(aaShelfId);
      const grouped = items.find((x) => x.url === aaUrls[2]);
      const ownWindow = await appPage.evaluate(() => chrome.tabs.getCurrent().then((x) => x.windowId));
      await appPage.click(`.srow[data-item="${grouped.id}"] .s-open`);
      const opened = await waitFor(async () => {
        const ts = await (await worker()).evaluate((url) => chrome.tabs.query({ url }), aaUrls[2]);
        return ts[0] && ts[0].groupId !== -1 ? ts[0] : null;
      }, { timeout: 10000 });
      const g = await (await worker()).evaluate((id) => chrome.tabGroups.get(id), opened.groupId);
      assert(opened.windowId === ownWindow && g.title === "AA Grp" && g.color === "red", `opened in window ${opened.windowId} (own ${ownWindow}) group ${JSON.stringify(g)}`);
      assert((await shelfItems(aaShelfId)).length === 3, "Open removed the item");
      const plain = items.find((x) => x.url === aaUrls[1]);
      await appPage.click(`.srow[data-item="${plain.id}"] .s-open-remove`);
      await waitFor(async () => (await shelfItems(aaShelfId)).length === 2, { timeout: 8000 });
      const reopened = await waitFor(async () => (await (await worker()).evaluate((url) => chrome.tabs.query({ url }), aaUrls[1]))[0] || null, { timeout: 8000 });
      await waitForTextContains(appPage, `.shelf[data-shelf="${aaShelfId}"] .btitle`, "2 tabs");
      await (await worker()).evaluate((ids) => chrome.tabs.remove(ids), [opened.id, reopened.id]).catch(() => {});
      record("AB", "PASS", `Shelves listed collapsed, then "${head.trim()}"; Open put ${aaUrls[2]} back in the current window ${ownWindow} inside a recreated group ${JSON.stringify({ title: g.title, color: g.color })} and kept it on the shelf; Open and remove reopened ${aaUrls[1]} and the shelf went to 2 tabs`);
    } catch (e) {
      record("AB", "FAIL", e.message);
    }
    await resetUi().catch(() => {});

    // ---------------------------------------------------------------
    // AC. Compare a snapshot with now: one tab closed and one opened
    // since show as one missing and one new; Reopen missing brings it back
    // ---------------------------------------------------------------
    if (want("AC")) try {
      const acUrls = [`${oneUrl}?ac=1`, `${twoUrl}?ac=1`];
      const { win: winAC, tabs: tabsAC } = await openWindowWith(acUrls);
      const snap = await appPage.evaluate(() => chrome.runtime.sendMessage({ type: "snapshotNow" }));
      assert(snap && snap.ok && snap.id, `snapshot ${JSON.stringify(snap)}`);
      const newUrl = `${threeUrl}?ac=1`;
      await (await worker()).evaluate((id) => chrome.tabs.remove(id), tabsAC[1].id);
      await (await worker()).evaluate(({ wid, url }) => chrome.tabs.create({ windowId: wid, url, active: false }), { wid: winAC.id, url: newUrl });
      await waitFor(async () => (await (await worker()).evaluate((url) => chrome.tabs.query({ url }), newUrl)).some((t) => t.status === "complete"), { timeout: 10000 });
      await appPage.evaluate(() => window.TabVaultApp.refresh());
      await appPage.click("#btn-snapshots");
      await appPage.waitForSelector(`[data-snapshot="${snap.id}"] button.compare`);
      await appPage.click(`[data-snapshot="${snap.id}"] button.compare`);
      const counts = await waitForTextContains(appPage, "#compare-counts", "Missing now");
      const missing = await appPage.$$eval('#compare-missing .crow[data-kind="missing"]', (ns) => ns.map((n) => n.dataset.url));
      const added = await appPage.$$eval('#compare-added .crow[data-kind="added"]', (ns) => ns.map((n) => n.dataset.url));
      assert(missing.length === 1 && missing[0] === acUrls[1], `missing ${JSON.stringify(missing)}`);
      assert(added.length === 1 && added[0] === newUrl, `new since ${JSON.stringify(added)}`);
      await appPage.click("#compare-reopen-new");
      const back = await waitFor(async () => (await (await worker()).evaluate((url) => chrome.tabs.query({ url }), acUrls[1]))[0] || null, { timeout: 10000 });
      await waitForTextContains(appPage, "#compare-counts", "Missing now 0");
      await (await worker()).evaluate((ids) => Promise.all(ids.map((id) => chrome.windows.remove(id).catch(() => {}))), [winAC.id, back.windowId]);
      record("AC", "PASS", `snapshot ${snap.id}, then ${acUrls[1]} closed and ${newUrl} opened: Compare showed "${counts.trim()}" with missing ${JSON.stringify(missing)} and new ${JSON.stringify(added)}; Reopen 1 in a new window brought it back (window ${back.windowId}) and the count went to 0`);
    } catch (e) {
      record("AC", "FAIL", e.message);
    }
    await resetUi().catch(() => {});

    // ---------------------------------------------------------------
    // AD. Saved search in the palette: two snapshots and a shelf hold
    // the word; the Saved section lists the snapshot URL once with
    // "+1 older", Enter opens it, Open all opens every match
    // ---------------------------------------------------------------
    if (want("AD")) try {
      const sUrl = `${oneUrl}?saved=quokka`;
      const shUrl = `${twoUrl}?saved=quokka`;
      await (await worker()).evaluate(async ({ sUrl: a, shUrl: b }) => {
        const TV = self.TabVault;
        const session = { schema: 1, windows: [{ id: 1, type: "normal", windowName: "AD research", groups: [], tabs: [{ id: 1, index: 0, url: a, title: "Quokka field notes", groupId: null }] }] };
        await TV.addSnapshot(chrome.storage.local, TV.makeSnapshot(session, "change", Date.now() - 2 * 3600000), 20);
        await TV.addSnapshot(chrome.storage.local, TV.makeSnapshot(session, "change", Date.now() - 3600000), 20);
        const shelf = await TV.createShelf(chrome.storage.local, "AD shelf");
        await TV.appendItems(chrome.storage.local, shelf.id, [TV.shelfItem({ url: b, title: "Quokka shelf page" }, { savedAt: Date.now() })]);
      }, { sUrl, shUrl });
      await appPage.evaluate(() => window.TabVaultApp.refresh());
      await blurAll();
      await appPage.keyboard.press("Alt+K");
      await appPage.waitForSelector("#palette-backdrop:not([hidden])");
      await appPage.keyboard.type("quokka");
      const rows = await waitFor(async () => {
        const rs = await appPage.$$eval("#palette-list .prow", (ns) => ns.map((n) => ({ kind: n.dataset.kind, url: n.dataset.url || "", text: n.textContent, marks: [...n.querySelectorAll("mark")].map((m) => m.textContent) })));
        return rs.filter((r) => r.kind === "saved").length === 2 ? rs : null;
      }, { timeout: 8000 });
      const snapRow = rows.findIndex((r) => r.url === sUrl);
      assert(snapRow >= 0 && rows[snapRow].text.includes("+1 older") && rows[snapRow].text.includes("snapshot") && rows[snapRow].text.includes("AD research"), `snapshot row ${JSON.stringify(rows[snapRow])}`);
      assert(rows[snapRow].marks.includes("Quokka"), `no highlight in ${JSON.stringify(rows[snapRow])}`);
      assert(rows.some((r) => r.url === shUrl && r.text.includes("shelf AD shelf")), `shelf row missing: ${JSON.stringify(rows)}`);
      assert(rows[rows.length - 1].kind === "openAll", `last row ${JSON.stringify(rows[rows.length - 1])}`);
      const section = await appPage.$$eval("#palette-list .psection", (ns) => ns.map((n) => n.textContent));
      assert(section.includes("Saved"), `sections ${JSON.stringify(section)}`);
      for (let i = 0; i < snapRow; i++) await appPage.keyboard.press("ArrowDown");
      await appPage.keyboard.press("Enter");
      const openedSaved = await waitFor(async () => (await (await worker()).evaluate((url) => chrome.tabs.query({ url }), sUrl))[0] || null, { timeout: 10000 });
      await appPage.bringToFront();
      await (await worker()).evaluate((id) => chrome.tabs.remove(id), openedSaved.id);
      await waitFor(async () => tabGone(openedSaved.id));
      await appPage.evaluate(() => window.TabVaultApp.refresh());
      await blurAll();
      await appPage.keyboard.press("Alt+K");
      await appPage.waitForSelector("#palette-backdrop:not([hidden])");
      await appPage.keyboard.type("quokka");
      await waitFor(async () => (await appPage.$$eval('#palette-list .prow[data-kind="openAll"]', (ns) => ns.length)) === 1, { timeout: 8000 });
      await appPage.keyboard.press("ArrowUp");
      const allText = await appPage.$eval("#palette-list .prow.on", (n) => n.textContent);
      await appPage.keyboard.press("Enter");
      const both = await waitFor(async () => {
        const all = await (await worker()).evaluate(() => chrome.tabs.query({}));
        const a = all.find((t) => t.url === sUrl);
        const b = all.find((t) => t.url === shUrl);
        return a && b && a.windowId === b.windowId ? a.windowId : null;
      }, { timeout: 10000 });
      await appPage.bringToFront();
      await (await worker()).evaluate((id) => chrome.windows.remove(id), both).catch(() => {});
      record("AD", "PASS", `"quokka" listed 2 saved rows (the snapshot URL once with "+1 older", highlighted, and the shelf item) under a Saved section; Enter opened ${sUrl}; "${allText.trim()}" opened both in window ${both}`);
    } catch (e) {
      record("AD", "FAIL", e.message);
    }
    await appPage.keyboard.press("Escape").catch(() => {});
    await appPage.bringToFront().catch(() => {});
    await resetUi().catch(() => {});

    // ---------------------------------------------------------------
    // AE. Markdown: export the selected tabs of a fixture window as
    // Markdown (download captured), paste it into Import with one
    // javascript: link added, restore, compare the URLs and the group
    // ---------------------------------------------------------------
    if (want("AE")) try {
      const aeUrls = [`${oneUrl}?ae=1`, `${twoUrl}?ae=1`, `${threeUrl}?ae=1`];
      const { win: winAE, tabs: tabsAE } = await openWindowWith(aeUrls);
      const gid = await (await worker()).evaluate(({ ids, windowId }) => chrome.tabs.group({ tabIds: ids, createProperties: { windowId } }), { ids: [tabsAE[1].id, tabsAE[2].id], windowId: winAE.id });
      await (await worker()).evaluate((g) => chrome.tabGroups.update(g, { title: "AE Grp", color: "green" }), gid);
      await appPage.evaluate(() => window.TabVaultApp.refresh());
      await appPage.waitForSelector(`.window[data-window="${winAE.id}"]`);
      for (const t of tabsAE) await appPage.click(`.tab[data-tab="${t.id}"] input[type=checkbox]`);
      await openMenuItem("#btn-export");
      await appPage.waitForSelector("#export-what-selected");
      await appPage.check("#export-what-selected");
      await appPage.check("#export-format-markdown");
      await waitFor(async () => appPage.$eval("#export-download", (n) => !n.disabled && n.textContent === "Download Markdown"));
      const downloadPromise = appPage.waitForEvent("download");
      await appPage.click("#export-download");
      const download = await downloadPromise;
      const mdFile = path.join(DOWNLOAD_DIR, download.suggestedFilename());
      await download.saveAs(mdFile);
      const md = fs.readFileSync(mdFile, "utf8");
      assert(/[.]md$/.test(mdFile) && md.includes("### AE Grp") && aeUrls.every((u) => md.includes(`](${u})`)), `markdown export:${md}`);
      await clearSelection();
      await (await worker()).evaluate((id) => chrome.windows.remove(id), winAE.id);
      await waitFor(async () => (await (await worker()).evaluate((id) => chrome.windows.get(id).then(() => false, () => true), winAE.id)));

      await openMenuItem("#btn-import");
      await appPage.waitForSelector("#import-paste");
      await appPage.fill("#import-paste", md + "- [bad](javascript:alert(1))" + String.fromCharCode(10));
      const summary = await waitForTextContains(appPage, "#import-summary", "Found 1 window, 3 tabs, 1 group");
      assert(summary.includes("1 link skipped: not web pages"), `summary "${summary}"`);
      const before = new Set((await (await worker()).evaluate(() => chrome.windows.getAll())).map((w) => w.id));
      await appPage.click('#dialog button:has-text("Restore selected windows")');
      await waitForTextContains(appPage, "#dialog h2", "Import complete");
      const restored = await waitFor(async () => {
        const wins = await (await worker()).evaluate(() => chrome.windows.getAll({ populate: true }));
        const w = wins.find((x) => !before.has(x.id));
        return w && w.tabs.length === 3 ? w : null;
      }, { timeout: 10000 });
      const got = restored.tabs.sort((a, b) => a.index - b.index).map((t) => t.url || t.pendingUrl);
      assert(JSON.stringify(got) === JSON.stringify(aeUrls), `restored ${JSON.stringify(got)}`);
      const groups = await (await worker()).evaluate((id) => chrome.tabGroups.query({ windowId: id }), restored.id);
      assert(groups.length === 1 && groups[0].title === "AE Grp", `restored groups ${JSON.stringify(groups)}`);
      await (await worker()).evaluate((id) => chrome.windows.remove(id), restored.id).catch(() => {});
      record("AE", "PASS", `exported the 3 selected tabs as ${path.basename(mdFile)} (### AE Grp, three links), pasted it back with a javascript: link: "${summary.trim()}"; restored window ${restored.id} with the same URLs in order and the group "AE Grp"`);
    } catch (e) {
      record("AE", "FAIL", e.message);
    }
    await resetUi().catch(() => {});
    try {
      await appPage.evaluate(() => window.TabVaultApp.saveSettings({ lazyRestore: true }));
    } catch (e) {
      console.log("  could not turn lazy restore back on: " + e.message);
    }



    // ---------------------------------------------------------------
    // AF. Focus mode (1.4), two windows. The harness's manifest copy lists <all_urls> under
    // host_permissions (no one can click Chrome's permission prompt here), and the browser-level
    // shortcut is called through self.runFocusCommand, the function the Alt+Shift+F command and
    // the toolbar menu item call (Playwright cannot press a browser command). The declined path
    // runs with self.focusPermissionOverride = false and chrome.permissions.request stubbed to
    // answer false in the asking page.
    // ---------------------------------------------------------------
    if (want("AF")) {
      let winAF = null;
      const extraTabs = [];
      // The veil is an element with the install's random name (storage.local focusVeilTag) and a
      // closed shadow root; its parts are read in the extension's isolated world, where the veil
      // script keeps them, never from the page.
      const veilTag = async () => (await worker()).evaluate(() => chrome.storage.local.get("focusVeilTag").then((r) => r.focusVeilTag));
      const hasVeil = async (p) => { const tag = await veilTag(); return Boolean(tag) && p.evaluate((t) => Boolean(document.querySelector(t)), tag); };
      const tabIdOf = async (p) => (await worker()).evaluate((u) => chrome.tabs.query({}).then((ts) => (ts.find((t) => t.url === u) || {}).id), p.url());
      const isolated = async (p) => (await worker()).evaluate((id) => chrome.scripting.executeScript({ target: { tabId: id }, func: () => {
        const v = globalThis.tabvaultVeil;
        if (!v) return null;
        const cs = getComputedStyle(v.veil);
        const r = v.pill.getBoundingClientRect();
        return { filter: cs.backdropFilter || cs.webkitBackdropFilter, bg: cs.backgroundColor, pill: v.pill.textContent, x: r.left + r.width / 2, y: r.top + r.height / 2, mode: v.host.shadowRoot === null ? "closed" : "open" };
      } }).then((res) => res[0] && res[0].result), await tabIdOf(p));
      const pageFor = (suffix) => waitFor(async () => context.pages().find((p) => p.url().endsWith(suffix)) || null, { timeout: 15000 });
      const focusState = async () => (await worker()).evaluate(() => chrome.storage.session.get("focus").then((r) => r.focus || { on: false }));
      const badge = async () => (await worker()).evaluate(() => chrome.action.getBadgeText({}));
      const command = async (windowId) => (await worker()).evaluate((id) => self.runFocusCommand(id), windowId);
      try {
        await resetUi();
        const ownWindow = await appPage.evaluate(() => chrome.tabs.getCurrent().then((x) => x.windowId));
        // A test page in TabVault's own window (it must stay sharp) and a second window with one.
        const ownUrl = `${BASE}/three.html?af=own`;
        const ownTab = await (await worker()).evaluate(({ w, u }) => chrome.tabs.create({ windowId: w, url: u, active: false }), { w: ownWindow, u: ownUrl });
        extraTabs.push(ownTab.id);
        const otherUrl = `${BASE}/one.html?af=other`;
        const opened = await openWindowWith([otherUrl]);
        winAF = opened.win;
        const pageOwn = await pageFor("three.html?af=own");
        const pageOther = await pageFor("one.html?af=other");
        await appPage.bringToFront();

        // On: the other window's tab is veiled (blur 8px, dimmed, the pill), the own window's is not.
        const on = await command(ownWindow);
        assert(on && on.ok && on.mode === "veil" && on.veiled >= 1, `focus on answered ${JSON.stringify(on)}`);
        await waitFor(() => hasVeil(pageOther), { timeout: 10000 });
        const look = await isolated(pageOther);
        assert(look && look.mode === "closed", `veil shadow root ${look && look.mode}`);
        const tag = await veilTag();
        const seen = await pageOther.evaluate((t) => { const h = document.querySelector(t); return { attrs: h.getAttributeNames(), shadow: h.shadowRoot === null ? "hidden" : "visible", byId: Boolean(document.getElementById("tabvault-focus-veil")) }; }, tag);
        assert(!tag.includes("tab") && seen.shadow === "hidden" && !seen.byId && seen.attrs.join() === "style", `what the page sees: ${tag} ${JSON.stringify(seen)}`);
        assert(String(look.filter).includes("blur(8px)"), `veil filter ${look.filter}`);
        assert(look.bg.includes("0.35"), `veil dim ${look.bg}`);
        assert(look.pill === "TabVault focus is on this other window. Click to lift.", `pill "${look.pill}"`);
        assert(!(await hasVeil(pageOwn)), "the focused window's tab got a veil");
        const st = await focusState();
        assert(st.on && st.windowId === ownWindow && st.mode === "veil", `state ${JSON.stringify(st)}`);
        assert((await badge()) === "●", `badge "${await badge()}" while focus is on`);
        await appPage.waitForSelector("#focus-bar:not([hidden])", { timeout: 5000 });
        const barOn = await appPage.$eval("#focus-text", (n) => n.textContent);

        // A tab opened in the other window gets the veil; a tab Chrome will not let us touch is counted.
        const newUrl = `${BASE}/two.html?af=new`;
        await (await worker()).evaluate(({ w, u }) => chrome.tabs.create({ windowId: w, url: u, active: true }), { w: winAF.id, u: newUrl });
        const pageNew = await pageFor("two.html?af=new");
        await waitFor(() => hasVeil(pageNew), { timeout: 10000 });
        const blank = await (await worker()).evaluate((w) => chrome.tabs.create({ windowId: w, url: "about:blank", active: false }), winAF.id);
        await waitFor(async () => ((await focusState()).skipped || []).includes(blank.id), { timeout: 10000 });
        const barSkip = await waitForTextContains(appPage, "#focus-text", "could not be veiled", 5000);
        await (await worker()).evaluate((id) => chrome.tabs.remove(id), blank.id);
        await waitFor(async () => !((await focusState()).skipped || []).includes(blank.id), { timeout: 5000 });

        // A popup window (a sign-in, a payment) stays clear while the focus is on.
        const popupWin = await (await worker()).evaluate((u) => chrome.windows.create({ type: "popup", url: u, focused: false, width: 420, height: 320 }), `${BASE}/three.html?af=popup`);
        const pagePopup = await pageFor("three.html?af=popup");
        await pagePopup.waitForLoadState("load");
        await new Promise((r) => setTimeout(r, 1000));
        const popupVeiled = await hasVeil(pagePopup);
        await (await worker()).evaluate((id) => chrome.windows.remove(id), popupWin.id).catch(() => {});
        assert(!popupVeiled, "a popup window got the veil");

        // A page script cannot lift the focus: clicks on the element, synthetic pointer events and
        // a click at the pill's spot (elementFromPoint gives the host, the shadow root is closed).
        const pillAt = await isolated(pageNew);
        await pageNew.evaluate(({ t, x, y }) => {
          const h = document.querySelector(t);
          h.click();
          h.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, composed: true }));
          h.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));
          const at = document.elementFromPoint(x, y);
          if (at) { at.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, composed: true })); at.click(); }
        }, { t: tag, x: pillAt.x, y: pillAt.y });
        await new Promise((r) => setTimeout(r, 800));
        assert((await focusState()).on && (await hasVeil(pageNew)) && (await hasVeil(pageOther)), "a synthetic click from page script lifted the focus");

        // A real press on the pill lifts everything.
        await pageNew.bringToFront();
        await pageNew.mouse.click(pillAt.x, pillAt.y);
        await waitFor(async () => !(await focusState()).on, { timeout: 10000 });
        await waitFor(async () => !(await hasVeil(pageOther)) && !(await hasVeil(pageNew)), { timeout: 10000 });
        await waitFor(async () => (await badge()) !== "●", { timeout: 5000 });
        await appPage.waitForSelector("#focus-bar", { state: "hidden", timeout: 5000 });

        // A keyboard user lifts it too: the pill focused (Tab would land on it; here the extension's
        // isolated world focuses it), then a real Enter.
        await command(ownWindow);
        await waitFor(async () => (await hasVeil(pageOther)) && (await hasVeil(pageNew)), { timeout: 10000 });
        await pageNew.bringToFront();
        await (await worker()).evaluate((id) => chrome.scripting.executeScript({ target: { tabId: id }, func: () => { globalThis.tabvaultVeil.pill.focus(); } }), await tabIdOf(pageNew));
        await pageNew.keyboard.press("Enter");
        await waitFor(async () => !(await focusState()).on, { timeout: 10000 });
        await waitFor(async () => !(await hasVeil(pageOther)) && !(await hasVeil(pageNew)), { timeout: 10000 });

        // An update or reload while the focus is on: the sweep the worker runs at onInstalled and
        // onStartup clears the state and every veil (the real reload would close this harness's
        // own page, so the listener's function is called directly).
        await command(ownWindow);
        await waitFor(async () => (await hasVeil(pageOther)) && (await hasVeil(pageNew)), { timeout: 10000 });
        const swept = await (await worker()).evaluate(() => self.focusSweep());
        assert(swept && swept.ok && swept.swept >= 2, `sweep answered ${JSON.stringify(swept)}`);
        assert(!(await focusState()).on, "the sweep left the focus on");
        await waitFor(async () => !(await hasVeil(pageOther)) && !(await hasVeil(pageNew)), { timeout: 10000 });

        // The command toggles: on, again from the same window lifts; from the other window it moves.
        await command(ownWindow);
        await waitFor(() => hasVeil(pageOther), { timeout: 10000 });
        const moved = await command(winAF.id);
        assert(moved && moved.ok && moved.mode === "veil", `move answered ${JSON.stringify(moved)}`);
        await waitFor(async () => (await hasVeil(pageOwn)) && !(await hasVeil(pageOther)), { timeout: 10000 });
        assert((await focusState()).windowId === winAF.id, "focus did not move to the other window");
        const off = await command(winAF.id);
        assert(off && off.lifted === true, `lift answered ${JSON.stringify(off)}`);
        await waitFor(async () => !(await hasVeil(pageOwn)) && !(await hasVeil(pageOther)), { timeout: 10000 });

        // Declined: the command opens the page's question in the window; Chrome says no; Minimise.
        await (await worker()).evaluate(() => { self.focusPermissionOverride = false; return chrome.storage.local.remove("focusFallback"); });
        const ask = await command(ownWindow);
        assert(ask && ask.ask === true, `without the permission the command answered ${JSON.stringify(ask)}`);
        const askPage = await pageFor(`app/index.html?focus=${ownWindow}`);
        await askPage.waitForSelector("#focus-allow", { timeout: 10000 });
        const askText = await askPage.$eval("#focus-text-ask", (n) => n.textContent);
        assert(askText === "Focus mode draws a veil over your other windows, which needs permission to touch those pages; TabVault still reads nothing from them.", `question "${askText}"`);
        await askPage.evaluate(() => { Object.defineProperty(chrome.permissions, "request", { value: () => Promise.resolve(false), configurable: true, writable: true }); });
        await askPage.click("#focus-allow");
        const declined = await waitForTextContains(askPage, "#focus-note", "did not grant", 5000);
        await askPage.click("#focus-minimize");
        await waitFor(async () => (await focusState()).mode === "minimize", { timeout: 10000 });
        const minState = await (await worker()).evaluate((id) => chrome.windows.get(id).then((w) => w.state), winAF.id);
        assert(minState === "minimized", `other window state ${minState}`);
        const fallback = await (await worker()).evaluate(() => chrome.storage.local.get("focusFallback").then((r) => r.focusFallback));
        assert(fallback === "minimize", `fallback ${fallback}`);
        assert(!(await hasVeil(pageOther)), "the minimise fallback drew a veil");
        const lifted = await command(ownWindow);
        assert(lifted && lifted.lifted === true, `fallback lift answered ${JSON.stringify(lifted)}`);
        const backState = await waitFor(async () => {
          const s = await (await worker()).evaluate((id) => chrome.windows.get(id).then((w) => w.state), winAF.id);
          return s !== "minimized" ? s : null;
        }, { timeout: 10000 });
        await askPage.close().catch(() => {});

        record("AF", "PASS", `focus on from window ${ownWindow}: the other window's tab veiled (${look.filter}, ${look.bg}, pill "${look.pill}"), the own window's tab not; badge dot, bar "${barOn}"; a new tab in the other window veiled; a popup window left clear; the page sees only <${tag}> (closed shadow, no id) and its synthetic clicks lifted nothing; about:blank counted ("${barSkip}"); a real press on the pill lifted every veil and the bar; Enter on the focused pill lifted them too; the install/startup sweep cleared the state and every veil; the command toggled on and moved the focus to window ${winAF.id} (own tab veiled, other sharp) and lifted it; declined: the question "${askText.slice(0, 40)}...", "${declined.trim().slice(0, 50)}...", Minimise put window ${winAF.id} ${minState} and remembered it, the lift brought it back ${backState}`);
      } catch (e) {
        record("AF", "FAIL", e.message);
      } finally {
        await (await worker()).evaluate(async () => { self.focusPermissionOverride = undefined; await self.liftFocus(); await chrome.storage.local.remove("focusFallback"); }).catch(() => {});
        if (winAF) await (await worker()).evaluate((id) => chrome.windows.remove(id), winAF.id).catch(() => {});
        for (const id of extraTabs) await (await worker()).evaluate((tid) => chrome.tabs.remove(tid), id).catch(() => {});
        await appPage.bringToFront().catch(() => {});
        await resetUi().catch(() => {});
      }
    }

    // ---------------------------------------------------------------
    // AG. The toolbar button (1.5): Settings, "Toolbar button opens" Side panel turns on Chrome's
    // own open-on-click (chrome.sidePanel.getPanelBehavior) and the title; Full page turns both
    // back. Playwright cannot click the toolbar button or its right-click menu, so the menu handler
    // is called as self.onActionMenu: the panel item must call chrome.sidePanel.open synchronously
    // with the tab's window (recorded by a stub, since a call outside a real gesture is refused),
    // the page item brings the TabVault tab to the front. What Chrome does on a real click is not
    // proven here (docs/HISTORY.md, 1.5).
    // ---------------------------------------------------------------
    if (want("AG")) {
      const extraTabs = [];
      const behavior = async () => (await worker()).evaluate(async () => ({ panel: (await chrome.sidePanel.getPanelBehavior()).openPanelOnActionClick, title: await chrome.action.getTitle({}) }));
      const setOpens = async (value) => {
        await openMenuItem("#btn-settings");
        await appPage.waitForSelector("#dialog #action-opens");
        await appPage.selectOption("#dialog #action-opens", value);
        await appPage.click('#dialog button:has-text("Save")');
      };
      try {
        await resetUi();
        const start = await behavior();
        assert(start.panel === false && start.title === "Open TabVault", `default: ${JSON.stringify(start)}`);
        const storedStart = await (await worker()).evaluate(() => chrome.storage.local.get("settings").then((r) => (r.settings || {}).actionOpens));
        // 1.9: a fresh install (the harness copy is one) opens the popup; a page that saved its settings stored that default.
        assert(storedStart === undefined || storedStart === "popup", `stored actionOpens at start = ${storedStart}`);

        await setOpens("panel");
        const on = await waitFor(async () => { const b = await behavior(); return b.panel === true && b.title === "Open TabVault side panel" ? b : null; }, { timeout: 5000 });
        const storedOn = await (await worker()).evaluate(() => chrome.storage.local.get("settings").then((r) => r.settings.actionOpens));
        assert(storedOn === "panel", `stored actionOpens = ${storedOn}`);

        // Both right-click items exist (update rejects for an unknown id).
        const menus = await (await worker()).evaluate(async () => {
          const out = [];
          for (const id of ["tabvault-open-page", "tabvault-open-panel", "tabvault-quick-note", "tabvault-focus"]) out.push([id, await chrome.contextMenus.update(id, {}).then(() => true, () => false)]);
          return Object.fromEntries(out);
        });
        assert(Object.values(menus).every(Boolean), `menu items: ${JSON.stringify(menus)}`);

        const ownWindow = await appPage.evaluate(() => chrome.tabs.getCurrent().then((x) => x.windowId));
        const panelCall = await (await worker()).evaluate((windowId) => {
          const real = chrome.sidePanel.open;
          const calls = [];
          try {
            chrome.sidePanel.open = (opts) => { calls.push(opts); return Promise.resolve(); };
            const did = self.onActionMenu({ menuItemId: "tabvault-open-panel" }, { windowId });
            const syncCalls = calls.slice(); // read before any await: the call must be synchronous
            return { did, syncCalls, stubbed: chrome.sidePanel.open !== real };
          } finally { chrome.sidePanel.open = real; }
        }, ownWindow);
        assert(panelCall.stubbed, "chrome.sidePanel.open could not be stubbed in the worker");
        assert(panelCall.did === "panel" && panelCall.syncCalls.length === 1 && panelCall.syncCalls[0].windowId === ownWindow, `panel item: ${JSON.stringify(panelCall)}`);

        // Another tab in TabVault's window takes the front; Open full page brings TabVault back.
        const other = await (await worker()).evaluate(({ windowId, url }) => chrome.tabs.create({ windowId, url, active: true }).then((t) => t.id), { windowId: ownWindow, url: `${BASE}/three.html?ag=1` });
        extraTabs.push(other);
        const appTabId = await appPage.evaluate(() => chrome.tabs.getCurrent().then((x) => x.id));
        const did = await (await worker()).evaluate(() => self.onActionMenu({ menuItemId: "tabvault-open-page" }, undefined));
        assert(did === "page", `page item answered ${did}`);
        await waitFor(async () => (await worker()).evaluate((id) => chrome.tabs.get(id).then((t) => t.active), appTabId), { timeout: 5000 });
        const pageTabs = await (await worker()).evaluate(() => chrome.tabs.query({ url: chrome.runtime.getURL("app/index.html") + "*" }).then((ts) => ts.length));

        await appPage.bringToFront().catch(() => {});
        await setOpens("page");
        const off = await waitFor(async () => { const b = await behavior(); return b.panel === false && b.title === "Open TabVault" ? b : null; }, { timeout: 5000 });

        record("AG", "PASS", `default: open-on-click ${start.panel}, title "${start.title}"; Side panel saved: open-on-click ${on.panel}, title "${on.title}", stored "${storedOn}"; menu items ${Object.keys(menus).join(", ")} present; the panel item called sidePanel.open synchronously with window ${ownWindow}; the page item brought the TabVault tab back to the front (${pageTabs} TabVault tab, none added); Full page saved: open-on-click ${off.panel}, title "${off.title}". Not proven by machine: a real click on the toolbar button and its right-click menu.`);
      } catch (e) {
        record("AG", "FAIL", e.message);
      } finally {
        for (const id of extraTabs) await (await worker()).evaluate((tid) => chrome.tabs.remove(tid), id).catch(() => {});
        await (await worker()).evaluate(async () => {
          const { settings = {} } = await chrome.storage.local.get("settings");
          if (settings.actionOpens === "panel") { settings.actionOpens = "page"; await chrome.storage.local.set({ settings }); }
        }).catch(() => {});
        await appPage.bringToFront().catch(() => {});
        await resetUi().catch(() => {});
      }
    }

    // ---------------------------------------------------------------
    // AH. Bookmarks (1.6): off by default (nothing shows); Settings turns it on through the
    // optional permission (granted at install in the harness copy, as Chrome's prompt cannot be
    // clicked here); the palette finds a bookmark (b: and plain) and opens it; a folder opens as a
    // window; a window card saves as a folder in Other bookmarks > TabVault; Delete moves to
    // Other bookmarks > Deleted with the origin stored; duplicates moved in bulk take a backup
    // first; Back up now downloads the tree and lists it; the HTML export; turning it off hides
    // everything. chrome.bookmarks.remove and removeTree are stubbed to count calls: zero.
    // ---------------------------------------------------------------
    if (want("AH")) {
      const extraWindows = [];
      const notes = [];
      const bm = (fn, arg) => worker().then((w) => w.evaluate(fn, arg));
      const bmOn = () => appPage.evaluate(() => window.TabVaultApp.bookmarksOn());
      const openPaletteWith = async (text) => {
        await appPage.bringToFront();
        await blurAll();
        await appPage.keyboard.press("Alt+K");
        await appPage.waitForSelector("#palette-backdrop:not([hidden])", { timeout: 10000 });
        await appPage.fill("#palette-input", text);
      };
      const closePaletteKeys = async () => {
        if (await appPage.$eval("#palette-backdrop", (n) => !n.hidden).catch(() => false)) {
          await appPage.keyboard.press("Escape");
          await appPage.waitForSelector("#palette-backdrop[hidden]", { state: "attached" });
        }
      };
      try {
        await resetUi();
        // Count every call to remove and removeTree, in the worker and in the page.
        const stub = () => {
          self.__bmForbidden = [];
          if (!chrome.bookmarks) return false;
          chrome.bookmarks.remove = (...a) => { self.__bmForbidden.push(["remove", a]); return Promise.reject(new Error("forbidden")); };
          chrome.bookmarks.removeTree = (...a) => { self.__bmForbidden.push(["removeTree", a]); return Promise.reject(new Error("forbidden")); };
          return true;
        };
        assert(await bm(stub), "the harness copy has no chrome.bookmarks in the worker");

        // Off by default: nothing bookmark-related on the page.
        const offUi = await appPage.evaluate(() => ({ on: window.TabVaultApp.bookmarksOn(), menu: document.getElementById("btn-bookmarks").hidden, cards: document.querySelectorAll("#grid .bm-save").length }));
        assert(offUi.on === false && offUi.menu === true && offUi.cards === 0, `off at start: ${JSON.stringify(offUi)}`);

        // Fixture bookmarks on the local test server.
        const ids = await bm(async (base) => {
          const r = await chrome.bookmarks.create({ parentId: "1", title: "AH Recipes" });
          const soup = await chrome.bookmarks.create({ parentId: r.id, title: "AH Quokka soup", url: base + "/one.html?ah=quokka" });
          await chrome.bookmarks.create({ parentId: r.id, title: "AH Quokka bread", url: base + "/two.html?ah=bread" });
          await chrome.bookmarks.create({ parentId: r.id, title: "AH bookmarklet", url: "javascript:void(0)" });
          const dup = await chrome.bookmarks.create({ parentId: "2", title: "AH Dupes" });
          const dupIds = [];
          for (let i = 0; i < 12; i++) dupIds.push((await chrome.bookmarks.create({ parentId: dup.id, title: "AH dup " + i, url: base + "/three.html?ah=dup#" + i })).id);
          return { recipes: r.id, soup: soup.id, dupFolder: dup.id, dupIds };
        }, BASE);

        // On through Settings: the click asks Chrome for the permission.
        await openMenuItem("#btn-settings");
        await appPage.waitForSelector("#dialog #bm-on");
        await appPage.click("#dialog #bm-on");
        let viaClick = true;
        try {
          await waitFor(bmOn, { timeout: 5000 });
        } catch {
          viaClick = false;
          const note = await appPage.$eval("#bm-note", (n) => n.textContent).catch(() => "");
          notes.push(`the Settings click did not turn it on in this Chromium (${note.slice(0, 120)}); turned on through the stored setting instead`);
          await bm(async () => { const { settings = {} } = await chrome.storage.local.get("settings"); settings.bookmarks = true; await chrome.storage.local.set({ settings }); });
          await waitFor(bmOn, { timeout: 5000 });
        }
        await resetUi();
        assert(await appPage.$eval("#btn-bookmarks", (n) => !n.hidden), "the Bookmarks menu item shows when on");
        assert(await appPage.evaluate(stub), "the page has no chrome.bookmarks once on");

        // Search: b: lists only bookmarks; a plain query shows them under Bookmarks.
        await openPaletteWith("b: quokka");
        const bRows = await waitFor(async () => {
          const rows = await appPage.$$eval("#palette-list .prow", (rs) => rs.map((r) => [r.dataset.kind, r.textContent]));
          return rows.length >= 2 ? rows : null;
        }, { timeout: 8000 });
        assert(bRows.every((r) => r[0] === "bookmark") && bRows.some((r) => /AH Quokka soup/.test(r[1])) && bRows.some((r) => /AH Quokka bread/.test(r[1])), `b: rows ${JSON.stringify(bRows)}`);
        await appPage.fill("#palette-input", "quokka soup");
        const sections = await waitFor(async () => {
          const s = await appPage.$$eval("#palette-list .psection", (ns) => ns.map((n) => n.textContent));
          return s.includes("Bookmarks") ? s : null;
        }, { timeout: 8000 });
        // Enter opens it (not open anywhere yet: a new tab).
        await appPage.fill("#palette-input", "b: quokka soup");
        await waitFor(async () => (await appPage.$eval("#palette-list .prow.on", (n) => n.dataset.kind).catch(() => null)) === "bookmark");
        await appPage.keyboard.press("Enter");
        const opened = await waitFor(async () => {
          const ts = await bm((u) => chrome.tabs.query({}).then((all) => all.filter((t) => (t.url || t.pendingUrl || "").startsWith(u)).map((t) => t.id)), `${BASE}/one.html?ah=quokka`);
          return ts.length ? ts : null;
        }, { timeout: 8000 });
        for (const id of opened) await bm((tid) => chrome.tabs.remove(tid), id).catch(() => {});

        // A folder opens as a new window with its web pages (the bookmarklet skipped).
        const before = new Set(await bm(() => chrome.windows.getAll().then((ws) => ws.map((w) => w.id))));
        await openPaletteWith("b: AH Recipes");
        await waitFor(async () => (await appPage.$eval("#palette-list .prow.on", (n) => n.dataset.kind).catch(() => null)) === "bmFolder");
        await appPage.keyboard.press("Enter");
        const folderWin = await waitFor(async () => {
          const ws = await bm(() => chrome.windows.getAll({ populate: true }).then((all) => all.map((w) => ({ id: w.id, urls: w.tabs.map((t) => t.url || t.pendingUrl) }))));
          const w = ws.find((x) => !before.has(x.id));
          // Both tabs, each with its address. Before 1.8 the restore unloaded a tab before it had
          // one, which under load left an empty tab for good (urls[1] undefined here: 3 of 6 runs
          // alone on this branch and 3 of 6 on main with 12 busy processes beside); app/dialogs.js
          // now waits for the address before it unloads, and this wait would time out if it did not.
          return w && w.urls.length === 2 && w.urls.every(Boolean) ? w : null;
        }, { timeout: 10000 });
        extraWindows.push(folderWin.id);
        assert(folderWin.urls[0].endsWith("one.html?ah=quokka") && folderWin.urls[1].endsWith("two.html?ah=bread"), `folder window ${JSON.stringify(folderWin.urls)}`);
        await appPage.bringToFront();

        // Save a window as a bookmark folder from its card.
        const win = await bm((urls) => chrome.windows.create({ url: urls, focused: false }), [`${BASE}/one.html?ah=w1`, `${BASE}/two.html?ah=w2`]);
        extraWindows.push(win.id);
        // Both tabs, each with its address: windows.create can report the window before its second tab.
        await waitFor(async () => { const ts = await bm((id) => chrome.tabs.query({ windowId: id }), win.id); return ts.length === 2 && ts.every((t) => t.url && t.url.includes("ah=w")); });
        await appPage.evaluate(() => window.TabVaultApp.refresh());
        const saveBtn = `#grid section.window[data-window="${win.id}"] .whead .bm-save`;
        await appPage.waitForSelector(saveBtn, { timeout: 8000 });
        await appPage.click(saveBtn);
        await appPage.waitForSelector("#dialog #bm-save-name");
        await appPage.fill("#dialog #bm-save-name", "AH Saved window");
        await appPage.click("#dialog #bm-save-go");
        const saved = await waitFor(async () => bm(async () => {
          const [other] = await chrome.bookmarks.getSubTree("2");
          const tv = other.children.find((n) => !n.url && n.title === "TabVault");
          const f = tv && tv.children.find((n) => n.title === "AH Saved window");
          return f && f.children.length >= 2 ? f.children.map((n) => n.url) : null;
        }), { timeout: 8000 });
        assert(saved.length === 2 && saved[0].endsWith("one.html?ah=w1") && saved[1].endsWith("two.html?ah=w2"), `saved folder ${JSON.stringify(saved)}`);

        // Delete from the palette is a move into Other bookmarks > Deleted.
        await openPaletteWith("b: quokka soup");
        await waitFor(async () => (await appPage.$eval("#palette-list .prow.on", (n) => n.dataset.bookmark).catch(() => null)) === ids.soup);
        await appPage.hover("#palette-list .prow.on");
        await appPage.click("#palette-list .prow.on .pdel");
        const moved = await waitFor(async () => bm(async (id) => {
          const [n] = await chrome.bookmarks.get(id);
          const [parent] = await chrome.bookmarks.get(n.parentId);
          const { bmTrash = {}, bmDeletedFolderId } = await chrome.storage.local.get(["bmTrash", "bmDeletedFolderId"]);
          return parent.title === "Deleted" ? { title: n.title, url: n.url, parent: parent.id, grand: parent.parentId, stored: bmDeletedFolderId, rec: bmTrash[id] } : null;
        }, ids.soup), { timeout: 8000 });
        assert(moved.title === "AH Quokka soup" && moved.url.endsWith("one.html?ah=quokka"), `moved keeps title and address: ${JSON.stringify(moved)}`);
        assert(moved.grand === "2" && moved.stored === moved.parent, `Deleted is under Other bookmarks and stored: ${JSON.stringify(moved)}`);
        assert(moved.rec && moved.rec.parentId === ids.recipes && moved.rec.path.join("/") === "Bookmarks bar/AH Recipes", `origin record ${JSON.stringify(moved.rec)}`);
        await waitFor(async () => !(await appPage.$('#palette-list .prow[data-bookmark="' + ids.soup + '"]')), { timeout: 8000 });
        await closePaletteKeys();

        // Duplicates: 12 bookmarks share an address (#hash ignored); all but the oldest moved, backup first.
        await openMenuItem("#btn-bookmarks");
        await appPage.waitForSelector("#dialog #bm-open-dupes");
        await appPage.click("#dialog #bm-open-dupes");
        await appPage.waitForSelector("#dialog #bm-dupes-tick");
        const groupRows = await appPage.$$eval("#bm-dupes-list .bm-group .bm-row", (rs) => rs.length);
        assert(groupRows >= 12, `duplicate rows ${groupRows}`);
        const preTicked = await appPage.$$eval("#bm-dupes-list input:checked", (rs) => rs.length);
        assert(preTicked === 0, `nothing pre-ticked, found ${preTicked}`);
        await appPage.click("#dialog #bm-dupes-tick");
        const goText = await appPage.$eval("#bm-dupes-go", (n) => n.textContent);
        assert(goText === "Move 11 to Deleted", `button "${goText}"`);
        await appPage.click("#dialog #bm-dupes-go");
        const dupState = await waitFor(async () => bm(async ({ dupIds, folder }) => {
          const nodes = await chrome.bookmarks.get(dupIds);
          const away = nodes.filter((n) => n.parentId !== folder);
          const { bmBackupIndex = [] } = await chrome.storage.local.get("bmBackupIndex");
          return away.length === 11 ? { kept: nodes.filter((n) => n.parentId === folder).map((n) => n.title), backups: bmBackupIndex.map((m) => m.reason) } : null;
        }, { dupIds: ids.dupIds, folder: ids.dupFolder }), { timeout: 10000 });
        assert(dupState.kept.length === 1 && dupState.kept[0] === "AH dup 0", "the oldest stays: " + JSON.stringify(dupState));
        assert(dupState.backups.includes("before-delete"), `a backup before the bulk move: ${JSON.stringify(dupState)}`);
        await resetUi();

        // Back up now: the download holds the tree; the dialog lists the kept backups and says restore is coming.
        await openMenuItem("#btn-bookmarks");
        await appPage.waitForSelector("#dialog #bm-backup-now");
        const dl = appPage.waitForEvent("download");
        await appPage.click("#dialog #bm-backup-now");
        const download = await dl;
        const file = path.join(DOWNLOAD_DIR, "ah-" + download.suggestedFilename());
        await download.saveAs(file);
        const backup = JSON.parse(fs.readFileSync(file, "utf8"));
        assert(backup.format === "tabvault-bookmarks" && backup.schema === 1 && Array.isArray(backup.roots) && backup.counts.bookmarks >= 16, `backup file ${JSON.stringify({ ...backup, roots: backup.roots && backup.roots.length })}`);
        const listed = await waitFor(async () => { const n = await appPage.$$eval("#bm-backups .bm-row", (rs) => rs.length); return n >= 2 ? n : null; }, { timeout: 8000 });
        const restoreNote = await appPage.$eval("#bm-restore-note", (n) => n.textContent);
        assert(/coming/.test(restoreNote), `restore note "${restoreNote}"`);
        const dlHtml = appPage.waitForEvent("download");
        await appPage.click("#dialog #bm-export-html");
        const htmlDownload = await dlHtml;
        const htmlFile = path.join(DOWNLOAD_DIR, "ah-" + htmlDownload.suggestedFilename());
        await htmlDownload.saveAs(htmlFile);
        const html = fs.readFileSync(htmlFile, "utf8");
        assert(html.startsWith("<!DOCTYPE NETSCAPE-Bookmark-file-1>") && html.includes("AH Recipes"), "the HTML export");
        await resetUi();

        // The rule held: no call to remove or removeTree anywhere.
        const forbidden = [...(await bm(() => self.__bmForbidden || [])), ...(await appPage.evaluate(() => self.__bmForbidden || []))];
        assert(forbidden.length === 0, `remove/removeTree were called: ${JSON.stringify(forbidden)}`);

        // Off again through Settings: nothing shows.
        await openMenuItem("#btn-settings");
        await appPage.waitForSelector("#dialog #bm-on");
        await appPage.click("#dialog #bm-on");
        await waitFor(async () => !(await bmOn()), { timeout: 5000 });
        await resetUi();
        const offAgain = await appPage.evaluate(() => ({ menu: document.getElementById("btn-bookmarks").hidden, cards: document.querySelectorAll("#grid .bm-save").length }));
        assert(offAgain.menu && offAgain.cards === 0, `off again: ${JSON.stringify(offAgain)}`);

        record("AH", "PASS", `off at start (no menu item, no card buttons); on ${viaClick ? "through the Settings click (permissions.request answered true for the permission the harness granted at install)" : "through the stored setting"}; b: rows ${bRows.length}, sections ${JSON.stringify(sections)}; Enter opened the bookmark; the folder opened as a window of 2 (the bookmarklet skipped); the window card saved "AH Saved window" with 2 bookmarks in Other bookmarks/TabVault; Delete moved the bookmark into Other bookmarks/Deleted with title, address and its origin path kept; 11 duplicates moved after a before-delete backup; Back up now downloaded ${backup.counts.bookmarks} bookmarks in ${backup.counts.folders} folders and ${listed} backups are listed with the restore-is-coming note; the HTML export downloaded; remove/removeTree calls: 0; off again hides everything.${notes.length ? " Notes: " + notes.join("; ") : ""} Not proven by machine: Chrome's own permission prompt.`);
      } catch (e) {
        record("AH", "FAIL", e.message);
      } finally {
        await closePaletteKeys().catch(() => {});
        for (const id of extraWindows) await (await worker()).evaluate((wid) => chrome.windows.remove(wid), id).catch(() => {});
        await (await worker()).evaluate(async () => {
          const { settings = {} } = await chrome.storage.local.get("settings");
          if (settings.bookmarks) { settings.bookmarks = false; await chrome.storage.local.set({ settings }); }
        }).catch(() => {});
        await appPage.bringToFront().catch(() => {});
        await resetUi().catch(() => {});
      }
    }

    // ---------------------------------------------------------------
    // 1.7 "Tidy" scenarios. Their ids start with T so they never meet the AI branch's AI, AJ, AK.
    // ---------------------------------------------------------------
    const ev = (fn, arg) => worker().then((w) => w.evaluate(fn, arg));
    const tabsOf = (windowId) => ev((id) => chrome.tabs.query({ windowId: id }), windowId);
    const snoozedList = () => ev(() => chrome.storage.local.get("snoozed").then((r) => r.snoozed || []));
    async function makeWindow(urls) {
      const w = await ev((u) => chrome.windows.create({ url: u, focused: false }), urls);
      await waitFor(async () => {
        const ts = await tabsOf(w.id);
        return ts.length === urls.length && ts.every((t) => t.url && t.url !== "about:blank" && t.status === "complete");
      }, { timeout: 10000 });
      return (await tabsOf(w.id)).sort((a, b) => a.index - b.index);
    }

    // ---------------------------------------------------------------
    // TA. Snooze (1.7): a grouped tab and a pinned tab of one window, snoozed from the selection
    // bar's dialog ("Later today"), close at once; the list keeps both with their group, pin and
    // window, Recently closed tags them; the Snoozed section lists them; Wake now on each brings
    // them back into the same window, the group made again with its name and colour, the pin kept.
    // ---------------------------------------------------------------
    if (want("TA")) {
      let winId = null;
      let step = "setup";
      try {
        await resetUi();
        const tabs = await makeWindow([`${BASE}/one.html?ta=keep`, `${BASE}/two.html?ta=grouped`, `${BASE}/three.html?ta=pinned`]);
        winId = tabs[0].windowId;
        const [, grouped, pinned] = tabs;
        await ev(async ({ g, p, w }) => {
          const gid = await chrome.tabs.group({ tabIds: [g], createProperties: { windowId: w } });
          await chrome.tabGroups.update(gid, { title: "TA Grp", color: "green" });
          await chrome.tabs.update(p, { pinned: true });
        }, { g: grouped.id, p: pinned.id, w: winId });
        await appPage.bringToFront();
        await appPage.waitForSelector(`#grid .tab[data-tab="${pinned.id}"]`, { timeout: 10000 });
        await appPage.evaluate((ids) => window.TabVaultApp.selectTabs(ids), [grouped.id, pinned.id]);
        await appPage.click("#sel-snooze");
        await appPage.waitForSelector('#dialog .snooze-choice[data-choice="later"]');
        const before = Date.now();
        await appPage.click('#dialog .snooze-choice[data-choice="later"]');
        step = "the two tabs close";
        await waitFor(async () => (await tabsOf(winId)).length === 1, { timeout: 10000 });
        const list = await snoozedList();
        const mine = list.filter((e) => String(e.url).includes("ta="));
        assert(mine.length === 2, `snoozed entries: ${JSON.stringify(list.map((e) => e.url))}`);
        const g = mine.find((e) => e.url.includes("grouped"));
        const p = mine.find((e) => e.url.includes("pinned"));
        assert(g.group && g.group.title === "TA Grp" && g.group.color === "green" && !g.pinned, `grouped entry: ${JSON.stringify(g)}`);
        assert(p.pinned === true && p.windowId === winId, `pinned entry: ${JSON.stringify(p)}`);
        const ahead = (g.wakeAt - before) / 3600000;
        assert(ahead > 2.9 && ahead < 3.1, `wake in ${ahead} hours`);
        step = "Recently closed tags both";
        const recent = await waitFor(async () => {
          const r = await ev(() => chrome.storage.local.get("recentlyClosed").then((x) => x.recentlyClosed || []));
          const tagged = r.filter((e) => String(e.url).includes("ta=") && e.snooze && e.snooze.wakeAt === g.wakeAt);
          return tagged.length === 2 ? tagged : null;
        }, { timeout: 5000 });

        step = "the Snoozed section shows";
        await waitFor(() => appPage.$eval("#snoozed", (n) => !n.hidden), { timeout: 5000 });
        const count = await appPage.$eval("#snoozed-count", (n) => n.textContent);
        await appPage.click("#snoozed-toggle");
        await appPage.waitForSelector(`#snoozed-list [data-snooze="${g.id}"]`);
        const wakeText = await appPage.$eval(`#snoozed-list [data-snooze="${g.id}"] .wake`, (n) => n.textContent);
        await appPage.click(`#snoozed-list [data-snooze="${g.id}"] .z-wake`);
        step = "the grouped tab wakes";
        await waitFor(async () => (await tabsOf(winId)).length === 2, { timeout: 10000 });
        await appPage.waitForSelector(`#snoozed-list [data-snooze="${p.id}"]`);
        await appPage.click(`#snoozed-list [data-snooze="${p.id}"] .z-wake`);
        step = "the pinned tab wakes";
        const back = await waitFor(async () => {
          const ts = await tabsOf(winId);
          const has = (k) => ts.some((t) => String(t.url || t.pendingUrl).includes(k));
          return ts.length === 3 && has("ta=grouped") && has("ta=pinned") && ts.every((t) => t.groupId !== -1 || !String(t.url || t.pendingUrl).includes("ta=grouped")) ? ts : null;
        }, { timeout: 10000 });
        const gBack = back.find((t) => String(t.url || t.pendingUrl).includes("ta=grouped"));
        const pBack = back.find((t) => String(t.url || t.pendingUrl).includes("ta=pinned"));
        const group = await ev((id) => chrome.tabGroups.get(id), gBack.groupId);
        assert(group.title === "TA Grp" && group.color === "green", `group after wake: ${JSON.stringify(group)}`);
        assert(pBack.pinned === true, "the pinned tab came back unpinned");
        const after = (await snoozedList()).filter((e) => String(e.url).includes("ta="));
        assert(after.every((e) => e.wokeAt && typeof e.tabId === "number"), `entries after wake: ${JSON.stringify(after)}`);
        step = "the Snoozed section hides";
        await waitFor(() => appPage.$eval("#snoozed", (n) => n.hidden), { timeout: 5000 });
        record("TA", "PASS", `2 tabs snoozed from the selection bar (Later today, ${ahead.toFixed(2)} h ahead) and closed at once; entries keep group "TA Grp" green, pinned and window ${winId}; Recently closed tagged ${recent.length} with the wake time; Snoozed listed ${count} ("${wakeText}"); Wake now brought both back into window ${winId}: the group made again "TA Grp" green, the pin kept; both entries marked woken with the new tab ids; the section hid.`);
      } catch (e) {
        record("TA", "FAIL", `${step}: ${e.message}`);
      } finally {
        if (winId !== null) await ev((id) => chrome.windows.remove(id), winId).catch(() => {});
        await appPage.bringToFront().catch(() => {});
        await resetUi().catch(() => {});
      }
    }

    // ---------------------------------------------------------------
    // TC. Group rules (1.7): a rule written in the Group rules dialog (site 127.0.0.1, group
    // "TC Local", purple) groups a new tab of that site; a tab of another site (localhost) stays
    // ungrouped; a tab taken out of the group is left alone, also after it goes to another page of
    // the same site, and comes back under the rule only after it went to a different site; with the
    // rule off a new tab stays out, then "Run rules on open tabs now" previews it, Apply groups it
    // and Undo puts it back where it was.
    // ---------------------------------------------------------------
    if (want("TC")) {
      let winId = null;
      const LOCAL = `http://127.0.0.1:${PORT}/test-pages`;
      const groupOf = async (tabId) => {
        const t = await ev((id) => chrome.tabs.get(id), tabId);
        if (t.groupId === -1) return null;
        return ev((id) => chrome.tabGroups.get(id), t.groupId);
      };
      const navigate = async (tabId, url) => {
        await ev(({ id, u }) => chrome.tabs.update(id, { url: u }), { id: tabId, u: url });
        await waitFor(async () => { const t = await ev((id) => chrome.tabs.get(id), tabId); return t.url === url && t.status === "complete"; }, { timeout: 10000 });
        await new Promise((r) => setTimeout(r, 800)); // let the worker's rule run
      };
      try {
        await resetUi();
        await openMenuItem("#btn-group-rules");
        await appPage.waitForSelector("#grules-add");
        const emptyText = await appPage.$eval("#grules-list", (n) => n.textContent);
        await appPage.click("#grules-add");
        await appPage.fill("#grule-site", "127.0.0.1");
        await appPage.fill("#grule-group", "TC Local");
        await appPage.selectOption("#grule-color", "purple");
        await appPage.click("#grule-save");
        const rules = await waitFor(async () => { const s = await ev(() => chrome.storage.local.get("settings").then((r) => r.settings.groupRules || [])); return s.length === 1 ? s : null; }, { timeout: 5000 });
        assert(rules[0].site === "127.0.0.1" && rules[0].group === "TC Local" && rules[0].color === "purple", `rule: ${JSON.stringify(rules[0])}`);
        await resetUi();

        const tabs = await makeWindow([`${LOCAL}/one.html?tc=1`, `${BASE}/two.html?tc=other`]);
        winId = tabs[0].windowId;
        const [ruled, other] = tabs;
        const g1 = await waitFor(() => groupOf(ruled.id), { timeout: 8000 });
        assert(g1.title === "TC Local" && g1.color === "purple", `group: ${JSON.stringify(g1)}`);
        assert((await groupOf(other.id)) === null, "the localhost tab was grouped");

        // The user takes it out of the group.
        await ev((id) => chrome.tabs.ungroup(id), ruled.id);
        await new Promise((r) => setTimeout(r, 800));
        const alone = await ev(() => chrome.storage.session.get("groupRulesLeftAlone").then((r) => r.groupRulesLeftAlone || {}));
        assert(alone[String(ruled.id)] === "127.0.0.1", `left alone: ${JSON.stringify(alone)}`);
        assert((await groupOf(ruled.id)) === null, "regrouped right after being taken out");
        await navigate(ruled.id, `${LOCAL}/three.html?tc=same-site`);
        assert((await groupOf(ruled.id)) === null, "regrouped after a navigation inside the same site");
        await navigate(ruled.id, `${BASE}/three.html?tc=elsewhere`);
        assert((await groupOf(ruled.id)) === null, "grouped on another site");
        await navigate(ruled.id, `${LOCAL}/two.html?tc=back`);
        const g2 = await waitFor(() => groupOf(ruled.id), { timeout: 8000 });
        assert(g2.title === "TC Local", `regrouped into ${JSON.stringify(g2)}`);

        // Rule off: a new tab stays out; Run now previews it, Apply groups it, Undo puts it back.
        await openMenuItem("#btn-group-rules");
        await appPage.waitForSelector("#grules-list .grule-on");
        await appPage.click("#grules-list .grule-on");
        await waitFor(async () => (await ev(() => chrome.storage.local.get("settings").then((r) => r.settings.groupRules[0].enabled))) === false, { timeout: 5000 });
        const late = await ev(({ w, u }) => chrome.tabs.create({ windowId: w, url: u, active: false, index: 1 }), { w: winId, u: `${LOCAL}/one.html?tc=late` });
        await waitFor(async () => (await ev((id) => chrome.tabs.get(id), late.id)).status === "complete", { timeout: 10000 });
        await new Promise((r) => setTimeout(r, 800));
        assert((await groupOf(late.id)) === null, "grouped while the rule was off");
        const lateIndex = (await ev((id) => chrome.tabs.get(id), late.id)).index;
        await appPage.click("#grules-list .grule-on");
        await waitFor(async () => (await ev(() => chrome.storage.local.get("settings").then((r) => r.settings.groupRules[0].enabled))) === true, { timeout: 5000 });
        await appPage.click("#grules-run");
        await appPage.waitForSelector("#grules-preview-line");
        const previewIds = await appPage.$$eval("#grules-preview .crow", (rows) => rows.map((r) => Number(r.dataset.tab)));
        const previewLine = await appPage.$eval("#grules-preview-line", (n) => n.textContent);
        assert(previewIds.includes(late.id), `preview: ${JSON.stringify(previewIds)} (${previewLine})`);
        assert((await groupOf(late.id)) === null, "the preview moved the tab");
        await appPage.click("#grules-apply");
        await appPage.waitForSelector("#grules-result");
        const resultText = await appPage.$eval("#grules-result", (n) => n.textContent);
        const g3 = await groupOf(late.id);
        assert(g3 && g3.title === "TC Local", `after Apply: ${JSON.stringify(g3)}`);
        await appPage.click("#grules-undo");
        await waitFor(async () => (await groupOf(late.id)) === null, { timeout: 5000 });
        const undoneIndex = (await ev((id) => chrome.tabs.get(id), late.id)).index;
        assert(undoneIndex === lateIndex, `index after undo ${undoneIndex}, before ${lateIndex}`);
        record("TC", "PASS", `the dialog started empty ("${emptyText.slice(0, 40)}"); the rule saved (127.0.0.1 -> "TC Local", purple); a new 127.0.0.1 tab joined "TC Local" purple, the localhost tab stayed out; taken out of the group it was left alone (session map {${ruled.id}: "127.0.0.1"}), also after a page of the same site, and went back into "TC Local" only after a visit to another site; with the rule off a new tab stayed out; Run now previewed ${previewIds.length} ("${previewLine}"), Apply: "${resultText}", Undo put it back ungrouped at index ${undoneIndex}.`);
      } catch (e) {
        record("TC", "FAIL", e.message);
      } finally {
        await ev(async () => {
          const { settings = {} } = await chrome.storage.local.get("settings");
          settings.groupRules = [];
          await chrome.storage.local.set({ settings });
        }).catch(() => {});
        if (winId !== null) await ev((id) => chrome.windows.remove(id), winId).catch(() => {});
        await appPage.bringToFront().catch(() => {});
        await resetUi().catch(() => {});
      }
    }

    // ---------------------------------------------------------------
    // TD. The weekly tidy (1.7): a week after the last tidy the worker's check marks it due and the
    // page shows the bar; Open tidy lists a duplicate, a group with one tab and (with the tidy
    // clock 20 days on) tabs not visited for 14 days, each tab once; Close into the vault puts the
    // ticked duplicate on the shelf "Tidy <date>" and closes it; Restore brings it back and takes
    // it off the shelf; Keep hides the lonely group's tab; the week's line counts both; Done for
    // this week starts a new week and hides the bar.
    // ---------------------------------------------------------------
    if (want("TD")) {
      let winId = null;
      const extra = [];
      try {
        await resetUi();
        // The lonely group tab first: the active tab of its window is never "not visited", so with the
        // clock 20 days on it stays in its own section.
        const tabs = await makeWindow([`${BASE}/two.html?td=solo`, `${BASE}/one.html?td=dup`, `${BASE}/one.html?td=dup`]);
        winId = tabs[0].windowId;
        const solo = tabs[0];
        await ev(async ({ id, w }) => {
          const gid = await chrome.tabs.group({ tabIds: [id], createProperties: { windowId: w } });
          await chrome.tabGroups.update(gid, { title: "TD Solo", color: "orange" });
        }, { id: solo.id, w: winId });
        const DAY = 24 * 3600000;
        await ev((at) => chrome.storage.local.set({ tidyState: { lastAt: at } }), Date.now() - 8 * DAY);
        const check = await ev(() => self.tidyCheck());
        assert(check.due === true && typeof check.state.dueAt === "number", `check: ${JSON.stringify(check)}`);
        await appPage.bringToFront();
        await waitFor(() => appPage.$eval("#tidy-bar", (n) => !n.hidden), { timeout: 5000 });
        await appPage.evaluate((ms) => { window.tidyClockOffset = ms; }, 20 * DAY);
        await appPage.click("#tidy-open");
        await appPage.waitForSelector('#dialog .tidy-sec[data-section="duplicates"]');
        const ids = (sec) => appPage.$$eval(`#dialog .tidy-sec[data-section="${sec}"] .crow`, (rows) => rows.map((r) => Number(r.dataset.tab)));
        const dupIds = (await ids("duplicates")).filter((id) => tabs.some((t) => t.id === id));
        const lonelyIds = (await ids("lonely")).filter((id) => tabs.some((t) => t.id === id));
        const staleIds = await ids("stale");
        assert(dupIds.length === 1, `duplicates of ours: ${JSON.stringify(dupIds)}`);
        if (!(lonelyIds.length === 1 && lonelyIds[0] === solo.id)) {
          const dump = await appPage.$$eval("#dialog .tidy-sec", (secs) => secs.map((x) => `${x.dataset.section}: ${[...x.querySelectorAll(".crow")].map((r) => r.dataset.tab + " " + r.title).join(", ")}`));
          const sess = await appPage.evaluate((id) => window.TabVaultApp.getSession().windows.flatMap((w) => w.tabs).filter((t) => t.id === id), solo.id);
          throw new Error(`lonely: ${JSON.stringify(lonelyIds)}; solo ${solo.id}; ${dump.join(" | ")}; session tab ${JSON.stringify(sess)}`);
        }
        const all = [...(await ids("woken")), ...(await ids("duplicates")), ...staleIds, ...(await ids("lonely"))];
        assert(new Set(all).size === all.length, `a tab listed twice: ${JSON.stringify(all)}`);
        const keptCopy = tabs.find((t) => t.url.includes("td=dup") && t.id !== dupIds[0]);
        assert(staleIds.includes(keptCopy.id), `the other copy is not in "not visited": ${JSON.stringify(staleIds)}`);

        const dupUrl = tabs.find((t) => t.id === dupIds[0]).url;
        await appPage.click(`#dialog .tidy-sec[data-section="duplicates"] .crow[data-tab="${dupIds[0]}"] input`);
        await appPage.click('#dialog .tidy-sec[data-section="duplicates"] .t-close');
        await appPage.waitForSelector("#tidy-restore", { timeout: 10000 });
        await waitFor(async () => !(await tabsOf(winId)).some((t) => t.id === dupIds[0]), { timeout: 5000 });
        const shelf = await ev(async (url) => {
          const index = (await chrome.storage.local.get("shelfIndex")).shelfIndex || [];
          const s = index.find((x) => x.name.startsWith("Tidy "));
          if (!s) return null;
          const keys = Array.from({ length: s.chunks }, (_, n) => `shelf:${s.id}:${n}`);
          const got = await chrome.storage.local.get(keys);
          return { name: s.name, items: keys.flatMap((k) => got[k] || []).filter((i) => i.url === url).length };
        }, dupUrl);
        assert(shelf && shelf.items === 1, `shelf: ${JSON.stringify(shelf)}`);
        const appWindow = await appPage.evaluate(() => chrome.tabs.getCurrent().then((x) => x.windowId));
        await appPage.click("#tidy-restore");
        const restored = await waitFor(async () => (await tabsOf(appWindow)).find((t) => t.url === dupUrl) || null, { timeout: 10000 });
        extra.push(restored.id);
        // Restore opens the tab first, then takes it off the shelf: wait for the second step.
        const onShelf = () => ev(async ({ url, name }) => {
          const index = (await chrome.storage.local.get("shelfIndex")).shelfIndex || [];
          const s = index.find((x) => x.name === name);
          const keys = Array.from({ length: s.chunks }, (_, n) => `shelf:${s.id}:${n}`);
          const got = await chrome.storage.local.get(keys);
          return keys.flatMap((k) => got[k] || []).filter((i) => i.url === url).length;
        }, { url: dupUrl, name: shelf.name });
        await waitFor(async () => (await onShelf()) === 0, { timeout: 5000 }).catch(async () => { throw new Error(`still on the shelf after Restore: ${await onShelf()}`); });

        await appPage.waitForSelector(`#dialog .tidy-sec[data-section="lonely"] .crow[data-tab="${solo.id}"]`);
        await appPage.click(`#dialog .tidy-sec[data-section="lonely"] .crow[data-tab="${solo.id}"] input`);
        await appPage.click('#dialog .tidy-sec[data-section="lonely"] .t-keep');
        await waitFor(async () => !(await ids("lonely")).includes(solo.id), { timeout: 5000 });
        const kept = await ev(() => chrome.storage.local.get("tidyKept").then((r) => Object.keys(r.tidyKept || {})));
        assert(kept.some((k) => k.includes("td=solo")), `kept: ${JSON.stringify(kept)}`);
        const week = await appPage.$eval("#tidy-week", (n) => n.textContent);
        assert(week.includes("1 closed into the vault") && week.includes("1 kept"), `week line: ${week}`);
        await appPage.click("#tidy-done");
        await waitFor(() => appPage.$eval("#tidy-bar", (n) => n.hidden), { timeout: 5000 });
        const state = await ev(() => chrome.storage.local.get("tidyState").then((r) => r.tidyState));
        assert(state && typeof state.lastAt === "number" && state.dueAt === undefined && Date.now() - state.lastAt < 60000, `state: ${JSON.stringify(state)}`);
        record("TD", "PASS", `due a week on (dueAt set by the worker's check) and the bar showed; the dialog listed our duplicate once, the lonely group's tab, and the other copy under "not visited" (clock +20 days), no tab twice (${all.length} rows); Close into the vault put it on "${shelf.name}" and closed it; Restore reopened it in TabVault's window and took it off the shelf; Keep hid the lonely tab (tidyKept); the week's line: "${week}"; Done for this week started a new week and hid the bar.`);
      } catch (e) {
        record("TD", "FAIL", e.message);
      } finally {
        await appPage.evaluate(() => { window.tidyClockOffset = 0; }).catch(() => {});
        for (const id of extra) await ev((tid) => chrome.tabs.remove(tid), id).catch(() => {});
        if (winId !== null) await ev((id) => chrome.windows.remove(id), winId).catch(() => {});
        await appPage.bringToFront().catch(() => {});
        await resetUi().catch(() => {});
      }
    }

    // ---------------------------------------------------------------
    // TE. Snooze wakes are marked first (review fix of 1.7.0): an entry left "waking" by a wake
    // that was cut short is marked woken when its tab is open (no second copy), and is opened once
    // (one failed try counted) when it is not; a wake whose "waking" mark cannot be written opens
    // nothing and leaves the entry sleeping.
    // ---------------------------------------------------------------
    if (want("TE")) {
      let winId = null;
      const extra = [];
      try {
        await resetUi();
        const tabs = await makeWindow([`${BASE}/one.html?te=open`]);
        winId = tabs[0].windowId;
        const openUrl = tabs[0].url;
        const lostUrl = `${BASE}/two.html?te=lost`;
        const sleepUrl = `${BASE}/three.html?te=sleep`;
        const past = Date.now() - 60000;
        const base = { title: "TE", favIconUrl: "", pinned: false, group: null, windowId: null, index: 0, snoozedAt: past - 60000, run: null, wakeAt: past, attempts: 0, error: "" };
        const count = (url) => ev((u) => chrome.tabs.query({}).then((ts) => ts.filter((t) => (t.url || t.pendingUrl) === u).length), url);
        await ev((list) => chrome.storage.local.set({ snoozed: list }), [
          { ...base, id: "zte_open", url: openUrl, waking: past },
          { ...base, id: "zte_lost", url: lostUrl, waking: past },
        ]);
        const r1 = await ev(() => self.wakeDueSnoozes());
        await waitFor(async () => (await count(lostUrl)) === 1, { timeout: 10000 });
        (await ev(() => chrome.tabs.query({}))).filter((t) => (t.url || t.pendingUrl) === lostUrl).forEach((t) => extra.push(t.id));
        assert((await count(openUrl)) === 1, `the open entry's page is open ${await count(openUrl)} times`);
        const list1 = await snoozedList();
        const eOpen = list1.find((e) => e.id === "zte_open");
        const eLost = list1.find((e) => e.id === "zte_lost");
        assert(eOpen && eOpen.wokeAt && eOpen.tabId === tabs[0].id && !("waking" in eOpen), `open entry: ${JSON.stringify(eOpen)}`);
        assert(eLost && eLost.wokeAt && eLost.attempts === 1 && !("waking" in eLost), `lost entry: ${JSON.stringify(eLost)}`);
        assert(r1.ok && r1.woke === 1, `first pass: ${JSON.stringify(r1)}`);
        const r1b = await ev(() => self.wakeDueSnoozes());
        assert(r1b.woke === 0 && (await count(lostUrl)) === 1 && (await count(openUrl)) === 1, `a second pass opened again: ${JSON.stringify(r1b)}`);

        // The mark cannot be written: nothing opens, the entry stays sleeping.
        await ev((list) => chrome.storage.local.set({ snoozed: list }), [{ ...base, id: "zte_sleep", url: sleepUrl }]);
        await ev(() => {
          self.__realSet = chrome.storage.local.set;
          chrome.storage.local.set = function (items) {
            if (items && Array.isArray(items.snoozed) && items.snoozed.some((e) => e && e.waking)) return Promise.reject(new Error("QUOTA_BYTES quota exceeded (test)"));
            return self.__realSet.call(chrome.storage.local, items);
          };
        });
        const r2 = await ev(() => self.wakeDueSnoozes().then((x) => ({ ok: true, x }), (e) => ({ ok: false, error: String(e.message || e) })));
        await ev(() => { chrome.storage.local.set = self.__realSet; delete self.__realSet; });
        await new Promise((res) => setTimeout(res, 800));
        assert(!r2.ok && /quota/i.test(r2.error), `the failed mark write: ${JSON.stringify(r2)}`);
        assert((await count(sleepUrl)) === 0, "a tab opened although its waking mark was not written");
        const eSleep = (await snoozedList()).find((e) => e.id === "zte_sleep");
        assert(eSleep && !eSleep.wokeAt && !("waking" in eSleep), `sleeping entry: ${JSON.stringify(eSleep)}`);
        // With the store back, the next pass wakes it once.
        await ev(() => self.wakeDueSnoozes());
        await waitFor(async () => (await count(sleepUrl)) === 1, { timeout: 10000 });
        (await ev(() => chrome.tabs.query({}))).filter((t) => (t.url || t.pendingUrl) === sleepUrl).forEach((t) => extra.push(t.id));
        record("TE", "PASS", `an entry left "waking" with its page open was marked woken with that tab (${tabs[0].id}) and nothing opened again; one left "waking" with no tab counted one failed try and opened once (attempts 1); a second pass opened nothing; a wake whose mark write failed ("${r2.error}") opened nothing and left the entry sleeping, and the next pass woke it once.`);
      } catch (e) {
        record("TE", "FAIL", e.message);
      } finally {
        await ev(() => { if (self.__realSet) { chrome.storage.local.set = self.__realSet; delete self.__realSet; } }).catch(() => {});
        await ev(() => chrome.storage.local.set({ snoozed: [] })).catch(() => {});
        for (const id of extra) await ev((tid) => chrome.tabs.remove(tid), id).catch(() => {});
        if (winId !== null) await ev((id) => chrome.windows.remove(id), winId).catch(() => {});
        await appPage.bringToFront().catch(() => {});
        await resetUi().catch(() => {});
      }
    }

    // ---------------------------------------------------------------
    // TF. Cancel tells the truth (review fix of 1.7.0): with "record closed tabs" off, Cancel on a
    // snoozed tab says it is the only copy and offers Wake instead (which opens it); with recording
    // on, it asks "Forget it?" and the toast says the page is still in Recently closed.
    // ---------------------------------------------------------------
    if (want("TF")) {
      let winId = null;
      const extra = [];
      const setRecord = (on) => ev(async (v) => {
        const { settings = {} } = await chrome.storage.local.get("settings");
        await chrome.storage.local.set({ settings: { ...settings, recordClosed: v } });
      }, on);
      const rowOf = (id) => `#snoozed-list [data-snooze="${id}"]`;
      async function showRow(id) {
        await waitFor(() => appPage.$eval("#snoozed", (n) => !n.hidden), { timeout: 5000 });
        if ((await appPage.$eval("#snoozed-toggle", (n) => n.getAttribute("aria-expanded"))) !== "true") await appPage.click("#snoozed-toggle");
        await appPage.waitForSelector(rowOf(id));
      }
      try {
        await resetUi();
        const tabs = await makeWindow([`${BASE}/one.html?tf=keep`, `${BASE}/two.html?tf=only`, `${BASE}/three.html?tf=copy`]);
        winId = tabs[0].windowId;
        const snooze = (id) => appPage.evaluate((t) => chrome.runtime.sendMessage({ type: "snoozeTabs", tabIds: [t], wakeAt: Date.now() + 3600000 }), id);
        await setRecord(false);
        const r1 = await snooze(tabs[1].id);
        assert(r1 && r1.ok && r1.snoozed === 1, `snooze: ${JSON.stringify(r1)}`);
        const only = await waitFor(async () => (await snoozedList()).find((e) => String(e.url).includes("tf=only")) || null, { timeout: 5000 });
        await appPage.bringToFront();
        await showRow(only.id);
        await appPage.click(`${rowOf(only.id)} .z-cancel`);
        await appPage.waitForSelector(`${rowOf(only.id)} .z-only`, { timeout: 5000 });
        const onlyText = await appPage.$eval(rowOf(only.id), (n) => n.textContent);
        assert(/only copy/i.test(onlyText) && /Wake instead/.test(onlyText), `row: ${onlyText}`);
        const forgetText = await appPage.$eval(`${rowOf(only.id)} .z-cancel`, (n) => `${n.textContent} | ${n.title}`);
        assert(!/Recently closed/i.test(forgetText), `the forget button still promises Recently closed: ${forgetText}`);
        await appPage.click(`${rowOf(only.id)} .z-wake-instead`);
        const woke = await waitFor(async () => (await ev(() => chrome.tabs.query({}))).find((t) => String(t.url || t.pendingUrl).includes("tf=only")) || null, { timeout: 10000 });
        extra.push(woke.id);

        await setRecord(true);
        const r2 = await snooze(tabs[2].id);
        assert(r2 && r2.ok && r2.snoozed === 1, `snooze 2: ${JSON.stringify(r2)}`);
        const copy = await waitFor(async () => (await snoozedList()).find((e) => String(e.url).includes("tf=copy") && !e.wokeAt) || null, { timeout: 5000 });
        await waitFor(async () => (await ev(() => chrome.storage.local.get("recentlyClosed").then((x) => x.recentlyClosed || []))).some((e) => String(e.url).includes("tf=copy")), { timeout: 5000 });
        await showRow(copy.id);
        await appPage.click(`${rowOf(copy.id)} .z-cancel`);
        await waitFor(async () => (await appPage.$eval(`${rowOf(copy.id)} .z-cancel`, (n) => n.textContent)) === "Forget it?", { timeout: 5000 });
        assert(!(await appPage.$(`${rowOf(copy.id)} .z-only`)), "the only-copy line shows although Recently closed has the page");
        await appPage.click(`${rowOf(copy.id)} .z-cancel`);
        await waitFor(async () => !(await snoozedList()).some((e) => e.id === copy.id), { timeout: 5000 });
        record("TF", "PASS", `recording off: Cancel showed "${onlyText.replace(/\s+/g, " ").trim().slice(0, 120)}", the forget button promised nothing ("${forgetText}"), and Wake instead opened the tab (${woke.id}); recording on (the page in Recently closed): Cancel asked "Forget it?" with no only-copy line, and the second click forgot the snooze.`);
      } catch (e) {
        record("TF", "FAIL", e.message);
      } finally {
        await setRecord(true).catch(() => {});
        await ev(() => chrome.storage.local.set({ snoozed: [] })).catch(() => {});
        for (const id of extra) await ev((tid) => chrome.tabs.remove(tid), id).catch(() => {});
        if (winId !== null) await ev((id) => chrome.windows.remove(id), winId).catch(() => {});
        await appPage.bringToFront().catch(() => {});
        await resetUi().catch(() => {});
      }
    }

    // ---------------------------------------------------------------
    // TG. One snooze per tab (review fix of 1.7.0): two snooze requests for the same tab at once
    // (a double click) make one entry; a tab Chrome does not close (tabs.remove refused, as during
    // a tab drag) is not snoozed: its entry is taken back and the reply says so.
    // ---------------------------------------------------------------
    if (want("TG")) {
      let winId = null;
      try {
        await resetUi();
        const tabs = await makeWindow([`${BASE}/one.html?tg=keep`, `${BASE}/two.html?tg=twice`, `${BASE}/three.html?tg=stuck`]);
        winId = tabs[0].windowId;
        const wakeAt = Date.now() + 3600000;
        const [a, b] = await appPage.evaluate(({ id, at }) => Promise.all([
          chrome.runtime.sendMessage({ type: "snoozeTabs", tabIds: [id], wakeAt: at }),
          chrome.runtime.sendMessage({ type: "snoozeTabs", tabIds: [id], wakeAt: at }),
        ]), { id: tabs[1].id, at: wakeAt });
        assert(a.ok && b.ok && a.snoozed + b.snoozed === 1, `replies: ${JSON.stringify([a, b])}`);
        await waitFor(async () => !(await tabsOf(winId)).some((t) => t.id === tabs[1].id), { timeout: 5000 });
        const twice = (await snoozedList()).filter((e) => String(e.url).includes("tg=twice"));
        assert(twice.length === 1, `entries for the tab: ${twice.length}`);

        await ev(() => {
          self.__realRemove = chrome.tabs.remove;
          chrome.tabs.remove = () => Promise.reject(new Error("Tabs cannot be edited right now (user may be dragging a tab)."));
        });
        const c = await appPage.evaluate(({ id, at }) => chrome.runtime.sendMessage({ type: "snoozeTabs", tabIds: [id], wakeAt: at }), { id: tabs[2].id, at: wakeAt });
        await ev(() => { chrome.tabs.remove = self.__realRemove; delete self.__realRemove; });
        assert(c.ok && c.snoozed === 0 && c.notClosed === 1, `reply: ${JSON.stringify(c)}`);
        assert((await tabsOf(winId)).some((t) => t.id === tabs[2].id), "the stuck tab is gone");
        const stuck = (await snoozedList()).filter((e) => String(e.url).includes("tg=stuck"));
        assert(stuck.length === 0, `the stuck tab kept an entry: ${JSON.stringify(stuck)}`);
        record("TG", "PASS", `two snooze requests at once for one tab: replies ${a.snoozed} and ${b.snoozed}, one entry, the tab closed once; with tabs.remove refused the tab stayed open, the reply said notClosed ${c.notClosed}, snoozed ${c.snoozed}, and no entry was left to wake it.`);
      } catch (e) {
        record("TG", "FAIL", e.message);
      } finally {
        await ev(() => { if (self.__realRemove) { chrome.tabs.remove = self.__realRemove; delete self.__realRemove; } }).catch(() => {});
        await ev(() => chrome.storage.local.set({ snoozed: [] })).catch(() => {});
        if (winId !== null) await ev((id) => chrome.windows.remove(id), winId).catch(() => {});
        await appPage.bringToFront().catch(() => {});
        await resetUi().catch(() => {});
      }
    }

    // ---------------------------------------------------------------
    // 1.8 "Quick note" scenarios NA to NG. Playwright cannot press a browser-level command, so the
    // shortcut is called through self.runQuickNote(tab), the function the quick-note command
    // calls with the tab Chrome hands it. The harness copy holds <all_urls> (for Focus mode), so
    // the script injection here does not prove the activeTab grant itself: that is a real-install
    // check. The box is a page of the extension in a frame that the injected script places
    // (inside a closed shadow root); Playwright reads the frame, and drives it with real key presses.
    // ---------------------------------------------------------------
    const NL = String.fromCharCode(10);
    const LOCAL_127 = `http://127.0.0.1:${PORT}/test-pages`;
    const notesList = () => ev(() => chrome.storage.local.get("notes").then((r) => r.notes || []));
    const clearNotes = () => ev(() => chrome.storage.local.set({ notes: [] }));
    const addNote = (m) => appPage.evaluate((msg) => chrome.runtime.sendMessage({ type: "noteAdd", ...msg }), m);
    const quickNote = (tab) => ev((t) => self.runQuickNote(t), tab);
    const tabNow = (id) => ev((tabId) => chrome.tabs.get(tabId), id);
    const notePage = (part) => waitFor(async () => context.pages().find((p) => p.url().includes(part)) || null, { timeout: 15000 });
    // The box is the extension's frame page inside the web page: Playwright reads it as a frame.
    const noteFrameOf = (page) => page.frames().find((f) => f.url().includes("app/quick-note-frame.html")) || null;
    // The frame that drew the box (a page's own copies of the frame page stay empty).
    const boxState = async (page) => {
      for (const f of page.frames().filter((x) => x.url().includes("app/quick-note-frame.html"))) {
        const state = await f.evaluate(() => {
          const b = document.getElementById("qn-box");
          if (!b) return null;
          const on = document.querySelector('[role="radio"][aria-checked="true"]');
          return { text: b.textContent, value: document.getElementById("qn-text").value, scope: on ? on.dataset.scope : "", status: document.getElementById("qn-status").textContent, focusIsArea: document.activeElement === document.getElementById("qn-text") };
        }).catch(() => null);
        if (state) return state;
      }
      return null;
    };
    // The holder the injected script keeps in the extension's isolated world: the element with the random name.
    const holderState = (tabId) => ev((id) => chrome.scripting.executeScript({ target: { tabId: id }, func: () => {
      const b = globalThis.tabvaultNoteBox;
      if (!b) return null;
      const r = b.host.getBoundingClientRect();
      return { shadow: b.host.shadowRoot === null ? "closed" : "open", tag: b.host.localName, attrs: b.host.getAttributeNames(), size: [Math.round(r.width), Math.round(r.height)], src: b.frame.src.split("#")[0], pointer: b.host.style.getPropertyValue("pointer-events"), opacity: b.frame.style.getPropertyValue("opacity") };
    } }).then((res) => (res[0] ? res[0].result : null)), tabId);
    // What the page itself can find of the holder: a plain div under the document element whose only attribute is its style.
    const holdersIn = (page) => page.evaluate(() => [...document.documentElement.children].filter((e) => e.tagName === "DIV" && e.getAttributeNames().join() === "style").length);
    const iconOf = (id) => ev(async (tabId) => ({
      text: await chrome.action.getBadgeText({ tabId }), color: (await chrome.action.getBadgeBackgroundColor({ tabId })).join(), title: await chrome.action.getTitle({ tabId }),
      globalText: await chrome.action.getBadgeText({}), globalColor: (await chrome.action.getBadgeBackgroundColor({})).join(), globalTitle: await chrome.action.getTitle({}),
    }), id);
    // chrome.storage hands an object's keys back in its own order: notes are compared field by field.
    const canon = (list) => JSON.stringify(list.map((n) => Object.keys(n).sort().map((k) => [k, n[k]])));
    const NOTE_PLATE = "23,25,28,255"; // lib/notes.js NOTE_BADGE_COLOR
    const COUNT_PLATE = "183,121,31,255"; // lib/badge.js BADGE_COLOR

    // ---------------------------------------------------------------
    // NA. The shortcut path on a web page: the box appears at the top right inside a closed shadow
    // root, the page sees one element with a random name; typing, Shift+Enter (a new line) and
    // Enter save a note for this site (host, text, dates, the tab's title; nothing else) and the
    // box closes by itself. A second press shows the note above the text area; Tab then Space
    // moves the switch to All sites and Enter saves there; Esc closes without saving.
    // ---------------------------------------------------------------
    if (want("NA")) {
      let winId = null;
      try {
        await resetUi();
        await clearNotes();
        const tabs = await makeWindow([`${BASE}/one.html?na=1`]);
        winId = tabs[0].windowId;
        const page = await notePage("one.html?na=1");
        await page.bringToFront();
        const tab = await tabNow(tabs[0].id);
        const first = await quickNote(tab);
        assert(first && first.ok && first.mode === "inject" && first.host === "localhost", `first press: ${JSON.stringify(first)}`);
        const b1 = await waitFor(async () => { const b = await boxState(page); return b && b.focusIsArea ? b : null; }, { timeout: 10000 });
        const h1 = await holderState(tab.id);
        assert(h1 && h1.shadow === "closed" && h1.attrs.join() === "style" && h1.src.endsWith("/app/quick-note-frame.html") && !h1.src.startsWith(ownPrefix), `holder: ${JSON.stringify(h1)}`);
        assert(h1.tag === "div" && h1.pointer === "auto" && h1.opacity === "1", `holder once drawn: ${JSON.stringify(h1)}`);
        assert(b1.text.includes("Quick note") && b1.text.includes("localhost") && b1.text.includes("Your note") && b1.text.includes("This site") && b1.text.includes("All sites") && b1.text.includes("Save"), `box text: ${b1.text}`);
        assert(b1.scope === "site" && b1.focusIsArea && !b1.text.includes("Open all notes"), `box start: ${JSON.stringify(b1)}`);
        const seen = await page.evaluate(() => { const h = [...document.documentElement.children].find((e) => e.tagName === "DIV" && e.getAttributeNames().join() === "style"); return h ? { shadow: h.shadowRoot === null ? "hidden" : "visible", id: h.id, cls: h.className, text: h.textContent, kids: h.childElementCount, custom: h.localName.includes("-") } : null; });
        assert(seen && seen.shadow === "hidden" && !seen.id && !seen.cls && seen.text === "" && seen.kids === 0 && !seen.custom && (await holdersIn(page)) === 1, `what the page sees: ${JSON.stringify(seen)}`);

        await page.keyboard.type("Ask Faisal about the release branch");
        await page.keyboard.press("Shift+Enter");
        await page.keyboard.type("before merging.");
        assert((await notesList()).length === 0, "something was saved before Enter");
        await page.keyboard.press("Enter");
        const saved = await waitFor(async () => { const l = await notesList(); return l.length === 1 ? l[0] : null; }, { timeout: 5000 });
        assert(saved.text === "Ask Faisal about the release branch" + NL + "before merging.", `text: ${JSON.stringify(saved.text)}`);
        assert(saved.scope === "site" && saved.host === "localhost" && saved.title === tab.title && saved.createdAt === saved.updatedAt, `note: ${JSON.stringify(saved)}`);
        assert(Object.keys(saved).sort().join() === "createdAt,host,id,scope,text,title,updatedAt", `stored fields: ${Object.keys(saved).sort().join()}`);
        await waitFor(async () => (await boxState(page)) === null && (await holderState(tab.id)) === null, { timeout: 5000 });
        assert((await holdersIn(page)) === 0, "the holder stayed in the page after saving");

        const second = await quickNote(await tabNow(tab.id));
        assert(second.mode === "inject", `second press: ${JSON.stringify(second)}`);
        const b2 = await waitFor(() => boxState(page), { timeout: 10000 });
        assert(b2.text.includes("1 note for this site") && b2.text.includes("Ask Faisal about the release branch") && b2.text.includes("Add another") && b2.text.includes("Open all notes") && !b2.text.includes("for all sites"), `second box: ${b2.text}`);
        await page.keyboard.type("Renew the domain");
        await page.keyboard.press("Tab");
        await page.keyboard.press("Space");
        const b3 = await boxState(page);
        assert(b3.scope === "all" && b3.value === "Renew the domain", `after Tab, Space: ${JSON.stringify({ scope: b3.scope, value: b3.value })}`);
        await page.keyboard.press("Enter");
        const everywhere = await waitFor(async () => (await notesList()).find((n) => n.scope === "all") || null, { timeout: 5000 });
        assert(everywhere.text === "Renew the domain" && everywhere.host === "" && !("title" in everywhere), `all-sites note: ${JSON.stringify(everywhere)}`);
        await waitFor(async () => (await boxState(page)) === null, { timeout: 5000 });

        await quickNote(await tabNow(tab.id));
        const b4 = await waitFor(() => boxState(page), { timeout: 10000 });
        assert(b4.text.indexOf("1 note for this site") < b4.text.indexOf("1 note for all sites") && b4.text.indexOf("1 note for all sites") > 0, `headings: ${b4.text}`);
        await page.keyboard.type("never saved");
        await page.keyboard.press("Escape");
        await waitFor(async () => (await boxState(page)) === null, { timeout: 5000 });
        // A script of the page cannot save through the box: it has no way in, and a made-up event is ignored.
        await quickNote(await tabNow(tab.id));
        await waitFor(() => boxState(page), { timeout: 10000 });
        await page.evaluate(() => { const h = [...document.documentElement.children].find((e) => e.tagName === "DIV" && e.getAttributeNames().join() === "style"); for (const type of ["keydown", "click"]) h.dispatchEvent(new KeyboardEvent(type, { key: "Enter", bubbles: true, composed: true })); h.click(); });
        await noteFrameOf(page).evaluate(() => { const a = document.getElementById("qn-text"); a.value = "forged"; document.getElementById("qn-save").click(); a.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
        await new Promise((r) => setTimeout(r, 500));
        await page.keyboard.press("Escape");
        const total = (await notesList()).length;
        assert(total === 2, `notes after Esc and the made-up events: ${total}`);
        record("NA", "PASS", `runQuickNote on ${tab.url}: mode inject, a holder (a plain ${h1.tag}) with a closed shadow root (the page sees no id, class, text or child) of ${h1.size.join(" x ")} px whose frame is the extension's page at a per-session address; typed two lines with Shift+Enter, Enter saved ${JSON.stringify(saved.text)} for host "${saved.host}" with title "${saved.title}" and only the seven fields; the box closed itself. Second press listed "1 note for this site"; Tab then Space chose All sites, Enter saved "${everywhere.text}" with no host; third press showed both headings in order; Esc and untrusted events saved nothing (2 notes).`);
      } catch (e) {
        record("NA", "FAIL", e.message);
      } finally {
        await clearNotes().catch(() => {});
        if (winId !== null) await ev((id) => chrome.windows.remove(id), winId).catch(() => {});
        await appPage.bringToFront().catch(() => {});
        await resetUi().catch(() => {});
      }
    }

    // ---------------------------------------------------------------
    // NB. Coming back: the per-tab badge. A tab whose site has notes shows their count on its own
    // plate with the tooltip "<n> notes for <host>"; the tab beside it on another site keeps the
    // global badge (the tab count). An all-sites note is not counted but shows in the box on the
    // other site under its own heading. The badge follows a navigation into and out of the site,
    // a new note, Focus mode's dot (which wins), the setting, the tab-count badge set to Off, and
    // the deletion of the notes.
    // ---------------------------------------------------------------
    if (want("NB")) {
      let winId = null;
      try {
        await resetUi();
        await clearNotes();
        const tabs = await makeWindow([`${BASE}/one.html?nb=site`, `${LOCAL_127}/two.html?nb=other`]);
        winId = tabs[0].windowId;
        const siteTab = tabs[0];
        const otherTab = tabs[1];
        const a1 = await addNote({ text: "First note here", scope: "site", host: "localhost" });
        await new Promise((r) => setTimeout(r, 20));
        const a2 = await addNote({ text: "Second note here", scope: "site", host: "localhost" });
        const a3 = await addNote({ text: "Shown everywhere", scope: "all" });
        assert(a1.ok && a2.ok && a3.ok, `seeding: ${JSON.stringify([a1, a2, a3])}`);
        const withNotes = await waitFor(async () => { const i = await iconOf(siteTab.id); return i.text === "2" ? i : null; }, { timeout: 8000 });
        assert(withNotes.color === NOTE_PLATE && withNotes.title === "2 notes for this site (localhost): click to open them", `tab with notes: ${JSON.stringify(withNotes)}`);
        const beside = await iconOf(otherTab.id);
        assert(beside.text === beside.globalText && beside.color === COUNT_PLATE && beside.title === beside.globalTitle && beside.globalColor === COUNT_PLATE, `tab without notes: ${JSON.stringify(beside)}`);

        // The box on the other site: the all-sites note under its heading, none of localhost's.
        const otherPage = await notePage("two.html?nb=other");
        await ev((id) => chrome.tabs.update(id, { active: true }), otherTab.id);
        await otherPage.bringToFront();
        const r = await quickNote(await tabNow(otherTab.id));
        assert(r.mode === "inject" && r.host === "127.0.0.1", `box on the other site: ${JSON.stringify(r)}`);
        const ob = await waitFor(() => boxState(otherPage), { timeout: 10000 });
        assert(ob.text.includes("127.0.0.1") && ob.text.includes("1 note for all sites") && ob.text.includes("Shown everywhere") && !ob.text.includes("for this site") && !ob.text.includes("First note here"), `other site's box: ${ob.text}`);
        await otherPage.keyboard.press("Escape");
        const sitePage = await notePage("one.html?nb=site");
        await ev((id) => chrome.tabs.update(id, { active: true }), siteTab.id);
        await sitePage.bringToFront();
        await quickNote(await tabNow(siteTab.id));
        const sb = await waitFor(() => boxState(sitePage), { timeout: 10000 });
        const order = [sb.text.indexOf("2 notes for this site"), sb.text.indexOf("Second note here"), sb.text.indexOf("First note here"), sb.text.indexOf("1 note for all sites"), sb.text.indexOf("Shown everywhere")];
        assert(order.every((x, i) => x >= 0 && (i === 0 || x > order[i - 1])), `this site's box order (newest first, then all sites): ${JSON.stringify(order)} ${sb.text}`);
        await sitePage.keyboard.press("Escape");

        // A navigation into the site sets the badge again (Chrome drops a tab's own badge on navigation); out of it, the global one is back.
        await ev(({ id, url }) => chrome.tabs.update(id, { url }), { id: otherTab.id, url: `${BASE}/three.html?nb=moved` });
        const moved = await waitFor(async () => { const i = await iconOf(otherTab.id); return i.text === "2" && i.color === NOTE_PLATE ? i : null; }, { timeout: 10000 });
        await ev(({ id, url }) => chrome.tabs.update(id, { url }), { id: otherTab.id, url: `${LOCAL_127}/two.html?nb=back` });
        const back = await waitFor(async () => { const i = await iconOf(otherTab.id); return i.text === i.globalText && i.color === COUNT_PLATE && i.title === i.globalTitle ? i : null; }, { timeout: 10000 });

        await addNote({ text: "Third note here", scope: "site", host: "localhost" });
        const three = await waitFor(async () => { const i = await iconOf(siteTab.id); return i.text === "3" && i.title === "3 notes for this site (localhost): click to open them" ? i : null; }, { timeout: 8000 });

        // Focus mode's dot wins everywhere while it is on.
        const ownWindow = await appPage.evaluate(() => chrome.tabs.getCurrent().then((x) => x.windowId));
        await ev((id) => self.runFocusCommand(id), ownWindow);
        const dot = await waitFor(async () => { const i = await iconOf(siteTab.id); return i.text === "●" && i.globalText === "●" ? i : null; }, { timeout: 8000 });
        await ev(() => self.liftFocus());
        await waitFor(async () => (await iconOf(siteTab.id)).text === "3", { timeout: 8000 });

        // The setting off: the global badge. The tab-count badge Off with the setting on: the notes count still shows.
        await appPage.evaluate(() => window.TabVaultApp.saveSettings({ notesBadge: false }));
        const off = await waitFor(async () => { const i = await iconOf(siteTab.id); return i.text === i.globalText && i.color === COUNT_PLATE ? i : null; }, { timeout: 8000 });
        await appPage.evaluate(() => window.TabVaultApp.saveSettings({ notesBadge: true, badge: "off" }));
        const countOff = await waitFor(async () => { const i = await iconOf(siteTab.id); return i.text === "3" && i.globalText === "" ? i : null; }, { timeout: 8000 });
        const besideOff = await iconOf(otherTab.id);
        assert(besideOff.text === "", `other tab with the tab-count badge off: ${JSON.stringify(besideOff)}`);
        await appPage.evaluate(() => window.TabVaultApp.saveSettings({ badge: "total" }));
        await waitFor(async () => (await iconOf(otherTab.id)).text !== "", { timeout: 8000 });
        // The Settings dialog has the switch, under Icon badge, on by default.
        await openMenuItem("#btn-settings");
        await appPage.waitForSelector("#dialog #notes-badge");
        const switchOn = await appPage.$eval("#dialog #notes-badge", (n) => n.checked);
        assert(switchOn, "the Settings switch is off");
        await resetUi();

        // The notes gone: the global badge again, with its colours and title.
        const ids = (await notesList()).filter((n) => n.scope === "site").map((n) => n.id);
        const del = await appPage.evaluate((list) => chrome.runtime.sendMessage({ type: "noteDelete", ids: list }), ids);
        assert(del.ok && del.removed.length === 3, `delete: ${JSON.stringify(del)}`);
        const cleared = await waitFor(async () => { const i = await iconOf(siteTab.id); return i.text === i.globalText && i.color === COUNT_PLATE && i.title === i.globalTitle ? i : null; }, { timeout: 8000 });
        record("NB", "PASS", `tab on localhost: badge "${withNotes.text}" on plate ${withNotes.color}, tooltip "${withNotes.title}"; the tab beside it on 127.0.0.1 kept the global "${beside.text}" on ${beside.color} ("${beside.title}"); its box listed only "1 note for all sites"; localhost's box listed its two notes newest first, then the all-sites one. Navigating the other tab into localhost gave it "${moved.text}", back out the global "${back.text}"; a third note made "${three.text}"; Focus on showed "${dot.text}", lifted "3" again; setting off: "${off.text}" (global); tab-count badge Off with the setting on: "${countOff.text}" on the notes tab and "" elsewhere; notes deleted: "${cleared.text}" on ${cleared.color}.`);
      } catch (e) {
        record("NB", "FAIL", e.message);
      } finally {
        await ev(() => self.liftFocus()).catch(() => {});
        await appPage.evaluate(() => window.TabVaultApp.saveSettings({ notesBadge: true, badge: "total" })).catch(() => {});
        await clearNotes().catch(() => {});
        if (winId !== null) await ev((id) => chrome.windows.remove(id), winId).catch(() => {});
        await appPage.bringToFront().catch(() => {});
        await resetUi().catch(() => {});
      }
    }

    // ---------------------------------------------------------------
    // NC. The dashboard's Notes section: hidden without notes, then "4 notes · 2 sites", collapsed;
    // opened, the All sites group first and the sites by name, newest first; Edit changes the text
    // (Enter saves); Delete, then Undo brings the same note back; Open site goes to the open tab of
    // that site; the search box filters by text and by site; the three chips; New note from the
    // section header (All sites) and from the menu (a typed site); the length limit's message.
    // ---------------------------------------------------------------
    if (want("NC")) {
      let winId = null;
      try {
        await resetUi();
        await clearNotes();
        await waitFor(async () => appPage.$eval("#notes", (n) => n.hidden), { timeout: 5000 });
        const tabs = await makeWindow([`${BASE}/one.html?nc=front`, `${LOCAL_127}/two.html?nc=site`]);
        winId = tabs[0].windowId;
        await appPage.evaluate(() => window.TabVaultApp.refresh());
        const seeds = [
          { text: "Ask Faisal about the release branch", scope: "site", host: "github.com", title: "Pull requests" },
          { text: "Use the work account", scope: "site", host: "github.com" },
          { text: "Chapter 6 slides are the ones in the exam", scope: "site", host: "127.0.0.1" },
          { text: "Renew the domain before the 20th", scope: "all" },
        ];
        for (const s of seeds) { const r = await addNote(s); assert(r.ok, `seed ${s.text}: ${JSON.stringify(r)}`); await new Promise((res) => setTimeout(res, 15)); }
        await waitFor(async () => appPage.$eval("#notes", (n) => !n.hidden), { timeout: 5000 });
        const summary = await waitForTextContains(appPage, "#notes-count", "4 notes", 5000);
        assert(summary === "4 notes · 2 sites", `summary "${summary}"`);
        // 1.9: the Notes section of its own: not drawn while Tabs is shown, opened from the switcher.
        assert(await appPage.$eval("#notes-list", (n) => n.hidden), "the notes list is drawn in the Tabs section");
        assert((await appPage.$eval("#sec-notes-count", (n) => n.textContent)) === "4", "the switcher does not count the notes");
        await appPage.fill("#search", "faisal");
        const tabsSearchCount = await waitFor(async () => { const t = await appPage.$eval("#sec-notes-count", (n) => n.textContent); return t === "1 of 4" ? t : null; }, { timeout: 5000 });
        assert(await appPage.$eval("#notes-list", (n) => n.hidden), "a search in Tabs opened the notes");
        await appPage.fill("#search", "");
        await appPage.click("#sec-notes");
        const groupsOf = () => appPage.$$eval("#notes-list .ngroup", (gs) => gs.map((g) => [g.dataset.site, [...g.querySelectorAll(".ntext")].map((x) => x.textContent)]));
        const groups = await groupsOf();
        assert(JSON.stringify(groups) === JSON.stringify([["all", [seeds[3].text]], ["127.0.0.1", [seeds[2].text]], ["github.com", [seeds[1].text, seeds[0].text]]]), `groups: ${JSON.stringify(groups)}`);
        const stored = await notesList();
        const idOf = (text) => stored.find((n) => n.text === text).id;
        const metaOf = (id) => appPage.$eval(`.nrow[data-note="${id}"] .nmeta`, (n) => n.textContent);
        const metaTitle = await metaOf(idOf(seeds[0].text));
        const metaAll = await metaOf(idOf(seeds[3].text));
        assert(metaTitle.includes("Today") && metaTitle.includes('written on "Pull requests"') && metaAll.includes("shown on every site"), `meta lines: "${metaTitle}" / "${metaAll}"`);
        const acts = await appPage.$$eval(`.nrow[data-note="${idOf(seeds[3].text)}"] .nacts button`, (bs) => bs.map((b) => b.textContent));
        const actsSite = await appPage.$$eval(`.nrow[data-note="${idOf(seeds[0].text)}"] .nacts button`, (bs) => bs.map((b) => b.textContent));
        assert(acts.join() === "Edit,Delete" && actsSite.join() === "Open site,Edit,Delete", `actions: ${acts.join()} / ${actsSite.join()}`);

        // Edit.
        const editId = idOf(seeds[1].text);
        await appPage.click(`.nrow[data-note="${editId}"] .n-edit`);
        await appPage.waitForSelector("#dialog #note-text");
        assert((await appPage.$eval("#note-text", (n) => n.value)) === seeds[1].text, "the edit box does not hold the note's text");
        await appPage.fill("#note-text", "Use the work account here, not the personal one");
        await appPage.press("#note-text", "Enter");
        const edited = await waitFor(async () => { const n = (await notesList()).find((x) => x.id === editId); return n && n.text.includes("not the personal one") ? n : null; }, { timeout: 5000 });
        assert(edited.updatedAt >= edited.createdAt && edited.host === "github.com" && edited.scope === "site", `edited note: ${JSON.stringify(edited)}`);
        await waitFor(async () => appPage.$eval("#dialog-backdrop", (n) => n.hidden), { timeout: 5000 });
        await waitFor(async () => (await appPage.$eval(`.nrow[data-note="${editId}"] .ntext`, (n) => n.textContent)).includes("not the personal one"), { timeout: 5000 });

        // Delete, then Undo.
        const delId = idOf(seeds[2].text);
        const before = (await notesList()).find((n) => n.id === delId);
        await appPage.click(`.nrow[data-note="${delId}"] .n-delete`);
        await waitFor(async () => (await notesList()).length === 3, { timeout: 5000 });
        const undoText = await waitForTextContains(appPage, "#notes-list .nundo", "deleted", 5000);
        assert(!(await appPage.$(`.nrow[data-note="${delId}"]`)), "the deleted note is still listed");
        await appPage.click("#notes-undo");
        const restored = await waitFor(async () => (await notesList()).find((n) => n.id === delId) || null, { timeout: 5000 });
        assert(JSON.stringify(restored) === JSON.stringify(before), `restored note: ${JSON.stringify(restored)} vs ${JSON.stringify(before)}`);
        await appPage.waitForSelector(`.nrow[data-note="${delId}"]`, { timeout: 5000 });
        assert(!(await appPage.$("#notes-undo")), "Undo is still offered after it was used");

        // The search box matches the text and the site.
        await appPage.fill("#search", "faisal");
        const byText = await waitForTextContains(appPage, "#notes-count", "1 of", 5000);
        const rowsText = await appPage.$$eval("#notes-list .ntext", (ns) => ns.map((n) => n.textContent));
        assert(byText === "1 of 4 notes · 2 sites" && rowsText.length === 1 && rowsText[0] === seeds[0].text, `search by text: "${byText}" ${JSON.stringify(rowsText)}`);
        await appPage.fill("#search", "GitHub");
        await waitForTextContains(appPage, "#notes-count", "2 of", 5000);
        const rowsSite = await appPage.$$eval("#notes-list .nrow", (ns) => ns.length);
        assert(rowsSite === 2, `search by site: ${rowsSite} rows`);
        await appPage.fill("#search", "zzzznothing");
        await waitForTextContains(appPage, "#notes-count", "0 of", 5000);
        await appPage.fill("#search", "");
        await waitFor(async () => (await appPage.$eval("#notes-count", (n) => n.textContent)) === "4 notes · 2 sites", { timeout: 5000 });

        // The chips.
        await appPage.click('.nchip[data-filter="all"]');
        const onlyAll = (await groupsOf()).map((g) => g[0]);
        await appPage.click('.nchip[data-filter="site"]');
        const onlySites = (await groupsOf()).map((g) => g[0]);
        await appPage.click('.nchip[data-filter="everything"]');
        const everything = (await groupsOf()).map((g) => g[0]);
        assert(onlyAll.join() === "all" && onlySites.join() === "127.0.0.1,github.com" && everything.join() === "all,127.0.0.1,github.com", `chips: ${onlyAll.join()} | ${onlySites.join()} | ${everything.join()}`);

        // Open site: the open tab of that site comes to the front; no tab is opened.
        const countBefore = (await ev(() => chrome.tabs.query({}))).length;
        assert(!(await tabNow(tabs[1].id)).active, "the 127.0.0.1 tab is already in front");
        await appPage.click(`.nrow[data-note="${delId}"] .n-open`);
        await waitFor(async () => (await ev(() => chrome.tabs.query({ active: true }))).some((t) => String(t.url).startsWith("http://127.0.0.1")), { timeout: 5000 });
        const countAfter = (await ev(() => chrome.tabs.query({}))).length;
        assert(countAfter === countBefore, `Open site opened a tab: ${countBefore} -> ${countAfter}`);
        await appPage.bringToFront();

        // New note: the section header (All sites by default, Enter saves) and the menu (a typed site).
        await appPage.click("#notes-new");
        await appPage.waitForSelector("#dialog #note-text");
        assert(await appPage.$eval("#note-scope-all", (n) => n.checked), "New note does not start on All sites");
        await appPage.click("#note-save");
        const emptyErr = await waitForTextContains(appPage, "#note-error", "Write something", 3000);
        await appPage.fill("#note-text", "From the section header");
        await appPage.press("#note-text", "Enter");
        const fromHeader = await waitFor(async () => (await notesList()).find((n) => n.text === "From the section header") || null, { timeout: 5000 });
        assert(fromHeader.scope === "all" && fromHeader.host === "", `header note: ${JSON.stringify(fromHeader)}`);
        await waitFor(async () => appPage.$eval("#dialog-backdrop", (n) => n.hidden), { timeout: 5000 });
        await openMenuItem("#btn-note");
        await appPage.waitForSelector("#dialog #note-text");
        await appPage.fill("#note-text", "From the menu");
        await appPage.fill("#note-site", "WWW.Example.com");
        assert(await appPage.$eval("#note-scope-site", (n) => n.checked), "typing a site did not choose the site");
        await appPage.click("#note-save");
        const fromMenu = await waitFor(async () => (await notesList()).find((n) => n.text === "From the menu") || null, { timeout: 5000 });
        assert(fromMenu.scope === "site" && fromMenu.host === "example.com" && !("title" in fromMenu), `menu note: ${JSON.stringify(fromMenu)}`);
        await waitFor(async () => (await appPage.$eval("#notes-count", (n) => n.textContent)) === "6 notes · 3 sites", { timeout: 5000 });

        // The limits answer with a clear message and store nothing.
        const tooLong = await addNote({ text: "x".repeat(2001), scope: "all" });
        const noSite = await addNote({ text: "no site", scope: "site", host: "not a host" });
        assert(!tooLong.ok && tooLong.error.includes("2,000") && !noSite.ok && (await notesList()).length === 6, `limits: ${JSON.stringify([tooLong, noSite])}`);
        record("NC", "PASS", `hidden with no notes, then "${summary}", not drawn in Tabs (a search there counts "${tabsSearchCount}" in the switcher); groups ${JSON.stringify(groups.map((g) => [g[0], g[1].length]))} with the All sites group first; meta "${metaTitle}" and "${metaAll}"; Edit saved on Enter and kept site and scope; Delete showed "${undoText.trim()}" and Undo restored the same note (id, dates); search "faisal" -> "${byText}", "GitHub" -> 2 rows, no match -> 0; chips: ${onlyAll.join()} | ${onlySites.join()} | ${everything.join()}; Open site focused the open 127.0.0.1 tab (${countBefore} tabs before and after); New note from the header saved for all sites (empty: "${emptyErr.trim()}"), from the menu for "${fromMenu.host}" (typed WWW.Example.com); 2,001 characters refused: "${tooLong.error}".`);
      } catch (e) {
        record("NC", "FAIL", e.message);
      } finally {
        await clearNotes().catch(() => {});
        if (winId !== null) await ev((id) => chrome.windows.remove(id), winId).catch(() => {});
        await appPage.bringToFront().catch(() => {});
        await resetUi().catch(() => {});
      }
    }

    // ---------------------------------------------------------------
    // ND. Where the box cannot be injected. On a chrome:// page the command calls
    // chrome.sidePanel.open synchronously (stubbed: Playwright cannot drive the panel) and leaves
    // a request; the ?panel=1 page of that window opens the note box on All sites and saves there.
    // A protected web page (the Web Store's address) hands its site to the panel. When the panel
    // does not open, or the page refuses the script, the dashboard opens in a new tab with the
    // box. Pressed on the TabVault page itself, that page opens the box. An incognito tab: nothing.
    // ---------------------------------------------------------------
    if (want("ND")) {
      const extra = [];
      try {
        await resetUi();
        await clearNotes();
        const ownTab = await appPage.evaluate(() => chrome.tabs.getCurrent());
        const ownWindow = ownTab.windowId;
        const chromeTab = await ev((w) => chrome.tabs.create({ windowId: w, url: "chrome://version/", active: false }), ownWindow);
        extra.push(chromeTab.id);
        const loaded = await waitFor(async () => { const t = await tabNow(chromeTab.id); return t.status === "complete" && String(t.url).startsWith("chrome://") ? t : null; }, { timeout: 10000 });
        const withPanelStub = (tab, fail) => ev(async ({ t, bad }) => {
          const real = chrome.sidePanel.open;
          const calls = [];
          chrome.sidePanel.open = (opts) => { calls.push(opts); return bad ? Promise.reject(new Error("no panel here")) : Promise.resolve(); };
          try {
            const p = self.runQuickNote(t);
            const syncCalls = calls.slice(); // read before any await: the call must be synchronous
            const reply = await p;
            const noteRequest = self.lastNoteRequest || null; // a page may already have consumed the stored one
            return { reply, syncCalls, stubbed: chrome.sidePanel.open !== real, request: noteRequest };
          } finally { chrome.sidePanel.open = real; }
        }, { t: tab, bad: Boolean(fail) });

        const onChrome = await withPanelStub(loaded, false);
        assert(onChrome.stubbed, "chrome.sidePanel.open could not be stubbed in the worker");
        assert(onChrome.reply.mode === "panel" && onChrome.syncCalls.length === 1 && onChrome.syncCalls[0].windowId === ownWindow, `chrome:// page: ${JSON.stringify(onChrome)}`);
        assert(onChrome.request.kind === "write" && onChrome.request.target === "panel" && onChrome.request.host === "" && onChrome.request.title === "" && onChrome.request.windowId === ownWindow, `request: ${JSON.stringify(onChrome.request)}`);
        const panelTab = await ev(({ w, u }) => chrome.tabs.create({ windowId: w, url: u, active: false }), { w: ownWindow, u: `${ownPrefix}app/index.html?panel=1` });
        extra.push(panelTab.id);
        const panelPage = await notePage("index.html?panel=1");
        attachPageListeners(panelPage);
        await panelPage.waitForSelector("#dialog #note-text", { timeout: 10000 });
        const panelStart = await panelPage.evaluate(() => ({ all: document.getElementById("note-scope-all").checked, siteField: Boolean(document.getElementById("note-site")), layout: document.documentElement.dataset.layout, focus: document.activeElement.id }));
        assert(panelStart.all && panelStart.siteField && panelStart.layout === "panel" && panelStart.focus === "note-text", `panel box: ${JSON.stringify(panelStart)}`);
        await panelPage.fill("#note-text", "Written from a chrome page");
        await panelPage.press("#note-text", "Enter");
        const fromChrome = await waitFor(async () => (await notesList()).find((n) => n.text === "Written from a chrome page") || null, { timeout: 5000 });
        assert(fromChrome.scope === "all" && fromChrome.host === "", `note from the chrome page: ${JSON.stringify(fromChrome)}`);

        // A page Chrome protects but that has a site (the Web Store): the panel box is scoped to it.
        await new Promise((r) => setTimeout(r, 30));
        const store = await withPanelStub({ id: chromeTab.id, windowId: ownWindow, url: "https://chromewebstore.google.com/detail/x", status: "complete", incognito: false, title: "Store page" }, false);
        assert(store.reply.mode === "panel" && store.request.host === "chromewebstore.google.com" && store.request.title === "Store page", `web store: ${JSON.stringify(store)}`);
        await panelPage.waitForSelector("#dialog #note-host", { timeout: 10000 });
        const scoped = await panelPage.evaluate(() => ({ host: document.getElementById("note-host").textContent, site: document.getElementById("note-scope-site").checked, siteField: Boolean(document.getElementById("note-site")) }));
        assert(scoped.host === "chromewebstore.google.com" && scoped.site && !scoped.siteField, `scoped panel box: ${JSON.stringify(scoped)}`);
        await panelPage.fill("#note-text", "Check the listing text");
        await panelPage.click("#note-save");
        const fromStore = await waitFor(async () => (await notesList()).find((n) => n.text === "Check the listing text") || null, { timeout: 5000 });
        assert(fromStore.scope === "site" && fromStore.host === "chromewebstore.google.com" && fromStore.title === "Store page", `note from the store page: ${JSON.stringify(fromStore)}`);

        // The panel does not open: the dashboard in a new tab, with the box.
        const tabsBefore = (await ev(() => chrome.tabs.query({}))).map((t) => t.id);
        const noPanel = await withPanelStub(loaded, true);
        assert(noPanel.reply.mode === "page" && noPanel.reply.why.includes("no panel here") && noPanel.request.target === "page", `panel refused: ${JSON.stringify(noPanel)}`);
        const fallbackPage = await notePage(`index.html?note=${noPanel.request.at}`);
        attachPageListeners(fallbackPage);
        await fallbackPage.waitForSelector("#dialog #note-text", { timeout: 10000 });
        const fbFocus = await fallbackPage.evaluate(() => document.activeElement.id);
        assert(fbFocus === "note-text", `dashboard fallback focus: ${fbFocus}`);
        for (const t of await ev(() => chrome.tabs.query({}))) if (!tabsBefore.includes(t.id)) extra.push(t.id);

        // The page refuses the script (a PDF viewer, a file page without access): the same fallback.
        const web = await ev(({ w, u }) => chrome.tabs.create({ windowId: w, url: u, active: false }), { w: ownWindow, u: `${BASE}/one.html?nd=refuses` });
        extra.push(web.id);
        const webTab = await waitFor(async () => { const t = await tabNow(web.id); return t.status === "complete" && t.url.includes("nd=refuses") ? t : null; }, { timeout: 10000 });
        const tabsBefore2 = (await ev(() => chrome.tabs.query({}))).map((t) => t.id);
        const refused = await ev(async (t) => {
          const real = chrome.scripting.executeScript;
          chrome.scripting.executeScript = () => Promise.reject(new Error("Cannot access contents of the page."));
          try { return { reply: await self.runQuickNote(t), stubbed: chrome.scripting.executeScript !== real }; } finally { chrome.scripting.executeScript = real; }
        }, webTab);
        assert(refused.stubbed && refused.reply.mode === "page" && refused.reply.why.includes("refused"), `script refused: ${JSON.stringify(refused)}`);
        const refusedPage = await waitFor(async () => context.pages().find((p) => p.url().includes("index.html?note=") && p !== fallbackPage) || null, { timeout: 10000 });
        attachPageListeners(refusedPage);
        await refusedPage.waitForSelector("#dialog #note-host", { timeout: 10000 });
        const refusedHost = await refusedPage.$eval("#note-host", (n) => n.textContent);
        assert(refusedHost === "localhost", `dashboard fallback keeps the site: ${refusedHost}`);
        for (const t of await ev(() => chrome.tabs.query({}))) if (!tabsBefore2.includes(t.id)) extra.push(t.id);

        // Pressed while the TabVault page is in front: that page opens the box. Incognito: nothing.
        await appPage.bringToFront();
        const own = await quickNote(await tabNow(ownTab.id));
        assert(own.mode === "own", `on the TabVault page: ${JSON.stringify(own)}`);
        await appPage.waitForSelector("#dialog #note-text", { timeout: 10000 });
        await resetUi();
        const requestBefore = await ev(() => Promise.resolve(self.lastNoteRequest ? self.lastNoteRequest.at : null));
        const priv = await quickNote({ id: webTab.id, windowId: ownWindow, url: webTab.url, status: "complete", incognito: true, title: "private" });
        const requestAfter = await ev(() => Promise.resolve(self.lastNoteRequest ? self.lastNoteRequest.at : null));
        assert(priv.mode === "none" && requestAfter === requestBefore && (await holderState(webTab.id)) === null, `incognito: ${JSON.stringify(priv)}`);
        record("ND", "PASS", `on chrome://version the command called sidePanel.open({windowId: ${ownWindow}}) synchronously (stub) and left a panel request with no site; the ?panel=1 page opened the box on All sites with focus in the text area and saved "${fromChrome.text}" (scope ${fromChrome.scope}); a Web Store address handed the panel its site: box scoped to ${scoped.host}, saved with title "${fromStore.title}"; sidePanel.open rejecting -> mode page ("${noPanel.reply.why}"), a dashboard tab ?note= with the box focused; executeScript rejecting -> mode page ("${refused.reply.why}"), box scoped to ${refusedHost}; on the TabVault page -> mode own, its dialog opened; an incognito tab -> mode none, no request, no box.`);
      } catch (e) {
        record("ND", "FAIL", e.message);
      } finally {
        await clearNotes().catch(() => {});
        for (const id of extra) await ev((tid) => chrome.tabs.remove(tid), id).catch(() => {});
        await appPage.bringToFront().catch(() => {});
        await resetUi().catch(() => {});
      }
    }

    // ---------------------------------------------------------------
    // NE. Backup: the Export dialog says how many notes the JSON of this session carries and the
    // downloaded file holds them; in a second browser with a clean profile, Import (the pasted
    // file) offers "Add 3 notes", adds them through the worker, and a second import adds none. An
    // export from before 1.8 (no notes key) imports as it always did; a file with notes and no
    // window offers the notes and no chooser.
    // ---------------------------------------------------------------
    if (want("NE")) {
      let clean = null;
      const CLEAN_DIR = path.join(ROOT, "userdata-clean");
      try {
        await resetUi();
        await clearNotes();
        const seeds = [
          { text: "Ask Faisal about the release branch", scope: "site", host: "github.com", title: "Pull requests" },
          { text: "Line one" + NL + "line two", scope: "site", host: "study.yazeed.si" },
          { text: "Renew the domain before the 20th", scope: "all" },
        ];
        for (const s of seeds) { const r = await addNote(s); assert(r.ok, `seed: ${JSON.stringify(r)}`); }
        await waitFor(async () => (await appPage.evaluate(() => window.TabVaultApp.getNotes().length)) === 3, { timeout: 5000 });
        await appPage.evaluate(() => window.TabVaultApp.refresh());
        await openMenuItem("#btn-export");
        await waitForTextContains(appPage, "#export-info", "3 notes", 8000);
        // Only the JSON file carries the notes: the Markdown format names none.
        await appPage.check("#export-format-markdown");
        await waitFor(async () => { const t = await appPage.$eval("#export-info", (n) => n.textContent); return t.includes(".md") && !t.includes("notes"); }, { timeout: 5000 });
        await appPage.check("#export-format-json");
        const info = await waitForTextContains(appPage, "#export-info", "3 notes", 8000);
        await waitFor(async () => appPage.$eval("#export-download", (n) => !n.disabled && n.textContent === "Download JSON"));
        const downloadPromise = appPage.waitForEvent("download");
        await appPage.click("#export-download");
        const download = await downloadPromise;
        const file = path.join(DOWNLOAD_DIR, "ne-" + download.suggestedFilename());
        await download.saveAs(file);
        const text = fs.readFileSync(file, "utf8");
        const json = JSON.parse(text);
        const original = await notesList();
        assert(json.schema === 1 && json.windows.length > 0, `export: schema ${json.schema}, ${json.windows.length} windows`);
        assert(canon(json.notes) === canon(original), `exported notes: ${JSON.stringify(json.notes)} stored: ${JSON.stringify(original)}`);
        await resetUi();

        fs.rmSync(CLEAN_DIR, { recursive: true, force: true });
        clean = await chromium.launchPersistentContext(CLEAN_DIR, {
          headless: HEADLESS,
          ...(HEADLESS ? { channel: "chromium" } : {}),
          args: [`--disable-extensions-except=${EXT_DIR}`, `--load-extension=${EXT_DIR}`, ...(HEADLESS ? ["--screen-info={0,0 1920x1200}"] : [])],
        });
        const cleanWorker = clean.serviceWorkers()[0] || (await clean.waitForEvent("serviceworker", { timeout: 10000 }));
        const cleanNotes = () => cleanWorker.evaluate(() => chrome.storage.local.get("notes").then((r) => r.notes || []));
        const cleanPage = await clean.newPage();
        attachPageListeners(cleanPage);
        await cleanPage.goto(`chrome-extension://${new URL(cleanWorker.url()).host}/app/index.html`);
        await cleanPage.waitForSelector("#btn-more");
        assert((await cleanNotes()).length === 0 && (await cleanPage.$eval("#notes", (n) => n.hidden)), "the clean profile already has notes");
        const paste = async (t) => {
          await cleanPage.click("#btn-more");
          await cleanPage.click("#btn-import");
          await cleanPage.waitForSelector("#import-paste");
          await cleanPage.fill("#import-paste", t);
        };
        const closeImport = async () => { await cleanPage.keyboard.press("Escape"); await waitFor(async () => cleanPage.$eval("#dialog-backdrop", (n) => n.hidden)); };

        await paste(text);
        await cleanPage.waitForSelector("#import-notes", { timeout: 8000 });
        const offer = await cleanPage.$eval("#import-notes", (n) => n.textContent);
        assert(offer === "Add 3 notes", `offer "${offer}"`);
        assert((await cleanNotes()).length === 0, "notes were added before the button");
        await cleanPage.click("#import-notes");
        const added = await waitForTextContains(cleanPage, "#import-notes-result", "Added", 8000);
        const imported = await cleanNotes();
        assert(added.startsWith("Added 3 notes") && canon(imported) === canon(original), `imported: ${added} ${JSON.stringify(imported)}`);
        await closeImport();
        await waitFor(async () => (await cleanPage.$eval("#notes-count", (n) => n.textContent)) === "3 notes · 2 sites", { timeout: 5000 });

        await paste(text);
        await cleanPage.waitForSelector("#import-notes", { timeout: 8000 });
        await cleanPage.click("#import-notes");
        const again = await waitForTextContains(cleanPage, "#import-notes-result", "already there", 8000);
        assert((await cleanNotes()).length === 3, "a second import added notes");
        await closeImport();

        const old = { ...json };
        delete old.notes;
        await paste(JSON.stringify(old));
        await cleanPage.waitForSelector("#import-summary", { timeout: 8000 });
        const oldOffer = await cleanPage.$("#import-notes");
        const oldRestore = await cleanPage.$('#dialog button:has-text("Restore selected windows")');
        assert(!oldOffer && oldRestore, "an export without notes did not import as before");
        await closeImport();

        await paste(JSON.stringify({ schema: 1, windows: [], notes: [{ id: "only1", text: "Only a note", scope: "all", host: "", createdAt: 5, updatedAt: 5 }] }));
        await cleanPage.waitForSelector("#import-notes", { timeout: 8000 });
        const onlySummary = await cleanPage.$eval("#import-summary", (n) => n.textContent);
        const onlyRestore = await cleanPage.$('#dialog button:has-text("Restore selected windows")');
        assert(onlySummary.includes("no windows") && !onlyRestore, `notes-only file: "${onlySummary}"`);
        await cleanPage.click("#import-notes");
        await waitFor(async () => (await cleanNotes()).length === 4, { timeout: 5000 });
        await closeImport();
        record("NE", "PASS", `Export said "${info.trim()}" and the JSON (${path.basename(file)}, schema ${json.schema}) holds the 3 notes as stored; the Markdown format names none. Clean profile: Import offered "${offer}", the click answered "${added.trim()}" and storage equals the original (ids, text with its line break, sites, title, dates); a second import: "${again.trim()}"; the same file without its notes key showed the window chooser and no notes offer; a notes-only file said "${onlySummary}" and added its note.`);
      } catch (e) {
        record("NE", "FAIL", e.message);
      } finally {
        if (clean) await clean.close().catch(() => {});
        fs.rmSync(CLEAN_DIR, { recursive: true, force: true });
        await clearNotes().catch(() => {});
        await appPage.bringToFront().catch(() => {});
        await resetUi().catch(() => {});
      }
    }

    // ---------------------------------------------------------------
    // NF. The box is out of the page's reach (the review of 1.8: in the first build a page's
    // capture listener on window saw every key typed into the box, and the page's getSelection
    // returned the text of a shown note). With the box in a frame of the extension: a page that
    // listens in the capture phase on window and document records nothing while a note is typed
    // and saved; its getSelection is empty while a shown note is selected in the box; it cannot
    // read the frame's document or address and its postMessage is ignored. A copy of the frame
    // that the page embeds itself (no word, a guessed word, the word of a box already closed, the
    // word of the box that is open) stays empty and every question it asks is refused; so does a
    // copy nested in another site's frame even with a fresh word, since it never asks. A message
    // from a script in the page's own frame (the first build's path) is not answered. A tab that
    // moved on before the frame drew is shown its new site's notes, never the old one's.
    // ---------------------------------------------------------------
    if (want("NF")) {
      let winId = null;
      let step = "setup";
      const extra = [];
      try {
        await resetUi();
        await clearNotes();
        const s1 = await addNote({ text: "Kept for localhost only", scope: "site", host: "localhost" });
        const s2 = await addNote({ text: "Shown everywhere, a private line", scope: "all" });
        assert(s1.ok && s2.ok, `seeding: ${JSON.stringify([s1, s2])}`);
        const tabs = await makeWindow([`${BASE}/one.html?nf=1`, `${BASE}/two.html?nf=outer`]);
        winId = tabs[0].windowId;
        const page = await notePage("one.html?nf=1");
        await page.bringToFront();
        const tab = await tabNow(tabs[0].id);
        // The page listens the way a hostile page would.
        await page.evaluate(() => {
          window.seenKeys = [];
          for (const type of ["keydown", "keypress", "keyup", "beforeinput", "input", "textInput", "compositionupdate", "paste", "selectionchange"]) {
            for (const target of [window, document]) target.addEventListener(type, (e) => window.seenKeys.push([type, String(e.key || e.data || "")]), true);
          }
          window.seenMessages = [];
          window.addEventListener("message", (e) => window.seenMessages.push(String(e.origin)));
        });
        step = "the box opens";
        const r = await quickNote(tab);
        assert(r.mode === "inject", `press: ${JSON.stringify(r)}`);
        const shown = await waitFor(async () => { const b = await boxState(page); return b && b.focusIsArea ? b : null; }, { timeout: 10000 });
        assert(shown.text.includes("Kept for localhost only") && shown.text.includes("a private line"), `the box does not show the notes: ${shown.text}`);
        const word = await ev((id) => chrome.scripting.executeScript({ target: { tabId: id }, func: () => new URL(globalThis.tabvaultNoteBox.frame.src).hash.slice(1) }).then((res) => res[0].result), tab.id);
        const dynamicUrl = await ev((id) => chrome.scripting.executeScript({ target: { tabId: id }, func: () => chrome.runtime.getURL("app/quick-note-frame.html") }).then((res) => res[0].result), tab.id);
        const staticUrl = `${ownPrefix}app/quick-note-frame.html`;
        assert(word.length === 32, `the frame's word: ${word.length} characters`);

        step = "typing and what the page sees";
        await page.keyboard.type("my private words");
        await page.keyboard.press("Tab");
        await page.keyboard.press("Space");
        const typed = await boxState(page);
        assert(typed.value === "my private words" && typed.scope === "all", `typed into the box: ${JSON.stringify({ value: typed.value, scope: typed.scope })}`);
        // A shown note selected inside the box: the page's selection stays empty.
        const selectedInside = await noteFrameOf(page).evaluate(() => { const s = getSelection(); s.selectAllChildren(document.querySelector(".qn-list")); return s.toString(); });
        assert(selectedInside.includes("a private line"), `nothing was selected inside the box: ${selectedInside}`);
        const outside = await page.evaluate(() => {
          const out = { selection: String(document.getSelection()) + String(window.getSelection()), frames: window.frames.length, doc: [], href: [], html: document.documentElement.outerHTML, text: document.documentElement.innerText, timings: performance.getEntries().map((e) => String(e.name)).join(" ") };
          for (let i = 0; i < window.frames.length; i++) {
            try { out.doc.push(String(window.frames[i].document.body.textContent)); } catch { out.doc.push("blocked"); }
            try { out.href.push(String(window.frames[i].location.href)); } catch { out.href.push("blocked"); }
            try { window.frames[i].postMessage({ type: "noteAdd", text: "forged by the page", scope: "all" }, "*"); } catch { /* nothing */ }
          }
          return out;
        });
        assert(outside.selection === "", `the page's getSelection returned "${outside.selection}"`);
        // A frame inside a closed shadow root is not in window.frames: the page has no handle on it,
        // so it can neither post to it nor send it to another address.
        assert(outside.frames === 0 && outside.doc.length === 0, `the page has a handle on the frame: ${JSON.stringify({ frames: outside.frames, doc: outside.doc, href: outside.href })}`);
        for (const secret of ["private", "Kept for localhost", "chrome-extension://", word]) assert(!outside.html.includes(secret) && !outside.text.includes(secret) && !outside.timings.includes(secret), `the page's own DOM or its resource timings hold "${secret}"`);
        await new Promise((res) => setTimeout(res, 300));
        step = "Enter on the switch saves";
        await page.keyboard.press("Enter"); // on the switch: saves
        const mine = await waitFor(async () => (await notesList()).find((n) => n.text === "my private words") || null, { timeout: 5000 });
        assert(mine.scope === "all", `saved note: ${JSON.stringify(mine)}`);
        step = "the box closes after saving";
        await waitFor(async () => (await holderState(tab.id)) === null && !noteFrameOf(page), { timeout: 5000 });
        const seen = await page.evaluate(() => ({ keys: window.seenKeys, messages: window.seenMessages }));
        const heard = seen.keys.filter((k) => k[0] !== "selectionchange");
        assert(heard.length === 0, `the page's capture listeners saw ${heard.length} events: ${JSON.stringify(heard.slice(0, 8))}`);
        assert(seen.messages.length === 0, `the page received messages from ${JSON.stringify(seen.messages)}`);
        assert(!(await notesList()).some((n) => n.text.includes("forged")), "the page's postMessage saved a note");

        // Copies the page embeds itself. Each stays empty; each question is refused.
        const embed = (p, src) => p.evaluate((u) => new Promise((res) => { const f = document.createElement("iframe"); f.src = u; f.addEventListener("load", () => res(true)); document.body.append(f); setTimeout(() => res(false), 4000); }), src);
        const copiesOf = (p) => p.frames().filter((f) => f.url().includes("app/quick-note-frame.html"));
        const probe = (f) => f.evaluate(async () => {
          const ask = (m) => chrome.runtime.sendMessage(m).then((x) => (x === undefined ? "no answer" : x), (e) => "failed: " + e.message);
          return {
            body: document.body.textContent.trim(), drawn: Boolean(document.getElementById("qn-box")),
            open: await ask({ type: "noteBoxOpen", nonce: location.hash.slice(1) }), add: await ask({ type: "noteAdd", text: "forged in a copy", scope: "all" }),
            openAll: await ask({ type: "noteOpenAll" }), del: await ask({ type: "noteDelete", ids: ["x"] }), page: await ask({ type: "notesImport", notes: [{ id: "f1", text: "forged import", scope: "all", host: "", createdAt: 1, updatedAt: 1 }] }),
          };
        });
        const refused = (x) => JSON.stringify(x) === JSON.stringify({ ok: false });
        const countBefore = (await notesList()).length;
        step = "copies made by the page";
        await embed(page, dynamicUrl);
        await embed(page, `${dynamicUrl}#${"f".repeat(32)}`);
        await embed(page, `${dynamicUrl}#${word}`);
        await embed(page, `${staticUrl}#${word}`);
        await new Promise((res) => setTimeout(res, 800));
        // A refused copy leaves for a blank page (so a refused real frame never leaves its holder
        // behind); the copy with no word never asks and stays, empty, to be questioned below.
        const copies = copiesOf(page);
        const staticBlocked = page.frames().some((f) => f.url().startsWith("chrome-error://"));
        assert(copies.length === 1, `copies still on the frame page: ${copies.length}`);
        const blanks = page.frames().filter((f) => f.url() === "about:blank");
        assert(blanks.length >= 2, `refused copies that left for a blank page: ${blanks.length}`);
        for (const f of blanks) assert((await f.evaluate(() => document.body.textContent.trim()).catch(() => "")) === "", "a refused copy shows text");
        const answers = [];
        for (const f of copies) answers.push(await probe(f));
        for (const a of answers) {
          assert(a.body === "" && !a.drawn, `a copy drew something: ${JSON.stringify(a)}`);
          assert(refused(a.open) && refused(a.add) && refused(a.openAll) && a.del === "no answer" && a.page === "no answer", `a copy was answered: ${JSON.stringify(a)}`);
        }
        assert((await notesList()).length === countBefore, "a copy saved or imported a note");
        assert(!context.pages().some((p) => p !== page && p.url().includes("index.html") && p !== appPage), "a copy opened the dashboard");

        // The box open, and a copy that somehow holds its word: the copy is another document.
        step = "a copy with the open box's word";
        await quickNote(await tabNow(tab.id));
        await waitFor(async () => { const b = await boxState(page); return b && b.focusIsArea ? b : null; }, { timeout: 10000 });
        const liveWord = await ev((id) => chrome.scripting.executeScript({ target: { tabId: id }, func: () => new URL(globalThis.tabvaultNoteBox.frame.src).hash.slice(1) }).then((res) => res[0].result), tab.id);
        assert(liveWord !== word, "the second box reused the first box's word");
        await embed(page, `${dynamicUrl}#${liveWord}`);
        await new Promise((res) => setTimeout(res, 800));
        const withLive = [];
        for (const f of copiesOf(page)) withLive.push(await f.evaluate(() => Boolean(document.getElementById("qn-box"))));
        assert(withLive.filter(Boolean).length === 1, `frames that drew the box: ${JSON.stringify(withLive)}`);
        assert((await boxState(page)) !== null && (await holdersIn(page)) === 1, "the real box did not survive a copy with its word");
        await page.bringToFront();
        await ev((id) => chrome.scripting.executeScript({ target: { tabId: id }, func: () => globalThis.tabvaultNoteBox.frame.focus() }), tab.id);
        await page.keyboard.type("the real box still works");
        await page.keyboard.press("Enter");
        await waitFor(async () => (await notesList()).some((n) => n.text === "the real box still works"), { timeout: 5000 });
        await waitFor(async () => (await holderState(tab.id)) === null, { timeout: 5000 });

        // A fresh word (handed over by the harness: no page could have it) inside a copy nested in
        // another site's frame: the copy does not even ask, and the grant stays unclaimed.
        step = "a nested copy";
        const outerTab = tabs[1];
        const outerPage = await notePage("two.html?nf=outer");
        const freshWord = await ev((id) => self.issueNoteGrant(id), outerTab.id);
        await embed(outerPage, `${LOCAL_127}/three.html?nf=inner`);
        const inner = await waitFor(async () => outerPage.frames().find((f) => f.url().includes("nf=inner")) || null, { timeout: 8000 });
        await inner.evaluate((u) => new Promise((res) => { const f = document.createElement("iframe"); f.src = u; f.addEventListener("load", () => res(true)); document.body.append(f); setTimeout(() => res(false), 4000); }), `${dynamicUrl}#${freshWord}`);
        await new Promise((res) => setTimeout(res, 1000));
        const nested = copiesOf(outerPage);
        assert(nested.length === 1, `nested copies: ${nested.length}`);
        const nestedBody = await nested[0].evaluate(() => document.body.textContent.trim());
        const grantAfter = await ev((id) => chrome.storage.session.get("noteGrants").then((g) => g.noteGrants[id]), outerTab.id);
        assert(nestedBody === "" && grantAfter && grantAfter.documentId === null, `nested copy: body "${nestedBody}", grant ${JSON.stringify(grantAfter)}`);
        // The frame page as a tab of its own draws nothing either.
        const solo = await ev((u) => chrome.tabs.create({ url: u, active: false }), `${staticUrl}#${freshWord}`);
        extra.push(solo.id);
        const soloPage = await waitFor(async () => context.pages().find((p) => p.url().startsWith(staticUrl)) || null, { timeout: 8000 });
        await new Promise((res) => setTimeout(res, 500));
        assert((await soloPage.evaluate(() => document.body.textContent.trim())) === "", "the frame page drew something as a tab of its own");

        // A script in the page's own frame (the first build's path) is not answered.
        const oldPath = await ev((id) => chrome.scripting.executeScript({ target: { tabId: id }, func: () => chrome.runtime.sendMessage({ type: "noteAdd", text: "the old path", scope: "all" }).then((x) => (x === undefined ? "no answer" : JSON.stringify(x)), (e) => "failed: " + e.message) }).then((res) => res[0].result), tab.id);
        assert(oldPath === "no answer" || oldPath.startsWith("failed"), `a content script's noteAdd was answered: ${oldPath}`);
        assert(!(await notesList()).some((n) => n.text === "the old path" || n.text.includes("forged")), "a forged note was stored");

        // The tab moved on before the frame drew: the holder is placed with a word issued while the
        // tab was on localhost, after the tab went to 127.0.0.1. The box shows the new site.
        step = "the tab moved on";
        const movedWord = await ev((id) => self.issueNoteGrant(id), outerTab.id);
        await ev(({ id, url }) => chrome.tabs.update(id, { url, active: true }), { id: outerTab.id, url: `${LOCAL_127}/one.html?nf=moved` });
        const movedPage = await notePage("one.html?nf=moved");
        await waitFor(async () => (await tabNow(outerTab.id)).status === "complete", { timeout: 8000 });
        await ev(async ({ id, nonce }) => {
          const target = { tabId: id, frameIds: [0] };
          await chrome.scripting.executeScript({ target, func: (i) => { globalThis.tabvaultNoteInit = i; }, args: [{ nonce }] });
          await chrome.scripting.executeScript({ target, files: ["app/quick-note.js"] });
        }, { id: outerTab.id, nonce: movedWord });
        const movedBox = await waitFor(() => boxState(movedPage), { timeout: 10000 });
        assert(movedBox.text.includes("127.0.0.1") && !movedBox.text.includes("Kept for localhost only") && !movedBox.text.includes("for this site"), `the moved tab's box: ${movedBox.text}`);
        // And the command itself, when the tab is on another site by the time the worker looks again: nothing is placed.
        const raced = await ev(async (t) => {
          const real = chrome.tabs.get;
          chrome.tabs.get = (id) => real.call(chrome.tabs, id).then((x) => ({ ...x, url: "chrome://newtab/" }));
          try { return { reply: await self.runQuickNote(t), stubbed: chrome.tabs.get !== real }; } finally { chrome.tabs.get = real; }
        }, await tabNow(tab.id));
        assert(raced.stubbed && raced.reply.mode === "none" && (await holderState(tab.id)) === null, `the tab moved on under the command: ${JSON.stringify(raced)}`);
        record("NF", "PASS", `capture listeners on window and document (keydown, keypress, keyup, beforeinput, input, paste, composition) recorded ${heard.length} events while "my private words" was typed, switched to All sites and saved; no message reached the page; the page's getSelection was "" while "${selectedInside.slice(0, 30)}..." was selected in the box; window.frames is empty (the page has no handle on the frame to read, post to or navigate), and neither the notes, the word nor a chrome-extension address is in the page's DOM or its resource timings. Page-made copies (the fixed address ${staticBlocked ? "was blocked by Chrome" : "loaded"}): those with a word were refused and left for a blank page (${blanks.length}), the one without never asked; all empty; its noteBoxOpen, noteAdd and noteOpenAll were answered {"ok":false}, a page's noteDelete and notesImport not answered, ${countBefore} notes before and after. A copy with the open box's own word: refused (another document) while the real box went on and saved. A fresh word in a copy nested inside a 127.0.0.1 frame: empty, grant unclaimed; the frame page as its own tab: empty. A content script's noteAdd: ${oldPath}. A holder placed after the tab moved to 127.0.0.1 showed that site (no localhost note); the command with the tab moved under it: mode ${raced.reply.mode}.`);
      } catch (e) {
        record("NF", "FAIL", `${step}: ${e.message}`);
      } finally {
        await clearNotes().catch(() => {});
        for (const id of extra) await ev((tid) => chrome.tabs.remove(tid), id).catch(() => {});
        if (winId !== null) await ev((id) => chrome.windows.remove(id), winId).catch(() => {});
        await appPage.bringToFront().catch(() => {});
        await resetUi().catch(() => {});
      }
    }

    // ---------------------------------------------------------------
    // NG. The holder never lingers and cannot be stopped by the page (the second review of 1.8:
    // a refused frame left an invisible 380 by 480 holder that swallowed the page's clicks until
    // a reload, and a page could define the holder's custom element name so that no box appeared
    // while the worker still said "inject"). A frame whose open is refused (its tab's grant was
    // replaced before it asked) leaves no holder and the page's top right takes clicks again; a
    // drawn box takes them, as it should; a reloaded frame and an Esc whose close is refused
    // remove the holder; a page that defines custom elements and breaks its own createElement and
    // attachShadow still gets the box (the holder is a plain div made in the isolated world); a
    // holder that was not placed makes the command open the dashboard instead of saying
    // "inject"; and in a second browser an extension reload while a box is open clears the holder.
    // ---------------------------------------------------------------
    if (want("NG")) {
      let winId = null;
      let clean = null;
      let step = "setup";
      const extra = [];
      const CLEAN_DIR = path.join(ROOT, "userdata-reload");
      try {
        await resetUi();
        await clearNotes();
        const tabs = await makeWindow([`${BASE}/one.html?ng=1`]);
        winId = tabs[0].windowId;
        const tab = await tabNow(tabs[0].id);
        const page = await notePage("one.html?ng=1");
        await page.bringToFront();
        const watchClicks = (p) => p.evaluate(() => { window.pageClicks = 0; document.addEventListener("click", () => { window.pageClicks++; }, true); });
        // Where the holder sits: 16 px from the top right, 380 wide. A click in its middle.
        const clickTopRight = async (p) => { const w = await p.evaluate(() => window.innerWidth); await p.mouse.click(w - 200, 200); return p.evaluate(() => window.pageClicks); };
        const placeHolder = (id, nonce) => ev(async ({ tabId, word }) => {
          const target = { tabId, frameIds: [0] };
          await chrome.scripting.executeScript({ target, func: (i) => { globalThis.tabvaultNoteInit = i; }, args: [{ nonce: word }] });
          return chrome.scripting.executeScript({ target, files: ["app/quick-note.js"] }).then((res) => res[0].result);
        }, { tabId: id, word: nonce });
        await watchClicks(page);
        assert((await clickTopRight(page)) === 1 && (await holdersIn(page)) === 0, "the page's own click did not count");

        step = "a refused open";
        const oldWord = await ev((id) => self.issueNoteGrant(id), tab.id);
        await ev((id) => self.issueNoteGrant(id), tab.id); // the tab's grant is replaced before the frame asks
        const placed = await placeHolder(tab.id, oldWord);
        const early = await holderState(tab.id);
        assert(placed === true && (early === null || early.pointer === "none"), `a holder that has not drawn takes clicks: ${JSON.stringify(early)}`);
        await waitFor(async () => (await holdersIn(page)) === 0 && (await holderState(tab.id)) === null, { timeout: 6000 });
        const afterRefused = await clickTopRight(page);
        assert(afterRefused === 2, `clicks reaching the page after a refused open: ${afterRefused - 1} of 1`);
        assert((await boxState(page)) === null, "a refused frame drew the box");

        step = "a drawn box, then its frame reloaded";
        assert((await quickNote(await tabNow(tab.id))).mode === "inject", "the command did not place the box");
        await waitFor(async () => { const b = await boxState(page); const h = await holderState(tab.id); return b && b.focusIsArea && h && h.pointer === "auto" && h.opacity === "1" ? b : null; }, { timeout: 10000 });
        await page.evaluate(() => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(res, 250))))); // see the note in the second browser below
        const onBox = await clickTopRight(page);
        assert(onBox === 2, `a click on the drawn box reached the page (${onBox - 2})`);
        await noteFrameOf(page).evaluate(() => { location.reload(); }).catch(() => {});
        await waitFor(async () => (await holdersIn(page)) === 0, { timeout: 6000 });
        const afterReload = await clickTopRight(page);
        assert(afterReload === 3 && (await boxState(page)) === null, `after the frame was reloaded: clicks ${afterReload}`);

        step = "Esc when the close is refused";
        await quickNote(await tabNow(tab.id));
        await waitFor(async () => { const b = await boxState(page); return b && b.focusIsArea ? b : null; }, { timeout: 10000 });
        await ev(() => chrome.storage.session.set({ noteGrants: {} })); // whatever happened to the grant
        await page.keyboard.press("Escape");
        await waitFor(async () => (await holdersIn(page)) === 0, { timeout: 6000 });
        const afterEsc = await clickTopRight(page);
        assert(afterEsc === 4, `after Esc with the close refused: clicks ${afterEsc}`);

        step = "a holder that was not placed";
        const tabsBefore = (await ev(() => chrome.tabs.query({}))).map((t) => t.id);
        const notPlaced = await ev(async (t) => {
          const real = chrome.scripting.executeScript;
          chrome.scripting.executeScript = (o) => (o.files ? Promise.resolve([{ result: false }]) : real.call(chrome.scripting, o));
          try {
            const reply = await self.runQuickNote(t);
            const { noteGrants = {} } = await chrome.storage.session.get("noteGrants");
            return { reply, stubbed: chrome.scripting.executeScript !== real, grant: noteGrants[t.id] || null };
          } finally { chrome.scripting.executeScript = real; }
        }, await tabNow(tab.id));
        assert(notPlaced.stubbed && notPlaced.reply.mode === "page" && notPlaced.reply.why.includes("not placed") && notPlaced.grant === null, `not placed: ${JSON.stringify(notPlaced)}`);
        const fallback = await waitFor(async () => context.pages().find((p) => p.url().includes(`index.html?note=`)) || null, { timeout: 10000 });
        await fallback.waitForSelector("#dialog #note-text", { timeout: 10000 });
        for (const t of await ev(() => chrome.tabs.query({}))) if (!tabsBefore.includes(t.id)) extra.push(t.id);
        for (const id of extra.splice(0)) await ev((tid) => chrome.tabs.remove(tid), id).catch(() => {});

        step = "a page that tries to stop the box";
        await page.bringToFront();
        await page.evaluate(() => {
          customElements.define("x-evil-holder", class extends HTMLElement { constructor() { super(); this.attachShadow({ mode: "open" }); } });
          Element.prototype.attachShadow = () => { throw new Error("the page broke attachShadow"); };
          Document.prototype.createElement = () => { throw new Error("the page broke createElement"); };
        });
        const hostile = await quickNote(await tabNow(tab.id));
        assert(hostile.mode === "inject", `on a page that breaks its own DOM calls: ${JSON.stringify(hostile)}`);
        const drawn = await waitFor(async () => { const b = await boxState(page); return b && b.focusIsArea ? b : null; }, { timeout: 10000 });
        const holder = await holderState(tab.id);
        assert(holder.tag === "div" && holder.attrs.join() === "style" && holder.shadow === "closed", `the holder: ${JSON.stringify(holder)}`);
        await page.keyboard.press("Escape");
        await waitFor(async () => (await holderState(tab.id)) === null, { timeout: 6000 });

        step = "the extension reloaded while a box is open";
        fs.rmSync(CLEAN_DIR, { recursive: true, force: true });
        clean = await chromium.launchPersistentContext(CLEAN_DIR, {
          headless: HEADLESS,
          ...(HEADLESS ? { channel: "chromium" } : {}),
          args: [`--disable-extensions-except=${EXT_DIR}`, `--load-extension=${EXT_DIR}`, ...(HEADLESS ? ["--screen-info={0,0 1920x1200}"] : [])],
        });
        const cleanWorker = clean.serviceWorkers()[0] || (await clean.waitForEvent("serviceworker", { timeout: 10000 }));
        const cleanPage = await clean.newPage();
        await cleanPage.goto(`${BASE}/two.html?ng=reload`);
        await watchClicks(cleanPage);
        const cleanTab = await cleanWorker.evaluate((u) => chrome.tabs.query({}).then((ts) => ts.find((t) => t.url === u)), cleanPage.url());
        const cleanReply = await cleanWorker.evaluate((t) => self.runQuickNote(t), cleanTab);
        assert(cleanReply.mode === "inject", `second browser: ${JSON.stringify(cleanReply)}`);
        await waitFor(async () => (await boxState(cleanPage)) !== null && (await holdersIn(cleanPage)) === 1, { timeout: 10000 });
        // Drawn and told so: only then does the holder take clicks.
        await waitFor(() => cleanWorker.evaluate((id) => chrome.scripting.executeScript({ target: { tabId: id }, func: () => Boolean(globalThis.tabvaultNoteBox && globalThis.tabvaultNoteBox.isShown()) }).then((res) => res[0].result), cleanTab.id), { timeout: 10000 });
        // The frame is another process: the browser learns where it can be clicked a painted frame
        // or two after it becomes visible (a click in that instant went to the holder's own
        // element, seen here). Wait for the paints, as a person's hand does.
        await cleanPage.evaluate(() => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(res, 250)))));
        const under = await cleanPage.evaluate(() => { const e = document.elementFromPoint(window.innerWidth - 200, 200); return { w: window.innerWidth, h: window.innerHeight, tag: e && e.tagName, attrs: e && e.getAttributeNames().join() }; });
        const coveredClicks = await clickTopRight(cleanPage);
        await cleanWorker.evaluate(() => { chrome.runtime.reload(); }).catch(() => {});
        await waitFor(async () => (await holdersIn(cleanPage)) === 0, { timeout: 10000 });
        const freeClicks = await clickTopRight(cleanPage);
        assert(coveredClicks === 0 && freeClicks === 1, `extension reload: clicks reaching the page ${coveredClicks} while the box was open, ${freeClicks} after; under the point ${JSON.stringify(under)}`);
        record("NG", "PASS", `a frame refused at open (its tab's grant replaced before it asked): the holder let clicks through while it waited and was gone, the page's top right took 1 of 1 click; a drawn box took the click itself (pointer-events auto, opacity 1), its frame reloaded: holder gone, click through; Esc with the close refused: holder gone, click through; the holder's file answering false: mode ${notPlaced.reply.mode} ("${notPlaced.reply.why}"), grant dropped, the dashboard opened with the box; a page that defined a custom element and broke its own createElement and attachShadow: mode ${hostile.mode}, the box drew ("${drawn.text.slice(0, 10)}...") in a plain ${holder.tag} with only a style attribute; second browser, chrome.runtime.reload() with a box open: clicks reaching the page ${coveredClicks} before, ${freeClicks} after, no holder left.`);
      } catch (e) {
        record("NG", "FAIL", `${step}: ${e.message}`);
      } finally {
        if (clean) await clean.close().catch(() => {});
        fs.rmSync(CLEAN_DIR, { recursive: true, force: true });
        await clearNotes().catch(() => {});
        for (const id of extra) await ev((tid) => chrome.tabs.remove(tid), id).catch(() => {});
        if (winId !== null) await ev((id) => chrome.windows.remove(id), winId).catch(() => {});
        await appPage.bringToFront().catch(() => {});
        await resetUi().catch(() => {});
      }
    }

    // ---------------------------------------------------------------
    // NH. The Quick note key is read from Chrome, never from memory (1.8.1). 1.8.0 suggested
    // Alt+Shift+N, which Chrome keeps for split view, so the command had no key at all. The new
    // default (Alt+N; a Mac keeps Alt+Shift+N, free there) must be bound in this Chromium at install; the ? panel, the menu and the palette show
    // what chrome.commands.getAll() answers; with no key (getAll stubbed in the page) they say so
    // and name chrome://extensions/shortcuts, and the Notes section's one line opens that page.
    // ---------------------------------------------------------------
    if (want("NH")) {
      let step = "start";
      let shortcutsTab = null;
      try {
        await clearNotes();
        await appPage.bringToFront();
        step = "the keys Chrome gave at install";
        const live = await ev(() => chrome.commands.getAll());
        const keyOf = (name) => { const c = live.find((x) => x.name === name); return c ? c.shortcut || "" : null; };
        assert(keyOf("quick-note") === "Alt+N", `quick-note is bound to "${keyOf("quick-note")}", not Alt+N: ${JSON.stringify(live)}`);
        await appPage.evaluate(() => window.TabVaultApp.refreshCommandKeys());

        step = "the ? panel shows the live keys";
        const panelRow = (name) => appPage.$eval(`#dialog table.shortcuts tr[data-command="${name}"]`, (r) => ({ keys: [...r.querySelectorAll("kbd")].map((k) => k.textContent).join(" "), label: r.lastElementChild.textContent }));
        await openMenuItem("#btn-help");
        await waitForTextContains(appPage, "#dialog h2", "Keyboard shortcuts");
        const noteRow = await panelRow("quick-note");
        const openRow = await panelRow("open-tabvault");
        assert(noteRow.keys === "Alt+N" && !noteRow.label.includes("No key is set"), `quick-note row: ${JSON.stringify(noteRow)}`);
        const openKey = keyOf("open-tabvault");
        if (openKey) assert(openRow.keys === openKey, `open-tabvault row shows ${openRow.keys}, Chrome says ${openKey}`);
        else assert(openRow.keys === "no key" && openRow.label.endsWith("No key is set: choose one at chrome://extensions/shortcuts"), `open-tabvault has no key, the row says ${JSON.stringify(openRow)}`);
        await appPage.keyboard.press("Escape");
        await waitFor(async () => appPage.$eval("#dialog-backdrop", (n) => n.hidden));

        step = "the menu and the palette show the live keys";
        const menuKey = (name) => appPage.$eval(`#more-menu kbd[data-command="${name}"]`, (k) => ({ text: k.textContent, hidden: k.hidden }));
        const m1 = await menuKey("quick-note");
        const f1 = await menuKey("focus-window");
        assert(m1.text === "Alt+N" && !m1.hidden, `menu, New note: ${JSON.stringify(m1)}`);
        assert(f1.text === keyOf("focus-window") && f1.hidden === !keyOf("focus-window"), `menu, Focus: ${JSON.stringify(f1)}, Chrome says "${keyOf("focus-window")}"`);
        const paletteKeys = async () => {
          await appPage.evaluate(() => window.TabVaultApp.openPalette());
          await appPage.fill("#palette-input", "New note");
          const got = await waitFor(() => appPage.evaluate(() => { const r = [...document.querySelectorAll(".prow")].find((x) => x.textContent.includes("New note (for a site")); return r ? [...r.querySelectorAll(".pkeys kbd")].map((k) => k.textContent).join(" ") || "(none)" : null; }));
          await appPage.keyboard.press("Escape");
          return got;
        };
        const p1 = await paletteKeys();
        assert(p1 === "Alt+N", `palette, New note: ${p1}`);

        step = "with no key: the toast, the panel, the menu";
        await appPage.evaluate(async () => {
          window.__e2eGetAll = chrome.commands.getAll;
          const real = await chrome.commands.getAll();
          chrome.commands.getAll = async () => real.map((c) => (c.name === "quick-note" ? { ...c, shortcut: "" } : c));
          await window.TabVaultApp.refreshCommandKeys();
        });
        await appPage.evaluate(() => window.TabVaultApp.showNotes());
        const toastText = await waitFor(() => appPage.$eval("#toast", (n) => (n.textContent.includes("No notes yet") ? n.textContent : null)));
        assert(toastText === "No notes yet: use New note in the ⋯ menu. The Quick note shortcut has no key: set one at chrome://extensions/shortcuts", `toast: ${toastText}`);
        await openMenuItem("#btn-help");
        await waitForTextContains(appPage, "#dialog h2", "Keyboard shortcuts");
        const noteRow2 = await panelRow("quick-note");
        assert(noteRow2.keys === "no key" && noteRow2.label === "Quick note for the site you are on (browser shortcut, works on any page). No key is set: choose one at chrome://extensions/shortcuts", `quick-note row with no key: ${JSON.stringify(noteRow2)}`);
        await appPage.keyboard.press("Escape");
        await waitFor(async () => appPage.$eval("#dialog-backdrop", (n) => n.hidden));
        const m2 = await menuKey("quick-note");
        assert(m2.hidden && m2.text === "", `menu with no key: ${JSON.stringify(m2)}`);
        const p2 = await paletteKeys();
        assert(p2 === "(none)", `palette with no key: ${p2}`);

        step = "the Notes section's line opens Chrome's shortcuts page";
        const added = await addNote({ text: "a note for the key line", scope: "all" });
        assert(added && added.ok, `noteAdd: ${JSON.stringify(added)}`);
        await waitFor(() => appPage.$eval("#notes", (n) => !n.hidden));
        await appPage.evaluate(() => window.TabVaultApp.showNotes());
        const hint = await waitFor(() => appPage.$eval("#notes-key-hint", (n) => n.textContent).catch(() => null));
        assert(hint === "The Quick note shortcut has no key. Set one in Chrome's shortcuts page", `hint: ${hint}`);
        await appPage.click("#notes-key-set");
        shortcutsTab = await waitFor(async () => (await ev(() => chrome.tabs.query({}))).find((t) => String(t.url || t.pendingUrl).startsWith("chrome://extensions/shortcuts")) || null);
        await ev((id) => chrome.tabs.remove(id), shortcutsTab.id);
        shortcutsTab = null;
        await appPage.bringToFront();

        step = "the key is back: the line goes";
        await appPage.evaluate(async () => { chrome.commands.getAll = window.__e2eGetAll; await window.TabVaultApp.refreshCommandKeys(); });
        await waitFor(async () => !(await appPage.$("#notes-key-hint")));
        const m3 = await menuKey("quick-note");
        assert(m3.text === "Alt+N" && !m3.hidden, `menu after the key came back: ${JSON.stringify(m3)}`);
        record("NH", "PASS", `Chromium gave quick-note Alt+N at install (focus-window "${keyOf("focus-window")}", open-tabvault "${openKey || "no key"}"); the ? panel, the menu and the palette showed the live keys (open-tabvault row: "${openRow.keys}"); with quick-note unbound (getAll stubbed in the page) the toast, the panel row and the Notes line named chrome://extensions/shortcuts, the menu and the palette showed no key, and the line's button opened that page; with the key back the line was gone.`);
      } catch (e) {
        record("NH", "FAIL", `${step}: ${e.message}`);
      } finally {
        await appPage.evaluate(async () => { if (window.__e2eGetAll) { chrome.commands.getAll = window.__e2eGetAll; await window.TabVaultApp.refreshCommandKeys(); } }).catch(() => {});
        if (shortcutsTab) await ev((id) => chrome.tabs.remove(id), shortcutsTab.id).catch(() => {});
        await clearNotes().catch(() => {});
        await appPage.bringToFront().catch(() => {});
        await resetUi().catch(() => {});
      }
    }

    // ---------------------------------------------------------------
    // NI. The toolbar click and the notes (1.8.1). Playwright cannot click the toolbar button, so
    // the click is self.onActionClick(tab), the function chrome.action.onClicked calls with the tab
    // Chrome hands it. chrome.sidePanel.open is a stub that records its calls (a real call outside
    // a gesture is refused); the calls are read before any await, so a call made inside the
    // click's gesture shows as synchronous. The harness copy holds <all_urls>, so the injection
    // here does not prove the click's activeTab grant: that is a real-install check. Panel mode's
    // own open-on-click is read with chrome.sidePanel.getPanelBehavior: Chrome opens the panel
    // itself (and sends no click) only while the tab in front has no notes badge.
    // ---------------------------------------------------------------
    if (want("NI")) {
      let winId = null;
      const extra = [];
      let step = "setup";
      const click = (tab, panelFails = false, cold = false) => ev(async ({ t, bad, coldNow }) => {
        const real = chrome.sidePanel.open;
        const calls = [];
        chrome.sidePanel.open = (opts) => { calls.push(opts); return bad ? Promise.reject(new Error("no gesture any more")) : Promise.resolve(); };
        try {
          if (coldNow) self.coldClickCtx(); // in the same task as the click: nothing can warm it in between
          const p = self.onActionClick(t);
          const syncCalls = calls.slice(); // before any await: a call here was made inside the gesture
          const reply = await p;
          const noteRequest = self.lastNoteRequest || null; // a page may already have consumed the stored one
          return { reply, syncCalls, calls: calls.slice(), stubbed: chrome.sidePanel.open !== real, request: noteRequest || null };
        } finally { chrome.sidePanel.open = real; }
      }, { t: tab, bad: Boolean(panelFails), coldNow: Boolean(cold) });
      const behavior = () => ev(() => chrome.sidePanel.getPanelBehavior().then((b) => b.openPanelOnActionClick));
      const setSettings = async (s) => { await appPage.evaluate((x) => window.TabVaultApp.saveSettings(x), s); await ev(() => self.loadClickCtx().then(() => true)); };
      const appTabId = await appPage.evaluate(() => chrome.tabs.getCurrent().then((x) => x.id));
      const appInFront = () => ev(async (id) => { const t = await chrome.tabs.get(id); return t.active && (await chrome.windows.get(t.windowId)).focused; }, appTabId);
      const pageTabsCount = () => ev(() => chrome.tabs.query({ url: chrome.runtime.getURL("app/index.html") + "*" }).then((ts) => ts.length));
      const putInFront = async (tabId) => {
        await ev(async ({ w, id }) => { await chrome.windows.update(w, { focused: true }); await chrome.tabs.update(id, { active: true }); }, { w: winId, id: tabId });
      };
      const noBoxIn = async (page) => { await new Promise((r) => setTimeout(r, 600)); return (await boxState(page)) === null; };
      const shownSites = (page) => page.evaluate(() => ({ open: !document.getElementById("notes-list").hidden, sites: [...document.querySelectorAll("#notes-list .ngroup")].map((g) => g.dataset.site), chip: (document.getElementById("notes-site-chip") || {}).textContent || "" }));
      const facts = {};
      try {
        await resetUi();
        await clearNotes();
        await setSettings({ actionOpens: "page", notesBadge: true });
        const tabs = await makeWindow([`${BASE}/one.html?ni=site`, `${LOCAL_127}/two.html?ni=other`]);
        winId = tabs[0].windowId;
        const siteTab = tabs[0];
        const otherTab = tabs[1];
        await addNote({ text: "Ask about the invoice", scope: "site", host: "localhost" });
        await new Promise((r) => setTimeout(r, 20));
        await addNote({ text: "The login is the work one", scope: "site", host: "localhost" });
        await addNote({ text: "Everywhere note", scope: "all" });
        step = "the tooltip";
        const icon = await waitFor(async () => { const i = await iconOf(siteTab.id); return i.text === "2" ? i : null; }, { timeout: 8000 });
        assert(icon.title === "2 notes for this site (localhost): click to open them", `tooltip: ${JSON.stringify(icon.title)}`);
        const otherIcon = await iconOf(otherTab.id);
        assert(otherIcon.title === "Open TabVault" && otherIcon.title === otherIcon.globalTitle, `tooltip without notes: ${JSON.stringify(otherIcon.title)}`);
        facts.tooltip = icon.title;

        step = "a click on a site with notes opens the box";
        const sitePage = await notePage("one.html?ni=site");
        const otherPage = await notePage("two.html?ni=other");
        await putInFront(siteTab.id);
        await sitePage.bringToFront();
        await ev(() => self.loadClickCtx().then(() => true));
        const c1 = await click(await tabNow(siteTab.id));
        assert(c1.stubbed && c1.reply.did === "box" && c1.reply.host === "localhost" && !c1.reply.late && c1.calls.length === 0, `noted click: ${JSON.stringify(c1)}`);
        const box = await waitFor(async () => { const b = await boxState(sitePage); return b && b.focusIsArea ? b : null; }, { timeout: 10000 });
        assert(box.text.includes("2 notes for this site") && box.text.includes("The login is the work one") && box.text.includes("Ask about the invoice") && box.text.includes("Open TabVault") && box.text.includes("Open all notes") && box.scope === "site", `box from the click: ${box.text}`);
        // A picture of the real box for the docs (e2e/.tmp/note-click-box.png): the top right of the
        // page, once two frames are painted. Only a picture: a failure here never fails the scenario.
        await sitePage.evaluate(() => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(res, 250)))));
        await sitePage.evaluate(() => window.innerWidth).then((w) => sitePage.screenshot({ path: path.join(ROOT, "note-click-box.png"), clip: { x: w - 440, y: 0, width: 440, height: 540 } })).catch((e) => console.log("NI: no picture of the box:", e.message));
        step = "the box's Open TabVault button";
        await noteFrameOf(sitePage).focus("#qn-open-tabvault");
        const tabsBeforeOpen = await pageTabsCount();
        await sitePage.keyboard.press("Enter");
        await waitFor(async () => (await appInFront()) && (await boxState(sitePage)) === null && (await holderState(siteTab.id)) === null, { timeout: 8000 });
        assert((await pageTabsCount()) === tabsBeforeOpen, "Open TabVault opened a second TabVault tab");

        step = "a click on a site without notes opens the page";
        await putInFront(otherTab.id);
        await otherPage.bringToFront();
        const c2 = await click(await tabNow(otherTab.id));
        assert(c2.reply.did === "page" && c2.calls.length === 0, `un-noted click: ${JSON.stringify(c2)}`);
        await waitFor(appInFront, { timeout: 5000 });
        assert(await noBoxIn(otherPage), "a box opened on the site without notes");
        const versionTab = await ev((w) => chrome.tabs.create({ windowId: w, url: "chrome://version/", active: false }), winId);
        extra.push(versionTab.id);
        const versionNow = await waitFor(async () => { const t = await tabNow(versionTab.id); return t.status === "complete" && String(t.url).startsWith("chrome://") ? t : null; }, { timeout: 10000 });
        const c2b = await click(versionNow);
        assert(c2b.reply.did === "page", `chrome:// page click: ${JSON.stringify(c2b.reply)}`);

        step = "a click that wakes the worker (cold memory)";
        await putInFront(siteTab.id);
        await sitePage.bringToFront();
        const c3 = await click(await tabNow(siteTab.id), false, true);
        assert(c3.reply.did === "box" && c3.reply.late === true && c3.calls.length === 0, `cold noted click: ${JSON.stringify(c3)}`);
        await waitFor(() => boxState(sitePage), { timeout: 10000 });
        await sitePage.keyboard.press("Escape");
        await waitFor(async () => (await boxState(sitePage)) === null, { timeout: 5000 });

        step = "panel mode: Chrome's own open-on-click follows the tab in front";
        await setSettings({ actionOpens: "panel" });
        await putInFront(siteTab.id);
        const offOnNoted = await waitFor(async () => ((await behavior()) === false ? "off" : null), { timeout: 8000 });
        const c4 = await click(await tabNow(siteTab.id));
        assert(c4.reply.did === "box" && c4.calls.length === 0, `panel mode, noted click: ${JSON.stringify(c4)}`);
        await waitFor(() => boxState(sitePage), { timeout: 10000 });
        await sitePage.keyboard.press("Escape");
        await waitFor(async () => (await boxState(sitePage)) === null, { timeout: 5000 });
        await putInFront(otherTab.id);
        const onOnPlain = await waitFor(async () => ((await behavior()) === true ? "on" : null), { timeout: 8000 });
        // Chrome opens the panel itself there; should the click still reach the worker (the tab
        // navigated in that instant), the worker opens the panel inside the gesture.
        const c5 = await click(await tabNow(otherTab.id));
        assert(c5.reply.did === "panel" && c5.syncCalls.length === 1 && c5.syncCalls[0].windowId === winId && !c5.reply.late, `panel mode, un-noted click: ${JSON.stringify(c5)}`);
        await putInFront(siteTab.id);
        await waitFor(async () => (await behavior()) === false, { timeout: 8000 });
        // The race: the click comes while the tab in front has just gone to a site without notes.
        const c6 = await click({ ...(await tabNow(siteTab.id)), url: `${LOCAL_127}/two.html?ni=raced` });
        assert(c6.reply.did === "panel" && c6.syncCalls.length === 1, `click as the tab navigates away: ${JSON.stringify(c6)}`);
        step = "panel mode, cold memory, a site without notes";
        const c7 = await click(await tabNow(otherTab.id), true, true);
        assert(c7.reply.did === "page" && c7.reply.late && c7.syncCalls.length === 0 && c7.calls.length === 1, `cold panel click, panel refused: ${JSON.stringify(c7)}`);
        const c7b = await click(await tabNow(otherTab.id), false, true);
        assert(c7b.reply.did === "panel" && c7b.reply.late && c7b.syncCalls.length === 0, `cold panel click, panel allowed: ${JSON.stringify(c7b)}`);

        step = "a page that cannot take the box (panel mode)";
        await addNote({ text: "Reply to the review", scope: "site", host: "chromewebstore.google.com" });
        await ev(() => self.loadClickCtx().then(() => true));
        const storeTab = { ...(await tabNow(otherTab.id)), url: "https://chromewebstore.google.com/detail/x", title: "Store page", status: "complete" };
        const c8 = await click(storeTab);
        assert(c8.reply.did === "notes-panel" && c8.syncCalls.length === 1 && c8.syncCalls[0].windowId === winId, `web store click, panel mode: ${JSON.stringify(c8)}`);
        assert(c8.request && c8.request.kind === "show" && c8.request.target === "panel" && c8.request.host === "chromewebstore.google.com" && c8.request.windowId === winId, `request: ${JSON.stringify(c8.request)}`);
        const panelTab = await ev(({ w, u }) => chrome.tabs.create({ windowId: w, url: u, active: false }), { w: winId, u: `${ownPrefix}app/index.html?panel=1` });
        extra.push(panelTab.id);
        const panelPage = await notePage("index.html?panel=1");
        attachPageListeners(panelPage);
        const inPanel = await waitFor(async () => { const s = await shownSites(panelPage); return s.open && s.sites.length ? s : null; }, { timeout: 10000 });
        assert(inPanel.sites.join() === "chromewebstore.google.com" && inPanel.chip.includes("Only chromewebstore.google.com"), `panel's Notes section: ${JSON.stringify(inPanel)}`);
        const c9 = await click({ ...(await tabNow(siteTab.id)), status: "loading" }, true);
        assert(c9.reply.did === "notes-page" && c9.syncCalls.length === 1 && c9.request.target === "page" && c9.request.host === "localhost", `loading tab, panel refused: ${JSON.stringify(c9)}`);

        step = "a page that cannot take the box (page mode)";
        await setSettings({ actionOpens: "page" });
        await appPage.bringToFront();
        await resetUi();
        const c10 = await click({ ...(await tabNow(siteTab.id)), status: "loading" });
        assert(c10.reply.did === "notes-page" && c10.calls.length === 0 && c10.request.kind === "show" && c10.request.target === "page" && c10.request.host === "localhost", `loading tab, page mode: ${JSON.stringify(c10)}`);
        const inPage = await waitFor(async () => { const s = await shownSites(appPage); return s.open && s.sites.join() === "localhost" ? s : null; }, { timeout: 10000 });
        assert(inPage.chip === "Only localhost ✕", `the one-site chip: ${JSON.stringify(inPage)}`);
        await appPage.click("#notes-site-chip");
        const allAgain = await shownSites(appPage);
        assert(allAgain.sites.join() === "all,chromewebstore.google.com,localhost" && !allAgain.chip, `after the chip: ${JSON.stringify(allAgain)}`);
        const refused = await ev(async (t) => {
          const real = chrome.scripting.executeScript;
          chrome.scripting.executeScript = () => Promise.reject(new Error("Cannot access contents of the page."));
          try { return { reply: await self.onActionClick(t), stubbed: chrome.scripting.executeScript !== real }; } finally { chrome.scripting.executeScript = real; }
        }, await tabNow(siteTab.id));
        assert(refused.stubbed && refused.reply.did === "notes-page" && refused.reply.why.includes("refused"), `script refused: ${JSON.stringify(refused)}`);
        await waitFor(async () => { const s = await shownSites(appPage); return s.sites.join() === "localhost"; }, { timeout: 10000 });
        step = "the tab moved on during the click";
        const moved = await ev(async (t) => {
          const real = chrome.tabs.get;
          chrome.tabs.get = (id) => real.call(chrome.tabs, id).then((x) => ({ ...x, url: "chrome://newtab/" }));
          try { return { reply: await self.onActionClick(t), stubbed: chrome.tabs.get !== real }; } finally { chrome.tabs.get = real; }
        }, await tabNow(siteTab.id));
        assert(moved.stubbed && moved.reply.did === "page" && moved.reply.why === "the tab moved on" && (await holderState(siteTab.id)) === null, `moved on: ${JSON.stringify(moved)}`);
        const priv = await click({ ...(await tabNow(siteTab.id)), incognito: true });
        assert(priv.reply.did === "page", `incognito tab: ${JSON.stringify(priv.reply)}`);

        step = "the notes badge off: exactly as before";
        await setSettings({ notesBadge: false });
        await putInFront(siteTab.id);
        await sitePage.bringToFront();
        const c11 = await click(await tabNow(siteTab.id));
        assert(c11.reply.did === "page" && c11.calls.length === 0, `badge off, page mode: ${JSON.stringify(c11)}`);
        assert(await noBoxIn(sitePage), "a box opened with the notes badge off");
        const offTitle = await waitFor(async () => { const i = await iconOf(siteTab.id); return i.title === "Open TabVault" && i.text === i.globalText ? i : null; }, { timeout: 8000 });
        await setSettings({ actionOpens: "panel" });
        await putInFront(siteTab.id);
        const nativeOn = await waitFor(async () => ((await behavior()) === true ? "on" : null), { timeout: 8000 });
        await setSettings({ actionOpens: "page", notesBadge: true });
        assert((await behavior()) === false, "page mode left Chrome's open-on-click on");

        step = "the right-click menu";
        const menu = await ev(async () => {
          const out = [];
          for (const m of self.TabVault.ACTION_MENU) out.push({ id: m.id, title: m.title, exists: await chrome.contextMenus.update(m.id, {}).then(() => true, () => false) });
          return { items: out, limit: chrome.contextMenus.ACTION_MENU_TOP_LEVEL_LIMIT };
        });
        assert(menu.items.map((m) => m.title).join("|") === "Open TabVault in a full page|Open TabVault in the side panel|Quick note for this site|Focus this window" && menu.items.every((m) => m.exists) && menu.items.length <= menu.limit, `menu: ${JSON.stringify(menu)}`);
        await putInFront(siteTab.id);
        await sitePage.bringToFront();
        const viaMenu = await ev((t) => self.onActionMenu({ menuItemId: "tabvault-quick-note" }, t), await tabNow(siteTab.id));
        assert(viaMenu === "note", `menu item answered ${viaMenu}`);
        await waitFor(() => boxState(sitePage), { timeout: 10000 });
        await sitePage.keyboard.press("Escape");
        await waitFor(async () => (await boxState(sitePage)) === null, { timeout: 5000 });
        const privMenu = await ev((t) => self.onActionMenu({ menuItemId: "tabvault-quick-note" }, { ...t, incognito: true }), await tabNow(siteTab.id));
        assert(privMenu === "page", `menu item in an incognito tab answered ${privMenu}`);
        await waitFor(appInFront, { timeout: 5000 });
        record("NI", "PASS", `tooltip on the noted tab "${facts.tooltip}", elsewhere "${otherIcon.title}"; page mode: the click on localhost (2 notes) opened the box with its notes, focus in the text area and an Open TabVault button, which brought the TabVault tab to the front and closed the box; the click on 127.0.0.1 (no notes) and on chrome://version opened the page; a click that found the worker's memory cold read it and opened the box. Panel mode: Chrome's own open-on-click ${offOnNoted} with the noted tab in front, ${onOnPlain} with the plain one; the noted click opened the box with no panel call; an un-noted click and a click as the tab navigated away called sidePanel.open synchronously (window ${winId}); cold and un-noted: the panel tried after the read, the page when refused. A page that cannot take the box: the Web Store address (a note for it) opened the side panel inside the gesture with a show request, and the ?panel=1 page showed only that site's notes; a loading tab opened the page's Notes section filtered to localhost (chip "${inPage.chip}", which shows every note again); the script refused: the same; the tab moved on during the click: the page; an incognito tab: the page. Notes badge off: page mode opened the page, the tooltip "${offTitle.title}", panel mode left Chrome's open-on-click ${nativeOn}. Menu: ${menu.items.map((m) => `"${m.title}"`).join(", ")} (${menu.items.length} of ${menu.limit}); its Quick note item opened the box, and in an incognito tab the TabVault page. Not proven by machine: a real click on the button (Chrome's activeTab grant and the panel's gesture) and the menu Chrome draws.`);
      } catch (e) {
        record("NI", "FAIL", `${step}: ${e.message}`);
      } finally {
        await appPage.evaluate(() => window.TabVaultApp.saveSettings({ actionOpens: "page", notesBadge: true })).catch(() => {});
        await clearNotes().catch(() => {});
        for (const id of extra) await ev((tid) => chrome.tabs.remove(tid), id).catch(() => {});
        if (winId !== null) await ev((id) => chrome.windows.remove(id), winId).catch(() => {});
        await appPage.bringToFront().catch(() => {});
        await resetUi().catch(() => {});
      }
    }

    // ---------------------------------------------------------------
    // NJ. A box that never draws still ends somewhere (1.8.1 review). The frame is kept from drawing:
    // right after the holder is placed, the worker's chrome.tabs.get is made to hang, so the frame's
    // first question (noteBoxOpen) is never answered and the frame stays empty without leaving its
    // page. After 8 s the holder removes itself and tells the worker (noteBoxNotDrawn with its
    // one-time word); the worker opens the TabVault page at the Notes section of that tab's site.
    // A message with a wrong word, and the right word a second time, are refused. Run through the
    // key's path (runQuickNote); the click's box goes through the same injectNoteBox and holder.
    // ---------------------------------------------------------------
    if (want("NJ")) {
      let winId = null;
      let step = "setup";
      const askAsHolder = (tabId, nonce) => ev(({ id, word }) => chrome.scripting.executeScript({ target: { tabId: id, frameIds: [0] }, func: (w) => chrome.runtime.sendMessage({ type: "noteBoxNotDrawn", nonce: w }), args: [word] }).then((r) => (r[0] ? r[0].result : null)), { id: tabId, word: nonce });
      try {
        await resetUi();
        await clearNotes();
        await appPage.evaluate(() => window.TabVaultApp.saveSettings({ actionOpens: "page", notesBadge: true }));
        const tabs = await makeWindow([`${BASE}/one.html?nj=site`]);
        winId = tabs[0].windowId;
        const siteTab = tabs[0];
        await addNote({ text: "Kept for the stalled box", scope: "site", host: "localhost" });
        await addNote({ text: "Everywhere too", scope: "all" });
        const sitePage = await notePage("one.html?nj=site");
        await ev(async (w) => { await chrome.windows.update(w, { focused: true }); }, winId);
        await sitePage.bringToFront();
        step = "a wrong word is refused";
        const forged = await askAsHolder(siteTab.id, "f".repeat(32));
        assert(forged && forged.ok === false, `a made-up word: ${JSON.stringify(forged)}`);
        step = "the frame kept from drawing";
        const placed = await ev(async (t) => {
          const realGet = chrome.tabs.get;
          const realExec = chrome.scripting.executeScript;
          self.__njStall = false;
          chrome.tabs.get = (id) => (self.__njStall ? new Promise(() => {}) : realGet.call(chrome.tabs, id));
          chrome.scripting.executeScript = (opts) => realExec.call(chrome.scripting, opts).then((r) => { if (opts.files) self.__njStall = true; return r; });
          self.__njRestore = () => { chrome.tabs.get = realGet; chrome.scripting.executeScript = realExec; self.__njStall = false; };
          return self.runQuickNote(t);
        }, await tabNow(siteTab.id));
        assert(placed.mode === "inject", `the key: ${JSON.stringify(placed)}`);
        const word = await ev((id) => chrome.storage.session.get("noteGrants").then((r) => (r.noteGrants && r.noteGrants[id] ? r.noteGrants[id].nonce : null)), siteTab.id);
        assert(typeof word === "string" && word.length >= 16, "no grant for the tab");
        await new Promise((r) => setTimeout(r, 1500));
        await ev(() => self.__njRestore());
        const waiting = await holderState(siteTab.id);
        assert(waiting && waiting.opacity === "0" && waiting.pointer === "none" && (await boxState(sitePage)) === null, `the holder while the box does not draw: ${JSON.stringify(waiting)}`);
        await appPage.evaluate(() => { const l = document.getElementById("notes-list"); if (l) l.replaceChildren(); });
        const requestBefore = await ev(() => Promise.resolve(self.lastNoteRequest ? self.lastNoteRequest.at : 0));
        step = "after 8 s: the holder goes and TabVault opens at the site's notes";
        const req = await waitFor(async () => {
          const r = await ev(() => Promise.resolve(self.lastNoteRequest || null));
          return r && r.at > requestBefore && r.kind === "show" ? r : null;
        }, { timeout: 15000, interval: 250 });
        assert(req.target === "page" && req.host === "localhost", `request: ${JSON.stringify(req)}`);
        assert((await holderState(siteTab.id)) === null && (await holdersIn(sitePage)) === 0, "the holder stayed");
        const shown = await waitFor(async () => {
          const s = await appPage.evaluate(() => ({ open: !document.getElementById("notes-list").hidden, sites: [...document.querySelectorAll("#notes-list .ngroup")].map((g) => g.dataset.site) }));
          return s.open && s.sites.join() === "localhost" ? s : null;
        }, { timeout: 10000 });
        const front = await ev(async (id) => { const t = await chrome.tabs.get(id); return t.active && (await chrome.windows.get(t.windowId)).focused; }, await appPage.evaluate(() => chrome.tabs.getCurrent().then((x) => x.id)));
        assert(front, "the TabVault page did not come to the front");
        step = "the word a second time";
        const again = await askAsHolder(siteTab.id, word);
        assert(again && again.ok === false, `the same word again: ${JSON.stringify(again)}`);
        record("NJ", "PASS", `a made-up word from the holder's place was refused; the key placed the holder (mode ${placed.mode}) and the frame's first question was left unanswered (tabs.get hung in the worker for 1.5 s): the holder stayed invisible and let clicks through; after 8 s it was gone and the worker opened the TabVault page (in front) with a show request for "${req.host}" and the Notes section showing only ${shown.sites.join()}; the same word a second time was refused. The click reaches this through the same holder.`);
      } catch (e) {
        record("NJ", "FAIL", `${step}: ${e.message}`);
      } finally {
        await ev(() => { if (self.__njRestore) self.__njRestore(); }).catch(() => {});
        await clearNotes().catch(() => {});
        if (winId !== null) await ev((id) => chrome.windows.remove(id), winId).catch(() => {});
        await appPage.bringToFront().catch(() => {});
        await resetUi().catch(() => {});
      }
    }

    // ---------------------------------------------------------------
    // NK. A note request is for one page and is acted on once (1.9 review). Page mode, two full
    // pages open; a click on a noted site that cannot take the box (a loading tab) opens the Notes
    // section in the one page the worker brings forward, never the other; the request is gone at
    // once; Tabs chosen there and a reload within 15 s stay on Tabs.
    // ---------------------------------------------------------------
    if (want("NK")) {
      let second = null;
      let winId = null;
      let step = "start";
      try {
        await resetUi();
        await clearNotes();
        await appPage.evaluate(() => window.TabVaultApp.saveSettings({ actionOpens: "page", notesBadge: true }));
        const tabs = await makeWindow([`${BASE}/one.html?nk=1`]);
        winId = tabs[0].windowId;
        const host = new URL(BASE).hostname;
        assert((await addNote({ text: "nk note", scope: "site", host })).ok, "noteAdd");
        second = await context.newPage();
        attachPageListeners(second);
        await second.goto(`${ownPrefix}app/index.html`);
        await second.evaluate(() => window.TabVaultApp.ready);
        await second.evaluate(() => window.TabVaultApp.setSection("tabs"));
        await appPage.evaluate(() => window.TabVaultApp.setSection("tabs"));
        step = "the click asks one page";
        const r = await ev(async (t) => { await self.loadClickCtx(); return self.onActionClick(t); }, { ...tabs[0], status: "loading" });
        assert(r && r.did === "notes-page", `click: ${JSON.stringify(r)}`);
        const chosenId = await ev(() => chrome.tabs.query({ url: chrome.runtime.getURL("app/index.html") + "*" }).then((ts) => (ts.find((t) => t.active) || {}).id));
        const appId = await appPage.evaluate(() => chrome.tabs.getCurrent().then((x) => x.id));
        const [chosen, other] = chosenId === appId ? [appPage, second] : [second, appPage];
        await waitFor(() => chosen.evaluate(() => window.TabVaultApp.getSection() === "notes"), { timeout: 5000 });
        await waitFor(async () => !(await ev(() => chrome.storage.session.get("noteRequest").then((x) => x.noteRequest || null))), { timeout: 5000 });
        await new Promise((res) => setTimeout(res, 500));
        const otherSection = await other.evaluate(() => window.TabVaultApp.getSection());
        assert(otherSection === "tabs", `the other open page moved to ${otherSection}`);
        step = "Tabs, then a reload within 15 s";
        await chosen.evaluate(() => window.TabVaultApp.setSection("tabs"));
        await chosen.reload();
        await chosen.waitForSelector("#toolbar");
        await chosen.evaluate(() => window.TabVaultApp.ready);
        await new Promise((res) => setTimeout(res, 800));
        const afterReload = await chosen.evaluate(() => ({ s: window.TabVaultApp.getSection(), stored: localStorage.getItem("tabvault.section.page") }));
        assert(afterReload.s === "tabs" && afterReload.stored === "tabs", `after the reload: ${JSON.stringify(afterReload)}`);
        step = "a done message removes only the request it names, never one written in the same moment";
        const race = await ev(async () => {
          const out = [];
          for (let i = 0; i < 10; i++) {
            const first = self.notesShowRequest({ target: "panel", windowId: 1 });
            await first.stored;
            const done = self.noteRequestDone(first.req.at + 0);
            const second = self.notesShowRequest({ target: "page", host: "", tabId: 424242 });
            await Promise.all([done, second.stored]);
            const left = (await chrome.storage.session.get("noteRequest")).noteRequest || null;
            out.push(Boolean(left && left.at === second.req.at));
            await chrome.storage.session.remove("noteRequest");
            await new Promise((res) => setTimeout(res, 3));
          }
          return out;
        });
        assert(race.every(Boolean), `the second request was removed by the first one's done: ${JSON.stringify(race)}`);
        const names = await ev(() => { const out = []; for (let i = 0; i < 50; i++) out.push(self.notesShowRequest({ target: "page" }).req.at); return out; });
        assert(new Set(names).size === names.length, `requests made in the same instant share a name: ${names.length - new Set(names).size} repeats`);
        await ev(() => chrome.storage.session.remove("noteRequest"));
        record("NK", "PASS", `a done message beside a second request left the second in place 10 of 10 times; the click on a loading noted tab (did ${r.did}) opened Notes in the page the worker brought forward only (the other open page stayed on ${otherSection}); the request was removed at once; Tabs chosen there and a reload within 15 s stayed on ${afterReload.s}.`);
      } catch (e) {
        record("NK", "FAIL", `${step}: ${e.message}`);
      } finally {
        if (second) await second.close().catch(() => {});
        await clearNotes().catch(() => {});
        if (winId !== null) await ev((id) => chrome.windows.remove(id), winId).catch(() => {});
        await appPage.bringToFront().catch(() => {});
        await resetUi().catch(() => {});
      }
    }

    // ---------------------------------------------------------------
    // 1.9 scenarios: the popup (PA), the three click modes and the offer (PB), the sections (SA).
    // Playwright cannot click the toolbar button, so the popup is its own page
    // (app/index.html?popup=1) opened as a background tab of a fixture window: its window is that
    // window and the tab in front of it is the fixture's active tab, as for a real popup. A
    // real popup's size, its closing on a blur and Chrome drawing it are real-install checks.
    // ---------------------------------------------------------------
    const POPUP_URL = () => `${ownPrefix}app/index.html?popup=1`;
    async function openPopupIn(windowId) {
      const p = context.waitForEvent("page", { timeout: 10000 });
      await ev(({ u, w }) => chrome.tabs.create({ url: u, windowId: w, active: false }), { u: POPUP_URL(), w: windowId });
      const page = await p;
      attachPageListeners(page);
      await page.setViewportSize({ width: 380, height: 560 });
      await page.waitForSelector("#toolbar");
      await page.evaluate(() => window.TabVaultApp.ready);
      await waitFor(() => page.evaluate(() => window.TabVaultApp.getCurrentWindowId() !== null));
      return page;
    }
    const closedSoon = (page) => waitFor(() => page.isClosed(), { timeout: 5000 });
    const activeIn = async (windowId) => (await tabsOf(windowId)).find((t) => t.active);
    const actionState = () => ev(async () => ({ popup: await chrome.action.getPopup({}), panel: (await chrome.sidePanel.getPanelBehavior()).openPanelOnActionClick, title: await chrome.action.getTitle({}) }));
    const setActionOpens = async (mode, extra = {}) => {
      await appPage.evaluate((x) => window.TabVaultApp.saveSettings(x), { actionOpens: mode, ...extra });
      await ev(() => self.applyActionBehavior().then(() => true));
    };

    if (want("PA")) {
      let winId = null;
      let popup = null;
      const facts = [];
      let step = "start";
      try {
        await resetUi();
        await clearNotes();
        const tabs = await makeWindow([`${BASE}/one.html?pa=a`, `${BASE}/two.html?pa=b`, `${BASE}/three.html?pa=c`]);
        winId = tabs[0].windowId;
        await ev((id) => chrome.tabs.update(id, { active: true }), tabs[1].id);

        step = "open: the search is focused, this window first and open, the others collapsed";
        popup = await openPopupIn(winId);
        const first = await popup.evaluate(() => ({
          layout: document.documentElement.dataset.layout, focused: document.activeElement && document.activeElement.id,
          windows: [...document.querySelectorAll("#grid .window")].map((w) => ({ id: Number(w.dataset.window), collapsed: w.classList.contains("collapsed") })),
          foot: !document.getElementById("popup-foot").hidden && getComputedStyle(document.getElementById("popup-foot")).display !== "none",
          hidden: ["#btn-import", "#btn-settings", "#btn-export", "#btn-dupes", "#btn-snapshots"].filter((s) => getComputedStyle(document.querySelector(s)).display === "none"),
          w: document.documentElement.getBoundingClientRect().width, h: document.documentElement.getBoundingClientRect().height,
        }));
        assert(first.layout === "popup" && first.focused === "search", `layout ${first.layout}, focus on ${first.focused}`);
        assert(first.windows[0].id === winId && !first.windows[0].collapsed && first.windows.slice(1).every((w) => w.collapsed), `windows: ${JSON.stringify(first.windows)}`);
        assert(first.foot && first.hidden.length === 5, `footer ${first.foot}; hidden in the popup: ${first.hidden.join(" ")}`);
        assert(first.w === 380 && first.h === 560, `size ${first.w}x${first.h}`);
        facts.push(`opened ${first.w}x${first.h}, search focused, window ${winId} first and open, ${first.windows.length - 1} others collapsed; import, settings, export, duplicates and snapshots left to the full page`);

        step = "type to search, Enter switches to the first match and the popup closes";
        await popup.keyboard.type("pa=c");
        await waitFor(() => popup.evaluate(() => [...document.querySelectorAll("#grid .tab")].filter((r) => r.offsetParent).length === 1));
        await popup.keyboard.press("Enter").catch(() => {}); // the popup closes under its own key press
        await closedSoon(popup);
        assert((await activeIn(winId)).id === tabs[2].id, "Enter did not switch to the match");
        facts.push("typed pa=c: one row; Enter switched to it and the popup closed");

        step = "arrows move, Enter switches to the row under the cursor";
        popup = await openPopupIn(winId);
        await popup.keyboard.type("pa=");
        await popup.keyboard.press("ArrowDown");
        await popup.keyboard.press("ArrowDown");
        const cursor = await popup.evaluate(() => Number((document.querySelector("#grid .tab.cursor") || {}).dataset.tab));
        assert(cursor === tabs[1].id, `the cursor is on ${cursor}, expected the second row ${tabs[1].id}`);
        await popup.keyboard.press("Enter").catch(() => {}); // the popup closes under its own key press
        await closedSoon(popup);
        assert((await activeIn(winId)).id === tabs[1].id, "Enter on the cursor did not switch to it");
        facts.push("ArrowDown twice then Enter switched to the second row");

        step = "Esc closes the popup";
        popup = await openPopupIn(winId);
        await popup.keyboard.press("Escape").catch(() => {});
        await closedSoon(popup);
        facts.push("Esc closed it");

        step = "the popup leaves d (duplicates) and Shift+S (save and close) to the full page";
        popup = await openPopupIn(winId);
        await popup.keyboard.press("ArrowDown");
        await popup.keyboard.press("d");
        await popup.keyboard.press("Shift+S");
        await new Promise((res) => setTimeout(res, 400));
        assert(await popup.$eval("#dialog-backdrop", (n) => n.hidden), "a key opened a full-page-only dialog in the popup");
        facts.push("d and Shift+S did nothing in the popup");

        step = "ticks and the action bar: group, move to a new window, close";
        const tick = (id) => popup.click(`#grid .tab[data-tab="${id}"] input[type=checkbox]`);
        await tick(tabs[0].id);
        await tick(tabs[2].id);
        await popup.waitForSelector("#selbar:not([hidden])");
        const bar = await popup.evaluate(() => [...document.querySelectorAll("#selbar button")].filter((b) => b.offsetParent !== null && getComputedStyle(b).display !== "none").map((b) => b.id || b.textContent.trim()));
        assert(["move-btn", "sel-group", "sel-discard", "sel-close"].every((id) => bar.includes(id)) && !bar.includes("sel-pin") && !bar.includes("sel-snooze") && !bar.includes("shelf-btn"), `bar: ${bar.join(" ")}`);
        await popup.click("#sel-group");
        await waitFor(async () => { const ts = await tabsOf(winId); const a = ts.find((t) => t.id === tabs[0].id), c = ts.find((t) => t.id === tabs[2].id); return a.groupId !== -1 && a.groupId === c.groupId; }, { timeout: 5000 });
        await popup.click("#move-btn");
        // A real popup dies the moment the new window takes the focus: this one closes itself the
        // moment the new window exists, and every ticked tab must still end up in the new window.
        await popup.evaluate(() => chrome.windows.onCreated.addListener(() => window.close()));
        await popup.click('#move-menu button[data-target="new"]', { noWaitAfter: true }).catch(() => {});
        await closedSoon(popup);
        const moved = await waitFor(async () => { const all = await ev(() => chrome.tabs.query({})); const a = all.find((t) => t.id === tabs[0].id), c = all.find((t) => t.id === tabs[2].id); return a && c && a.windowId !== winId && a.windowId === c.windowId ? a.windowId : null; }, { timeout: 8000 });
        popup = await openPopupIn(moved);
        await popup.click(`#grid .tab[data-tab="${tabs[0].id}"] input[type=checkbox]`);
        await popup.click(`#grid .tab[data-tab="${tabs[2].id}"] input[type=checkbox]`);
        await popup.waitForSelector("#selbar:not([hidden])");
        await popup.click("#sel-close");
        await waitFor(async () => { const all = await ev(() => chrome.tabs.query({})); return !all.some((t) => t.id === tabs[0].id || t.id === tabs[2].id); }, { timeout: 5000 });
        await popup.keyboard.press("Escape").catch(() => {});
        await closedSoon(popup).catch(() => {});
        facts.push(`the bar showed ${bar.join(", ")}; Group grouped both, Move to New window moved both to window ${moved} though the popup was closed the instant it was clicked, Close (from a popup of that window) closed them (Discard is the page's own button; not pressed: chrome.tabs.discard crashes this Chromium, e2e README)`);

        step = "a noted site: its notes on top, and the field adds one";
        const hostNow = new URL(BASE).hostname;
        const r = await addNote({ text: "a note for the popup", scope: "site", host: hostNow });
        assert(r && r.ok, `noteAdd: ${JSON.stringify(r)}`);
        popup = await openPopupIn(winId);
        await popup.waitForSelector("#site-notes:not([hidden]) .snote");
        const shown = await popup.evaluate(() => ({ host: document.querySelector("#site-notes .shost .mono").textContent, notes: [...document.querySelectorAll("#site-notes .snote")].map((n) => n.firstChild.textContent) }));
        assert(shown.host === hostNow && shown.notes.length === 1 && shown.notes[0] === "a note for the popup", `site notes: ${JSON.stringify(shown)}`);
        await popup.fill("#site-note-text", "written in the popup");
        await popup.press("#site-note-text", "Enter");
        const written = await waitFor(async () => (await notesList()).find((n) => n.text === "written in the popup") || null, { timeout: 5000 });
        const frontTitle = (await activeIn(winId)).title;
        assert(written.scope === "site" && written.host === hostNow && written.title === frontTitle, `the note: ${JSON.stringify(written)}`);
        // The Quick note holder is the only thing TabVault ever adds to a page's document element.
        const injected = await ev((id) => chrome.scripting.executeScript({ target: { tabId: id }, func: () => document.documentElement.children.length }).then((x) => x[0].result).catch(() => -1), (await activeIn(winId)).id);
        assert(injected === 2, `the page's document element holds ${injected} children, not head and body`);
        await popup.keyboard.press("Escape").catch(() => {});
        await closedSoon(popup).catch(() => {});
        await appPage.evaluate(() => window.TabVaultApp.saveSettings({ notesBadge: false }));
        popup = await openPopupIn(winId);
        await new Promise((res) => setTimeout(res, 400));
        assert(await popup.$eval("#site-notes", (n) => n.hidden), "the site notes show with the notes count turned off");
        await popup.keyboard.press("Escape").catch(() => {});
        await closedSoon(popup).catch(() => {});
        await appPage.evaluate(() => window.TabVaultApp.saveSettings({ notesBadge: true }));
        facts.push(`on ${hostNow} the popup showed its note on top; Enter in its field saved a site note with the tab's title "${frontTitle}"; nothing was put on the page; with the notes count off, no notes on top`);

        step = "the sections: the switcher, and the popup remembers its own";
        popup = await openPopupIn(winId);
        await popup.click("#sec-recent");
        const remembered = await popup.evaluate(() => localStorage.getItem("tabvault.section.popup"));
        await popup.keyboard.press("Escape").catch(() => {});
        await popup.evaluate(() => window.close()).catch(() => {});
        await closedSoon(popup).catch(() => {});
        popup = await openPopupIn(winId);
        const again = await popup.evaluate(() => window.TabVaultApp.getSection());
        const pageKept = await appPage.evaluate(() => window.TabVaultApp.getSection());
        assert(remembered === "recent" && again === "recent" && pageKept === "tabs", `popup ${remembered} then ${again}; the page ${pageKept}`);
        await popup.evaluate(() => window.TabVaultApp.setSection("tabs"));
        facts.push("Recently closed chosen in the popup stayed for the next popup and did not move the page");

        step = "Open TabVault: the full page comes to the front and the popup closes";
        const appTab = await appPage.evaluate(() => chrome.tabs.getCurrent().then((x) => x.id));
        await popup.click("#popup-page", { noWaitAfter: true }).catch(() => {});
        await closedSoon(popup);
        await waitFor(async () => (await ev((id) => chrome.tabs.get(id), appTab)).active, { timeout: 5000 });
        const pages = await ev(() => chrome.tabs.query({ url: chrome.runtime.getURL("app/index.html") + "*" }).then((ts) => ts.length));
        facts.push(`Open TabVault brought the existing page (tab ${appTab}) to the front, ${pages} TabVault tab open, and closed the popup`);
        record("PA", "PASS", facts.join("; ") + ".");
      } catch (e) {
        record("PA", "FAIL", `${step}: ${e.message}`);
      } finally {
        if (popup && !popup.isClosed()) await popup.close().catch(() => {});
        await clearNotes().catch(() => {});
        await appPage.evaluate(() => window.TabVaultApp.saveSettings({ notesBadge: true })).catch(() => {});
        if (winId !== null) await ev((id) => chrome.windows.remove(id), winId).catch(() => {});
        const extra = await ev(() => chrome.windows.getAll({ populate: true })).catch(() => []);
        for (const w of extra) if (w.tabs.some((t) => String(t.url).includes("?pa="))) await ev((id) => chrome.windows.remove(id), w.id).catch(() => {});
        await appPage.bringToFront().catch(() => {});
        await resetUi().catch(() => {});
      }
    }

    // PC. Move to New window when a ticked tab closed meanwhile (1.9 review): the worker keeps the
    // tabs that still exist and moves them all; the first is never left alone.
    if (want("PC")) {
      let winId = null;
      try {
        await resetUi();
        const tabs = await makeWindow([`${BASE}/one.html?pc=a`, `${BASE}/two.html?pc=b`, `${BASE}/three.html?pc=c`, `${BASE}/one.html?pc=d`]);
        winId = tabs[0].windowId;
        await ev((id) => chrome.tabs.remove(id), tabs[1].id);
        const r = await appPage.evaluate((ids) => chrome.runtime.sendMessage({ type: "moveToNewWindow", tabIds: ids, incognito: false }), [tabs[0].id, tabs[1].id, tabs[2].id]);
        const all = await ev(() => chrome.tabs.query({}));
        const a = all.find((t) => t.id === tabs[0].id), c = all.find((t) => t.id === tabs[2].id);
        assert(r && r.ok && r.moved === 2, `reply: ${JSON.stringify(r)}`);
        assert(a && c && a.windowId === c.windowId && a.windowId !== winId, `a in ${a && a.windowId}, c in ${c && c.windowId}, the old window ${winId}`);
        await ev((id) => chrome.windows.remove(id), a.windowId).catch(() => {});
        record("PC", "PASS", `three ticked tabs, the second closed before the move: the reply said ${r.moved} moved, and both live tabs are together in window ${a.windowId}.`);
      } catch (e) {
        record("PC", "FAIL", e.message);
      } finally {
        if (winId !== null) await ev((id) => chrome.windows.remove(id), winId).catch(() => {});
        await appPage.bringToFront().catch(() => {});
        await resetUi().catch(() => {});
      }
    }

    if (want("PB")) {
      const facts = [];
      let step = "start";
      try {
        await resetUi();
        step = "the three modes never claim the click together";
        const seen = {};
        for (const mode of ["popup", "panel", "page", "popup", "page"]) {
          await setActionOpens(mode);
          const s = await actionState();
          seen[mode] = s;
          const popupSet = s.popup.endsWith("app/index.html?popup=1");
          if (mode === "popup") assert(popupSet && s.panel === false && s.title === "Open TabVault", `popup: ${JSON.stringify(s)}`);
          if (mode === "panel") assert(s.popup === "" && s.panel === true && s.title === "Open TabVault side panel", `panel: ${JSON.stringify(s)}`);
          if (mode === "page") assert(s.popup === "" && s.panel === false && s.title === "Open TabVault", `page: ${JSON.stringify(s)}`);
        }
        facts.push(`popup: getPopup ${seen.popup.popup.replace(ownPrefix, "")} with open-on-click off; panel: no popup, open-on-click on; page: neither (through popup, panel, page, popup, page)`);

        step = "the Settings row offers the popup";
        await openMenuItem("#btn-settings");
        await appPage.waitForSelector("#dialog #action-opens");
        const options = await appPage.$eval("#dialog #action-opens", (sel) => [...sel.options].map((o) => `${o.value}:${o.textContent}`));
        assert(options.join() === "popup:Popup,page:Full page,panel:Side panel", `options ${options.join()}`);
        await resetUi();

        step = "a click that reaches the worker in popup mode never does nothing";
        await setActionOpens("popup");
        const win = await anyNormalWindowId();
        const front = await activeIn(win);
        // As right after a browser start: no popup set yet, and a worker the click has just woken.
        const click = await ev(async (t) => { await chrome.action.setPopup({ popup: "" }); self.coldClickCtx(); return self.onActionClick(t); }, { ...front, url: "https://example.org/", status: "complete" });
        assert(click && click.ok && click.did === "popup", `click: ${JSON.stringify(click)}`);
        assert((await actionState()).popup.endsWith("app/index.html?popup=1"), "the popup is not set after that click");
        facts.push(`a click the worker got in popup mode (popup not set yet): ${click.did}${click.why ? ` (${click.why})` : ""}`);
        await appPage.bringToFront();

        step = "an install from before 1.9: its click kept, the popup offered once";
        await ev(async () => {
          const { settings = {} } = await chrome.storage.local.get("settings");
          const old = { ...settings };
          for (const k of ["actionOpens", "popupOffer", "actionVersion"]) delete old[k];
          old.idleRulesVersion = 1;
          await chrome.storage.local.set({ settings: old });
          await self.migrateSettings();
          await self.applyActionBehavior();
        });
        const migrated = await ev(() => chrome.storage.local.get("settings").then((r) => r.settings));
        const after = await actionState();
        assert(migrated.actionOpens === "page" && migrated.popupOffer === "pending" && migrated.actionVersion === 1, `migrated: ${JSON.stringify({ a: migrated.actionOpens, o: migrated.popupOffer, v: migrated.actionVersion })}`);
        assert(after.popup === "" && after.panel === false, `after the migration: ${JSON.stringify(after)}`);
        await appPage.waitForSelector("#offer:not([hidden])", { timeout: 5000 });
        const line = await appPage.$eval("#offer", (n) => n.textContent);
        assert(line.includes("popup") && line.includes("Keep the full page"), `the line: ${line}`);
        await appPage.click("#offer-switch");
        await waitFor(async () => (await ev(() => chrome.storage.local.get("settings").then((r) => r.settings.actionOpens))) === "popup", { timeout: 5000 });
        await ev(() => self.applyActionBehavior().then(() => true));
        const switched = await actionState();
        const doneNow = await ev(() => chrome.storage.local.get("settings").then((r) => r.settings.popupOffer));
        assert(switched.popup.endsWith("app/index.html?popup=1") && doneNow === "done" && (await appPage.$eval("#offer", (n) => n.hidden)), `after Use the popup: ${JSON.stringify(switched)} offer ${doneNow}`);
        await ev(() => self.migrateSettings());
        assert((await ev(() => chrome.storage.local.get("settings").then((r) => r.settings.popupOffer))) === "done", "the migration ran twice");
        facts.push(`a 1.8.1 store without the key became page with the offer pending, no popup set; the page showed "${line.trim()}"; Use the popup set the popup and closed the offer; the migration did not run again`);

        step = "Keep: nothing changes";
        await appPage.evaluate(() => window.TabVaultApp.saveSettings({ actionOpens: "panel", popupOffer: "pending" }));
        await appPage.waitForSelector("#offer:not([hidden])", { timeout: 5000 });
        const keepLabel = await appPage.$eval("#offer-keep", (n) => n.textContent);
        await appPage.click("#offer-keep");
        await waitFor(async () => (await ev(() => chrome.storage.local.get("settings").then((r) => r.settings.popupOffer))) === "done", { timeout: 5000 });
        const kept = await ev(() => chrome.storage.local.get("settings").then((r) => r.settings.actionOpens));
        assert(keepLabel === "Keep the side panel" && kept === "panel", `keep: ${keepLabel}, ${kept}`);
        facts.push(`for a side panel user the line read "${keepLabel}" and kept the panel`);

        step = "a fresh install opens the popup and is offered nothing";
        await ev(async () => { await chrome.storage.local.set({ settings: {} }); await self.migrateSettings("install"); });
        const fresh = await ev(() => chrome.storage.local.get("settings").then((r) => r.settings));
        assert(fresh.actionVersion === 1 && !("actionOpens" in fresh) && !("popupOffer" in fresh), `fresh: ${JSON.stringify(fresh)}`);
        await ev(() => self.applyActionBehavior().then(() => true));
        assert((await actionState()).popup.endsWith("app/index.html?popup=1"), "a fresh install has no popup");
        facts.push("an empty store got only actionVersion and the popup");
        record("PB", "PASS", facts.join("; ") + ".");
      } catch (e) {
        record("PB", "FAIL", `${step}: ${e.message}`);
      } finally {
        await setActionOpens("page", { popupOffer: "done" }).catch(() => {});
        await appPage.bringToFront().catch(() => {});
        await resetUi().catch(() => {});
      }
    }

    if (want("SA")) {
      const facts = [];
      let step = "start";
      let other = null;
      try {
        await resetUi();
        step = "the keys 1 2 3 and the arrows in the switcher";
        await appPage.click("#counts");
        const sectionNow = () => appPage.evaluate(() => ({ s: window.TabVaultApp.getSection(), root: document.documentElement.dataset.section, ph: document.getElementById("search").placeholder, grid: getComputedStyle(document.getElementById("grid")).display }));
        await appPage.keyboard.press("2");
        const two = await sectionNow();
        await appPage.keyboard.press("3");
        const three = await sectionNow();
        await appPage.keyboard.press("1");
        const one = await sectionNow();
        assert(two.s === "notes" && two.root === "notes" && two.grid === "none" && two.ph === "Search notes", `2: ${JSON.stringify(two)}`);
        assert(three.s === "recent" && three.ph === "Search recently closed tabs", `3: ${JSON.stringify(three)}`);
        assert(one.s === "tabs" && one.grid !== "none", `1: ${JSON.stringify(one)}`);
        await appPage.focus("#sec-tabs");
        await appPage.keyboard.press("ArrowRight");
        const arrowed = await appPage.evaluate(() => ({ s: window.TabVaultApp.getSection(), focus: document.activeElement.id }));
        await appPage.keyboard.press("ArrowLeft");
        await appPage.keyboard.press("ArrowLeft");
        const wrapped = await appPage.evaluate(() => window.TabVaultApp.getSection());
        assert(arrowed.s === "notes" && arrowed.focus === "sec-notes" && wrapped === "recent", `arrows: ${JSON.stringify(arrowed)} then ${wrapped}`);
        facts.push("2, 3 and 1 showed Notes, Recently closed and Tabs (the grid hidden outside Tabs, the search box named after the section); in the switcher ArrowRight went to Notes and ArrowLeft wrapped to Recently closed");

        step = "the palette, settings and snapshots are as many clicks away from any section";
        await appPage.keyboard.press("Alt+k");
        await appPage.waitForSelector("#palette-backdrop:not([hidden])");
        await appPage.keyboard.press("Escape");
        await openMenuItem("#btn-settings");
        await appPage.waitForSelector("#dialog #action-opens");
        await resetUi();
        await appPage.evaluate(() => window.TabVaultApp.setSection("notes"));
        await appPage.click("#btn-snapshots");
        await appPage.waitForSelector("#dialog-backdrop:not([hidden])");
        await resetUi();
        facts.push("from Recently closed Alt+K opened the palette and the menu's Settings its dialog; from Notes Snapshots opened in one click");

        step = "the section is remembered by the page";
        await appPage.evaluate(() => window.TabVaultApp.setSection("recent"));
        const storedBefore = await appPage.evaluate(() => ({ stored: localStorage.getItem("tabvault.section.page"), url: location.href }));
        await appPage.reload();
        await appPage.waitForSelector("#toolbar");
        await appPage.evaluate(() => window.TabVaultApp.ready);
        const back = await appPage.evaluate(() => window.TabVaultApp.getSection());
        assert(back === "recent", `after a reload: ${back} (stored before: ${JSON.stringify(storedBefore)}, now: ${await appPage.evaluate(() => localStorage.getItem("tabvault.section.page"))})`);
        await appPage.evaluate(() => window.TabVaultApp.setSection("tabs"));
        facts.push("Recently closed came back after a reload");

        step = "deep links, and the panel's narrow layout";
        other = await context.newPage();
        attachPageListeners(other);
        await other.setViewportSize({ width: 400, height: 800 });
        await other.goto(`${ownPrefix}app/index.html?panel=1&section=notes`);
        await other.evaluate(() => window.TabVaultApp.ready);
        const panel = await other.evaluate(() => ({ s: window.TabVaultApp.getSection(), layout: document.documentElement.dataset.layout, nav: document.getElementById("sections").getBoundingClientRect().height > 0, scroll: document.documentElement.scrollWidth <= 400 }));
        assert(panel.s === "notes" && panel.layout === "panel" && panel.nav && panel.scroll, `panel: ${JSON.stringify(panel)}`);
        const panelStored = await other.evaluate(() => localStorage.getItem("tabvault.section.panel"));
        await other.goto(`${ownPrefix}app/index.html?section=bogus`);
        await other.evaluate(() => window.TabVaultApp.ready);
        const bogus = await other.evaluate(() => window.TabVaultApp.getSection());
        assert(bogus === "tabs", `a bad link: ${bogus}`);
        facts.push(`?panel=1&section=notes opened the panel layout on Notes with no sideways scroll at 400 px (remembered for the panel: ${panelStored}); ?section=bogus fell back to Tabs`);
        record("SA", "PASS", facts.join("; ") + ".");
      } catch (e) {
        record("SA", "FAIL", `${step}: ${e.message}`);
      } finally {
        if (other) await other.evaluate(() => localStorage.removeItem("tabvault.section.panel")).catch(() => {});
        if (other) await other.close().catch(() => {});
        await appPage.bringToFront().catch(() => {});
        await resetUi().catch(() => {});
      }
    }

    // ---------------------------------------------------------------
    // TB. Snooze across a restart (1.7): a tab snoozed for two minutes, its wake time moved to a
    // few seconds on (as if the clock ran), the browser closed and the wake time passed while it
    // was closed; the relaunched browser's worker wakes it at start (in a new window: the old
    // window ids belong to the run that ended) and the list holds it as woken. Runs last of the T
    // scenarios: the relaunch closes every fixture window.
    // ---------------------------------------------------------------
    if (want("TB")) {
      try {
        await resetUi();
        const tabs = await makeWindow([`${BASE}/one.html?tb=keep`, `${BASE}/two.html?tb=sleep`]);
        const sleeper = tabs[1];
        const r = await appPage.evaluate((id) => chrome.runtime.sendMessage({ type: "snoozeTabs", tabIds: [id], wakeAt: Date.now() + 120000 }), sleeper.id);
        assert(r && r.ok && r.snoozed === 1, `snooze: ${JSON.stringify(r)}`);
        await waitFor(async () => !(await tabsOf(tabs[0].windowId)).some((t) => t.id === sleeper.id), { timeout: 5000 });
        const entry = (await snoozedList()).find((e) => e.url.includes("tb=sleep"));
        assert(entry && !entry.wokeAt, `entry: ${JSON.stringify(entry)}`);
        await ev(async (id) => {
          const { snoozed = [] } = await chrome.storage.local.get("snoozed");
          await chrome.storage.local.set({ snoozed: snoozed.map((e) => (e.id === id ? { ...e, wakeAt: Date.now() + 2500 } : e)) });
        }, entry.id);
        await context.close();
        await new Promise((res) => setTimeout(res, 4000)); // the wake time passes while the browser is closed
        await launchAndOpenApp();
        const woke = await waitFor(async () => {
          const all = await ev(() => chrome.tabs.query({}));
          return all.find((t) => String(t.url || t.pendingUrl).includes("tb=sleep")) || null;
        }, { timeout: 15000 });
        const after = await waitFor(async () => { const e = (await snoozedList()).find((x) => x.id === entry.id); return e && e.wokeAt ? e : null; }, { timeout: 5000 });
        assert(after.tabId === woke.id, `entry tab ${after.tabId}, woken tab ${woke.id}`);
        const keepAlive = (await ev(() => chrome.tabs.query({}))).some((t) => String(t.url).includes("tb=keep"));
        record("TB", "PASS", `snoozed for 2 minutes and closed; the wake time moved to 2.5 s on, the browser closed for 4 s and relaunched; the new worker woke it at start (tab ${woke.id} in window ${woke.windowId}; the old window ${keepAlive ? "is back too" : "did not come back"}), and the entry is marked woken with that tab; nothing was dropped.`);
      } catch (e) {
        record("TB", "FAIL", e.message);
      } finally {
        await resetUi().catch(() => {});
      }
    }

    // ---------------------------------------------------------------
    // L. Settings persistence (run before K; K's real-time wait is kept
    // last so it does not slow down debugging of the others)
    // ---------------------------------------------------------------
    if (want("L")) try {
      await openMenuItem("#btn-settings");
      await appPage.waitForSelector("#dialog h2");
      await appPage.selectOption("#dialog select >> nth=1", "compact"); // density select (theme is select#0)
      const urlsCheckbox = appPage.locator("#dialog label", { hasText: "Show URLs" }).locator("input[type=checkbox]");
      await urlsCheckbox.check();
      await appPage.click('#dialog button:has-text("Save")');

      await waitFor(async () => (await appPage.evaluate(() => document.documentElement.dataset.density)) === "compact");
      const densityAttr = await appPage.evaluate(() => document.documentElement.dataset.density);
      const showUrlsAttr = await appPage.evaluate(() => document.documentElement.dataset.showUrls);
      assert(densityAttr === "compact", `data-density = "${densityAttr}"`);
      assert(showUrlsAttr === "true", `data-show-urls = "${showUrlsAttr}"`);
      const turlVisible = await appPage.$eval(".tab .turl", (el) => getComputedStyle(el).display !== "none");
      assert(turlVisible, "URL line (.turl) is not visible after enabling Show URLs");

      await appPage.reload();
      await appPage.waitForSelector(".window");
      const densityAfterReload = await appPage.evaluate(() => document.documentElement.dataset.density);
      const showUrlsAfterReload = await appPage.evaluate(() => document.documentElement.dataset.showUrls);
      assert(densityAfterReload === "compact", `data-density after reload = "${densityAfterReload}"`);
      assert(showUrlsAfterReload === "true", `data-show-urls after reload = "${showUrlsAfterReload}"`);

      record("L", "PASS", `after Save: data-density="${densityAttr}", data-show-urls="${showUrlsAttr}", .turl visible=${turlVisible}; after reload: data-density="${densityAfterReload}", data-show-urls="${showUrlsAfterReload}"`);
    } catch (e) {
      record("L", "FAIL", e.message);
    }

    // ---------------------------------------------------------------
    // K. Change-driven snapshot (slow, kept last)
    // ---------------------------------------------------------------
    if (want("K")) try {
      const before = await (await worker()).evaluate(async () => (await chrome.storage.local.get("snapIndex").then((r) => ({ snapshots: r.snapIndex || [] }))).snapshots || []);
      const countBefore = before.length;

      // winC no longer necessarily exists (Import, and any relaunch after
      // it, both start fresh window state), so pick whatever window is
      // currently open rather than relying on an earlier fixture id.
      const anyWindow = (await (await worker()).evaluate(() => chrome.windows.getAll()))[0];
      await (await worker()).evaluate(({ windowId, url }) => chrome.tabs.create({ windowId, url, active: false }), { windowId: anyWindow.id, url: threeUrl });

      console.log("K: waiting 40s for the change-driven snapshot alarm...");
      await new Promise((r) => setTimeout(r, 40000));

      // Re-acquire the worker explicitly here: this is the one spot in the
      // run where 40 real seconds pass with no chrome.* activity at all, so
      // if the service worker were ever going to idle out and respawn on
      // its own, this is where it would happen. worker() already does this
      // re-acquisition on every call, but the wait is called out here since
      // this is specifically the scenario it matters most for.
      const after = await (await worker()).evaluate(async () => (await chrome.storage.local.get("snapIndex").then((r) => ({ snapshots: r.snapIndex || [] }))).snapshots || []);
      assert(after.length >= countBefore + 1, `snapshot count did not increase: before=${countBefore}, after=${after.length}`);
      const newest = after.slice().sort((a, b) => b.takenAt - a.takenAt)[0];
      assert(newest.reason === "change", `newest snapshot reason = "${newest.reason}"`);

      record("K", "PASS", `snapshot count ${countBefore} -> ${after.length} after opening a tab and waiting 40s; newest snapshot reason="${newest.reason}"`);
    } catch (e) {
      record("K", "FAIL", e.message);
    }

    if (appPage && !appPage.isClosed()) await appPage.close().catch(() => {});
  } finally {
    const results = ORDER.filter(want).map((id) => byId.get(id));
    const passed = results.filter((r) => r.status === "PASS");
    const failed = results.filter((r) => r.status === "FAIL");
    const limited = results.filter((r) => r.status === "LIMITED");
    const notRun = results.filter((r) => r.status === "NOT RUN");
    const failedForExit = [...failed, ...notRun];

    try {
      fs.mkdirSync(ROOT, { recursive: true });
      fs.writeFileSync(path.join(ROOT, "results.json"), JSON.stringify({ results, consoleErrors }, null, 2));

      const summaryLine =
        `${results.length} scenarios, ${passed.length} passed, ${failed.length} failed, ${limited.length} environment-limited` +
        (notRun.length ? `, ${notRun.length} not run` : "") +
        ".";

      const lines = [];
      lines.push("# TabVault e2e run");
      lines.push("");
      lines.push(`Run at ${new Date().toISOString()}. ${summaryLine}`);
      lines.push("");
      lines.push("| Scenario | Status |");
      lines.push("|---|---|");
      for (const r of results) lines.push(`| ${r.id} | ${r.status} |`);
      lines.push("");
      lines.push("## Evidence");
      for (const r of results) {
        lines.push("");
        lines.push(`### ${r.id}: ${r.status}`);
        lines.push("");
        lines.push("```");
        lines.push(r.evidence);
        lines.push("```");
      }
      lines.push("");
      lines.push("## Console errors");
      lines.push("");
      lines.push("```json");
      lines.push(JSON.stringify(consoleErrors, null, 2));
      lines.push("```");
      fs.writeFileSync(path.join(ROOT, "report.md"), lines.join("\n"));

      console.log("\n\n=== SUMMARY ===");
      for (const r of results) console.log(`${r.id}: ${r.status}`);
      console.log(`\n${summaryLine}`);
      console.log(`\nReport: ${path.join(ROOT, "report.md")}`);
    } catch (reportErr) {
      console.error("Failed to write e2e results/report (continuing to teardown):", reportErr);
    }

    if (context) await context.close().catch(() => {});
    if (server) await new Promise((resolve) => server.close(() => resolve()));

    if (failedForExit.length > 0) {
      console.error(`\n${failedForExit.length} scenario(s) FAILED or did not run: ${failedForExit.map((r) => `${r.id} (${r.status})`).join(", ")}`);
      process.exitCode = 1;
    }
  }
}

main().catch((e) => {
  console.error("FATAL", e);
  process.exitCode = 1;
});
