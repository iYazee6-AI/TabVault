(function (root, factory) {
  const api = factory(root);
  if (typeof module === "object" && module.exports) { module.exports = api; }
  else { root.TabVault = Object.assign(root.TabVault || {}, api); }
})(typeof self !== "undefined" ? self : this, function () {
  // The one list of shortcuts. app/app.js dispatches keydown through findShortcut(),
  // the hint strip renders HINTS, and the "?" panel in app/dialogs.js renders SHORTCUTS,
  // so the three cannot drift. keys are KeyboardEvent.key values; display is what the
  // panel shows; rows with action null are documentation only (mouse, browser).
  // A row with `command` is a browser-level command of the manifest: Chrome gives the key, and
  // only when it is free (Chrome's own shortcuts and other extensions come first), so its
  // `display` is only the manifest's default; what the page shows is the live key, through
  // liveShortcuts(await chrome.commands.getAll()). test/shortcuts.test.js holds the two together.
  const SHORTCUTS = [
    { action: "search", keys: ["/"], display: ["/"], label: "Search tabs" },
    { action: "next", keys: ["j", "ArrowDown"], display: ["j", "↓"], label: "Next tab" },
    { action: "prev", keys: ["k", "ArrowUp"], display: ["k", "↑"], label: "Previous tab" },
    { action: "nextWindow", keys: ["ArrowRight"], display: ["→"], label: "Next window" },
    { action: "prevWindow", keys: ["ArrowLeft"], display: ["←"], label: "Previous window" },
    { action: "open", keys: ["Enter"], display: ["Enter"], label: "Go to the focused tab" },
    { action: "toggle", keys: ["x", " "], display: ["x", "Space"], label: "Select or unselect the focused tab" },
    { action: "group", keys: ["g"], display: ["g"], label: "Group the selected tabs (Ungroup when all are grouped)" },
    { action: "dupes", keys: ["d"], display: ["d"], label: "Find duplicates" },
    { action: "close", keys: ["Delete"], display: ["Delete"], label: "Close the selected tabs" },
    { action: "saveClose", keys: ["S"], display: ["Shift+S"], label: "Save and close this window (asks first)" },
    { action: "escape", keys: ["Escape"], display: ["Esc"], label: "Close a menu; otherwise clear search and selection" },
    { action: "help", keys: ["?"], display: ["?"], label: "All shortcuts (this panel)" },
    // 1.9: the three sections of the page (lib/sections.js).
    { action: "sectionTabs", keys: ["1"], display: ["1"], label: "Tabs section" },
    { action: "sectionNotes", keys: ["2"], display: ["2"], label: "Notes section" },
    { action: "sectionRecent", keys: ["3"], display: ["3"], label: "Recently closed section" },
    { action: null, keys: [], display: ["Alt+K"], label: "Command palette: run any action or jump to a tab" },
    { action: null, keys: [], display: ["Ctrl+click"], label: "Toggle a tab's selection (Cmd+click on macOS)" },
    { action: null, keys: [], display: ["Shift+click"], label: "Select a range of tabs" },
    { action: null, command: "open-tabvault", keys: [], display: ["Alt+Shift+T"], label: "Open TabVault (browser shortcut, chrome://extensions/shortcuts)" },
    { action: null, command: "quick-note", keys: [], display: ["Alt+N"], label: "Quick note for the site you are on (browser shortcut, works on any page)" },
  ];

  // The strip at the bottom of the page, in this order.
  const HINTS = [["/", "search"], ["j k", "move"], ["x", "select"], ["g", "group"], ["d", "duplicates"], ["?", "all shortcuts"]];

  function findShortcut(key) {
    return SHORTCUTS.find((s) => s.keys.includes(key)) || null;
  }

  function hintText() {
    return HINTS.map(([keys, label]) => `${keys} ${label}`).join(" · ");
  }

  // Where the user gives a command its key. A page cannot link to it; chrome.tabs.create opens it.
  const SHORTCUTS_PAGE = "chrome://extensions/shortcuts";
  const NO_KEY = "no key";

  // commands: what chrome.commands.getAll() answered. "" when the command has no key.
  function commandKey(commands, name) {
    const c = (Array.isArray(commands) ? commands : []).find((x) => x && x.name === name);
    return c && typeof c.shortcut === "string" ? c.shortcut.trim() : "";
  }

  // The table with every command row showing its live key, or saying it has none and where to set one.
  function liveShortcuts(commands) {
    return SHORTCUTS.map((s) => {
      if (!s.command) return s;
      const key = commandKey(commands, s.command);
      if (key) return { ...s, display: [key] };
      return { ...s, display: [NO_KEY], unbound: true, label: `${s.label.replace(", chrome://extensions/shortcuts", "")}. No key is set: choose one at ${SHORTCUTS_PAGE}` };
    });
  }

  // The toast of "Show notes" with nothing to show; key is the live Quick note key or "".
  function noNotesHint(key) {
    return key
      ? `No notes yet: press ${key} on any page, or New note in the ⋯ menu`
      : `No notes yet: use New note in the ⋯ menu. The Quick note shortcut has no key: set one at ${SHORTCUTS_PAGE}`;
  }

  return { SHORTCUTS, HINTS, findShortcut, hintText, SHORTCUTS_PAGE, NO_KEY, commandKey, liveShortcuts, noNotesHint };
});
