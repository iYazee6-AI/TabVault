const test = require("node:test");
const assert = require("node:assert/strict");
const S = require("../lib/sections.js");

test("three sections, Tabs first; their names", () => {
  assert.deepEqual(S.SECTIONS, ["tabs", "notes", "recent"]);
  assert.deepEqual(S.SECTIONS.map((id) => S.SECTION_LABELS[id]), ["Tabs", "Notes", "Recently closed"]);
  assert.ok(Object.isFrozen(S.SECTIONS) && Object.isFrozen(S.SECTION_LABELS));
});

test("cleanSection: a known id, else Tabs", () => {
  for (const id of S.SECTIONS) assert.equal(S.cleanSection(id), id);
  for (const bad of ["", "Notes", "snapshots", null, undefined, 3, {}]) assert.equal(S.cleanSection(bad), "tabs", String(bad));
});

test("sectionStoreKey: one remembered section per place (page, side panel, popup)", () => {
  assert.equal(S.sectionStoreKey("page"), "tabvault.section.page");
  assert.equal(S.sectionStoreKey("panel"), "tabvault.section.panel");
  assert.equal(S.sectionStoreKey("popup"), "tabvault.section.popup");
  assert.equal(S.sectionStoreKey("weird"), "tabvault.section.page");
});

test("startSection: a deep link wins, then the remembered one, then Tabs", () => {
  assert.equal(S.startSection({ search: "?section=notes", stored: "recent" }), "notes");
  assert.equal(S.startSection({ search: "?panel=1&section=recent", stored: "tabs" }), "recent");
  assert.equal(S.startSection({ search: "?section=bogus", stored: "recent" }), "recent", "a bad link falls back to the memory");
  assert.equal(S.startSection({ search: "", stored: "notes" }), "notes");
  assert.equal(S.startSection({ search: "?panel=1", stored: "nonsense" }), "tabs");
  assert.equal(S.startSection({}), "tabs");
  assert.equal(S.startSection(), "tabs");
  assert.equal(S.startSection({ search: "?note=123", stored: "recent" }), "notes", "the Quick note fallback page (?note=) opens on Notes");
});

test("sectionCount: the count beside each name, and while searching how many match", () => {
  assert.equal(S.sectionCount(12, null), "12");
  assert.equal(S.sectionCount(12, 3), "3 of 12");
  assert.equal(S.sectionCount(0, null), "0");
  assert.equal(S.sectionCount(5, 0), "0 of 5");
});

test("nextSection: the keys 1 2 3, and the arrows inside the switcher wrap", () => {
  assert.equal(S.sectionForKey("1"), "tabs");
  assert.equal(S.sectionForKey("2"), "notes");
  assert.equal(S.sectionForKey("3"), "recent");
  assert.equal(S.sectionForKey("4"), null);
  assert.equal(S.nextSection("tabs", 1), "notes");
  assert.equal(S.nextSection("recent", 1), "tabs");
  assert.equal(S.nextSection("tabs", -1), "recent");
  assert.equal(S.nextSection("bogus", 1), "notes");
});
