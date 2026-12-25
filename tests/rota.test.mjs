// Run with: node --test tests/rota.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { addDays, mondayOf, planFor, recordLink, todayIn } from "../assets/rota.js";

const rotation = {
  startWeek: "2026-12-07",
  machineOrder: ["m1", "m2", "m3"],
  personOrder: ["p1", "p2", "p3", "p4"],
};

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

test("the rotation matches the table in the README and wraps", () => {
  assert.deepEqual(planFor("2026-12-07", rotation), { machine: "m1", person: "p1" });
  assert.deepEqual(planFor("2026-12-21", rotation), { machine: "m3", person: "p3" });
  assert.deepEqual(planFor("2026-12-28", rotation), { machine: "m1", person: "p4" });
});

test("there is no plan before the start or with an empty list", () => {
  assert.equal(planFor("2026-11-30", rotation), null);
  assert.equal(planFor("2026-12-21", { ...rotation, personOrder: [] }), null);
});

test("the record link encodes its values", () => {
  const url = new URL(recordLink("https://github.com/o/r", {
    machine: "m3", machineName: "Left & right", person: "p3", cleanedOn: "2026-12-22",
  }));
  assert.equal(url.searchParams.get("title"), "Cleaned: Left & right");
  assert.equal(url.searchParams.get("person"), "p3");
  assert.equal(url.searchParams.get("cleaned_on"), "2026-12-22");
});

test("an unknown date is left out of the record link", () => {
  const url = new URL(recordLink("https://github.com/o/r", { machine: "m3", machineName: "M", person: "p3" }));
  assert.equal(url.searchParams.has("cleaned_on"), false);
});
