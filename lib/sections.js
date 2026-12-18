(function (root, factory) {
  const api = factory(root);
  if (typeof module === "object" && module.exports) { module.exports = api; }
  else { root.TabVault = Object.assign(root.TabVault || {}, api); }
})(typeof self !== "undefined" ? self : this, function () {
  // The page's three sections (1.9): Tabs (the default: the windows, with the shelves and the
  // snoozed tabs below them, as before), Notes (the Quick notes list of 1.8) and Recently closed
  // (the list the worker has kept since 1.2). The page, the side panel and the popup show the same
  // switcher; each place remembers its own last section in the page's localStorage.
  const SECTIONS = Object.freeze(["tabs", "notes", "recent"]);
  const SECTION_LABELS = Object.freeze({ tabs: "Tabs", notes: "Notes", recent: "Recently closed" });
  const LAYOUTS = ["page", "panel", "popup"];

  function cleanSection(id) {
    return typeof id === "string" && SECTIONS.includes(id) ? id : "tabs";
  }

  function sectionStoreKey(layout) {
    return `tabvault.section.${LAYOUTS.includes(layout) ? layout : "page"}`;
  }

  // search: location.search; stored: what localStorage held for this place. A deep link
  // (?section=notes) wins; the Quick note fallback page (?note=<at>) opens on Notes, where the note
  // it writes appears; then the remembered section; then Tabs.
  function startSection({ search = "", stored = "" } = {}) {
    const q = new URLSearchParams(String(search || ""));
    const linked = q.get("section");
    if (linked && SECTIONS.includes(linked)) return linked;
    if (q.get("note")) return "notes";
    return cleanSection(stored);
  }

  // The count beside a section's name; while searching, how many match out of how many.
  function sectionCount(total, matched) {
    return matched === null || matched === undefined ? String(total) : `${matched} of ${total}`;
  }

  // The keys 1, 2 and 3 (lib/shortcuts.js), and the arrows inside the switcher (wrapping).
  function sectionForKey(key) {
    const i = ["1", "2", "3"].indexOf(key);
    return i < 0 ? null : SECTIONS[i];
  }
  function nextSection(id, delta) {
    const i = SECTIONS.indexOf(cleanSection(id));
    return SECTIONS[(i + delta + SECTIONS.length) % SECTIONS.length];
  }

  return { SECTIONS, SECTION_LABELS, cleanSection, sectionStoreKey, startSection, sectionCount, sectionForKey, nextSection };
});
