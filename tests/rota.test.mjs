// Run with: node --test tests/rota.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

// The rules are a script inside the page, so take them out and run them here.
const page = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const [, rules] = page.match(/<script id="rules">([\s\S]*?)<\/script>/);
const { addDays, agoText, editLink, lastCleanedDates, mondayOf, oldestFirst, peopleLink, planLink, recordLink, timesOf, todayIn, weekEntries } = vm.runInThisContext(`${rules}; ({ addDays, agoText, editLink, lastCleanedDates, mondayOf, oldestFirst, peopleLink, planLink, recordLink, timesOf, todayIn, weekEntries })`);

test("a week runs Monday to Sunday, across a new year", () => {
  assert.equal(mondayOf("2026-12-21"), "2026-12-21");
  assert.equal(mondayOf("2026-12-27"), "2026-12-21");
  assert.equal(mondayOf("2027-01-01"), "2026-12-28");
  assert.equal(addDays("2026-12-28", 7), "2027-01-04");
});

test("today depends on the timezone", () => {
  const now = new Date("2026-12-28T02:00:00Z");
  assert.equal(todayIn("UTC", now), "2026-12-28");
  assert.equal(todayIn("America/New_York", now), "2026-12-27");
});

test("planned machines are joined with their records", () => {
  const turns = [{ machine: "m1", person: "p1" }, { machine: "m2" }, { machine: "m3", people: ["p1", "p2"] }];
  const swapped = { machine: "m1", people: ["p3", "p4"], cleanedOn: "2026-12-29" };
  const extra = { machine: "m5", person: "p1", cleanedOn: "2026-12-30" };
  assert.deepEqual(weekEntries(turns, [extra, swapped]), [
    { machine: "m1", people: ["p3", "p4"], cleaning: swapped },
    { machine: "m2", people: [], cleaning: null },
    { machine: "m3", people: ["p1", "p2"], cleaning: null },
    { machine: "m5", people: ["p1"], cleaning: extra },
  ]);
  assert.deepEqual(weekEntries([], []), []);
});

test("times show as far as they were recorded", () => {
  const show = (time) => `<${time}>`;
  assert.equal(timesOf({ startedAt: "14:05", endedAt: "14:30" }, show), "<14:05> to <14:30>");
  assert.equal(timesOf({ startedAt: "14:05" }, show), "From <14:05>");
  assert.equal(timesOf({ endedAt: "14:30" }, show), "Until <14:30>");
  assert.equal(timesOf({}, show), "");
});

test("machines say how long ago they were cleaned, and the oldest comes first", () => {
  const last = lastCleanedDates([
    { machine: "m1", cleanedOn: "2026-12-25" }, { machine: "m2", cleanedOn: "2026-12-24" }, { machine: "m1", cleanedOn: "2026-12-18" },
  ]);
  assert.deepEqual(last, { m1: "2026-12-25", m2: "2026-12-24" });
  assert.deepEqual(oldestFirst([{ machine: "m1" }, { machine: "m2" }, { machine: "m3" }], last).map((e) => e.machine), ["m3", "m2", "m1"]);
  assert.equal(agoText("2026-12-25", last.m1), "Cleaned today");
  assert.equal(agoText("2026-12-26", last.m1), "Last cleaned 1 day ago");
  assert.equal(agoText("2027-01-04", last.m2), "Last cleaned 11 days ago");
  assert.equal(agoText("2026-12-26", last.m3), "No recent cleaning recorded");
});

test("the record link carries what is known", () => {
  assert.equal(
    recordLink("https://example.com", { machine: "m3", people: ["p&3", "p4"], cleanedOn: "2026-12-22" }),
    "https://example.com/?machine=m3&person=p%263&person=p4&cleaned_on=2026-12-22",
  );
  assert.equal(recordLink("https://example.com", { machine: "m3", people: [] }), "https://example.com/?machine=m3");
});

test("the edit link names the week and the machine", () => {
  assert.equal(editLink("https://example.com", "2026-12-21", "machine-4"), "https://example.com/edit?week=2026-12-21&machine=machine-4");
});

test("the people link points to its form", () => {
  assert.equal(peopleLink("https://example.com"), "https://example.com/people");
});

test("the plan link names the week", () => {
  assert.equal(planLink("https://example.com", "2026-12-28"), "https://example.com/plan?week=2026-12-28");
});

test("the page keeps its styles and scripts in one file", () => {
  // Separate files can be cached at different versions, which breaks the page.
  assert.doesNotMatch(page, /<script[^>]*\ssrc=|<link[^>]*rel="stylesheet"|\bimport\b[^;]*["']\.\.?\//);
});
