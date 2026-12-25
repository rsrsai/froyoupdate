// Run with: node --test recorder/test/recorder.test.mjs

import assert from "node:assert/strict";
import { test } from "node:test";
import recorder from "../src/index.mjs";
import { dateIn, isRealDate, weekOf } from "../src/record.mjs";
import { startFakeGitHub } from "./fake-github.mjs";

const CODE = "swirl-topping-cup";
const TODAY = dateIn("UTC", new Date());
const FILE = `data/cleanings/${weekOf(TODAY)}.json`;
const record = (machine, person, cleanedOn = TODAY) => ({ machine, person, cleanedOn });

async function setup(t, extraFiles = {}, extraEnv = {}) {
  const github = await startFakeGitHub({
    "data/machines.json": JSON.stringify({ machines: [{ id: "m1", name: "One" }, { id: "m2", name: "Two" }] }),
    "data/people.json": JSON.stringify({ people: [{ id: "p1", name: "Zoë" }, { id: "p2", name: "<b>Bo</b>" }] }),
    "data/rotation.json": JSON.stringify({ timezone: "UTC", startWeek: "2026-12-07" }),
    ...extraFiles,
  });
  t.after(() => github.close());
  const env = {
    REPO: "owner/repo",
    BRANCH: "main",
    GITHUB_API: github.url,
    GITHUB_TOKEN: "test-token",
    RECORD_CODE: CODE,
    LIMITER: { limit: async () => ({ success: true }) },
    ...extraEnv,
  };
  const send = async (init, query = "") => {
    const response = await recorder.fetch(new Request(`https://recorder.example/${query}`, init), env);
    return { status: response.status, html: await response.text() };
  };
  return {
    github: github.state,
    open: (query) => send({}, query),
    post: (fields = {}) =>
      send({
        method: "POST",
        body: new URLSearchParams({ machine: "m1", person: "p1", cleaned_on: TODAY, code: CODE, ...fields }),
      }),
    saved: () => JSON.parse(github.state.files.get(FILE)),
  };
}

test("the link prefills the form and its values are escaped", async (t) => {
  const { open } = await setup(t);
  const { status, html } = await open(`?machine=m2&person=p1&cleaned_on=${TODAY}`);
  assert.equal(status, 200);
  assert.match(html, /value="m2" selected/);
  assert.match(html, /value="p1" selected/);
  assert.ok(html.includes(`value="${TODAY}"`));
  assert.ok(!html.includes("<b>Bo"));
  const hostile = await open(`?machine=${encodeURIComponent('"><script>x')}&cleaned_on=${encodeURIComponent('"><script>x')}`);
  assert.ok(!hostile.html.includes("<script"));
});

test("saves one commit, not credited to the owner of the token", async (t) => {
  const { post, saved, github } = await setup(t);
  const { status, html } = await post();
  assert.equal(status, 200);
  assert.match(html, /One was cleaned by Zoë/);
  assert.deepEqual(saved(), { week: weekOf(TODAY), cleanings: [record("m1", "p1")] });
  assert.equal(github.commits.length, 1);
  assert.equal(github.commits[0].branch, "main");
  assert.equal(github.commits[0].author.name, "Froyo recorder");
});

test("a wrong or missing code saves nothing", async (t) => {
  const { post, github } = await setup(t);
  for (const code of ["", "wrong", `${CODE}x`, CODE.toUpperCase()]) {
    assert.equal((await post({ code })).status, 403);
  }
  assert.equal(github.commits.length, 0);
});

test("refuses unknown ids and bad dates", async (t) => {
  const { post, github } = await setup(t);
  const bad = [
    { machine: "nope" }, { machine: "../../x" }, { machine: "" }, { person: "nope" }, { person: "__proto__" },
    { cleaned_on: "" }, { cleaned_on: "2026-02-30" }, { cleaned_on: "../x" }, { cleaned_on: "2999-01-01" }, { cleaned_on: "2026-12-06" },
  ];
  for (const fields of bad) assert.equal((await post(fields)).status, 422, JSON.stringify(fields));
  assert.equal(github.commits.length, 0);
});

test("adds a second machine, and never overwrites a record", async (t) => {
  const { post, saved, github } = await setup(t);
  await post();
  await post({ machine: "m2" });
  assert.equal((await post()).status, 200, "the same record again is fine");
  assert.equal((await post({ person: "p2" })).status, 422);
  assert.equal(github.commits.length, 2);
  assert.deepEqual(saved().cleanings, [record("m1", "p1"), record("m2", "p1")]);
});

test("replaces a placeholder week", async (t) => {
  const placeholder = { placeholder: true, week: weekOf(TODAY), cleanings: [record("m1", "p2")] };
  const { post, saved } = await setup(t, { [FILE]: JSON.stringify(placeholder) });
  await post();
  assert.deepEqual(saved(), { week: weekOf(TODAY), cleanings: [record("m1", "p1")] });
});

test("keeps both records when two people save at once", async (t) => {
  const { post, saved, github } = await setup(t);
  // Someone else's record lands between our read and our write.
  github.beforeWrite = () =>
    github.files.set(FILE, JSON.stringify({ week: weekOf(TODAY), cleanings: [record("m2", "p2")] }));
  assert.equal((await post()).status, 200);
  assert.deepEqual(saved().cleanings, [record("m2", "p2"), record("m1", "p1")]);
});

test("never says Saved when GitHub refuses", async (t) => {
  const { post, github } = await setup(t);
  t.mock.method(console, "error", () => {});
  for (const status of [401, 403, 409, 500]) {
    github.writeStatus = status;
    const answer = await post();
    assert.equal(answer.status, 502);
    assert.ok(!answer.html.includes("<h1>Saved"));
  }
});

test("a visitor over the limit, or a missing setup, gets no form", async (t) => {
  t.mock.method(console, "error", () => {});
  const limited = await setup(t, {}, { LIMITER: { limit: async () => ({ success: false }) } });
  assert.equal((await limited.post()).status, 429);
  for (const env of [{ RECORD_CODE: "short" }, { RECORD_CODE: undefined }, { GITHUB_TOKEN: "" }]) {
    assert.equal((await (await setup(t, {}, env)).post({ code: env.RECORD_CODE ?? "" })).status, 500);
  }
});

test("dates follow the timezone, and weeks start on Monday", () => {
  const moment = new Date("2026-12-20T20:00:00Z");
  assert.equal(dateIn("UTC", moment), "2026-12-20");
  assert.equal(dateIn("Asia/Kolkata", moment), "2026-12-21");
  assert.equal(weekOf("2026-12-27"), "2026-12-21");
  assert.equal(weekOf("2027-01-01"), "2026-12-28");
  assert.equal(isRealDate("2026-13-01"), false);
});
