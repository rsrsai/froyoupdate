// Run with: node --test recorder/test/recorder.test.mjs

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { after, test } from "node:test";
import recorder from "../src/index.mjs";
import { addDays, dateIn, isRealDate, weekOf } from "../src/record.mjs";
import { startFakeAccess } from "./fake-access.mjs";
import { startFakeCloudflare } from "./fake-cloudflare.mjs";
import { startFakeGitHub } from "./fake-github.mjs";

const access = await startFakeAccess();
after(() => access.close());
const SITE = "https://recorder.example";
const ADMIN = "admin@example.com";
const USER = "user@example.com";
const TODAY = dateIn("UTC", new Date());
const NEXT = addDays(weekOf(TODAY), 7);
const FILE = `data/cleanings/${weekOf(TODAY)}.json`;
const TIMES = { startedAt: "09:00", endedAt: "09:30" };
const record = (machine, people, cleanedOn = TODAY) => ({ machine, people: [people].flat(), cleanedOn, ...TIMES });
/** A record from before times were kept. */
const untimed = (machine, people, cleanedOn = TODAY) => ({ machine, people: [people].flat(), cleanedOn });

/** Form fields, where a list stands for several boxes ticked with the same name. */
const encode = (fields) =>
  new URLSearchParams(Object.entries(fields).flatMap(([name, value]) => [value].flat().map((v) => [name, v])));

async function setup(t, extraFiles = {}, extraEnv = {}) {
  const github = await startFakeGitHub({
    "data/machines.json": JSON.stringify({ machines: [{ id: "m1", name: "One" }, { id: "m2", name: "Two" }] }),
    "data/people.json": JSON.stringify({ people: [{ id: "p1", name: "Zoë" }, { id: "p2", name: "<b>Bo</b>" }] }),
    "data/schedule.json": JSON.stringify({ timezone: "UTC", weeks: { [NEXT]: [{ machine: "m1" }], [weekOf(TODAY)]: [] } }),
    ...extraFiles,
  });
  t.after(() => github.close());
  const env = {
    REPO: "owner/repo",
    BRANCH: "main",
    GITHUB_API: github.url,
    GITHUB_TOKEN: "test-token",
    ADMIN_EMAILS: ADMIN,
    ACCESS_TEAM: access.team,
    ACCESS_AUD: access.aud,
    LIMITER: { limit: async () => ({ success: true }) },
    ...extraEnv,
  };
  /** Signed in as the admin, unless told otherwise. Null is a visitor that Cloudflare Access didn't sign in. */
  const send = async ({ as = ADMIN, token, origin = SITE, ...init }, path = "") => {
    const headers = init.method === "POST" && origin ? { Origin: origin } : {};
    if (token || as !== null) headers["Cf-Access-Jwt-Assertion"] = token ?? (await access.token(as));
    const response = await recorder.fetch(new Request(`${SITE}/${path}`, { headers, ...init }), env);
    return { status: response.status, html: await response.text() };
  };
  return {
    env,
    github: github.state,
    open: (query, who = {}) => send(who, query),
    post: (fields = {}, who = {}) =>
      send({
        ...who,
        method: "POST",
        body: encode({ machine: "m1", person: "p1", cleaned_on: TODAY, started_at: "09:00", ended_at: "09:30", ...fields }),
      }),
    plan: (fields = {}, who = {}) =>
      send(
        {
          ...who,
          method: "POST",
          body: encode({ week: NEXT, shown: "m1 m2", machine: "m1", "who:m1": "p1", ...fields }),
        },
        "plan",
      ),
    edit: (original, fields = {}, who = {}) =>
      send(
        {
          ...who,
          method: "POST",
          body: encode({
            original: JSON.stringify(original),
            machine: original.machine,
            person: original.people ?? original.person,
            cleaned_on: original.cleanedOn,
            started_at: original.startedAt ?? "",
            ended_at: original.endedAt ?? "",
            action: "save",
            ...fields,
          }),
        },
        "edit",
      ),
    people: (fields = {}, who = {}) =>
      send({ ...who, method: "POST", body: new URLSearchParams(fields) }, "people"),
    fill: () => recorder.scheduled({}, env),
    names: () => JSON.parse(github.state.files.get("data/people.json")),
    schedule: () => JSON.parse(github.state.files.get("data/schedule.json")),
    saved: () => JSON.parse(github.state.files.get(FILE)),
  };
}

test("the link prefills the form and its values are escaped", async (t) => {
  const { open } = await setup(t);
  const { status, html } = await open(`?machine=m2&person=p1&cleaned_on=${TODAY}`);
  assert.equal(status, 200);
  assert.match(html, /value="m2" selected/);
  assert.match(html, /value="p1" checked/);
  assert.doesNotMatch(html, /value="p2" checked/);
  assert.match((await open("?person=p1&person=p2")).html, /value="p1" checked.*value="p2" checked/);
  assert.ok(html.includes(`value="${TODAY}"`));
  assert.ok(!html.includes("<b>Bo"));
  const hostile = await open(`?machine=${encodeURIComponent('"><script>x')}&cleaned_on=${encodeURIComponent('"><script>x')}`);
  assert.ok(!hostile.html.includes("<script>"));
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

test("someone who isn't signed in sees and saves nothing", async (t) => {
  const { open, post, plan, edit, people, github } = await setup(t, weekWith(OLD));
  for (const as of [null, "", "  "]) {
    const who = { as };
    const answers = [
      ...(await Promise.all(["", "plan", "edit", "people", "nothing"].map((path) => open(path, who)))),
      await post({}, who), await plan({}, who), await edit(OLD, { action: "remove" }, who), await people({ added: "RB" }, who),
    ];
    for (const { status, html } of answers) {
      assert.equal(status, 403);
      assert.ok(!html.includes("<form") && !html.includes("Zoë") && !html.includes("Signed in as"));
    }
  }
  assert.equal(github.commits.length, 0);
});

test("a user can record, but only the admin can plan, edit and change people", async (t) => {
  const { open, post, plan, edit, people, github } = await setup(t, weekWith(OLD));
  const who = { as: USER };
  for (const path of ["plan", "edit", "people", `edit?week=${weekOf(TODAY)}&machine=m1`]) {
    const { status, html } = await open(path, who);
    assert.equal(status, 403, path);
    assert.ok(!html.includes("<form"));
  }
  for (const answer of [await plan({}, who), await edit(OLD, { action: "remove" }, who), await people({ added: "RB" }, who)]) {
    assert.equal(answer.status, 403);
  }
  assert.equal(github.commits.length, 0);
  assert.equal((await post({ machine: "m2" }, who)).status, 200);
  assert.equal(github.commits.length, 1);
  const { html } = await open("", who);
  assert.ok(html.includes("Signed in.") && !html.includes("@") && html.includes('href="/cdn-cgi/access/logout"'));
  assert.doesNotMatch(html, /href="\/(plan|edit|people)"/);
});

test("the admin is matched by the whole address, in any case, and can be several people", async (t) => {
  const { open } = await setup(t, {}, { ADMIN_EMAILS: `Second@Example.com, ${ADMIN}` });
  for (const as of [ADMIN, ADMIN.toUpperCase(), "second@example.com"]) assert.equal((await open("plan", { as })).status, 200, as);
  for (const as of [`x${ADMIN}`, `${ADMIN}.evil.example`, "example.com", ","]) assert.equal((await open("plan", { as })).status, 403, as);
});

test("only a token that Cloudflare Access signed for this service counts", async (t) => {
  const { open, post, github } = await setup(t);
  const past = Math.floor(Date.now() / 1000) - 3600;
  const good = await access.token(ADMIN);
  const [head, , tail] = good.split(".");
  const payload = (part) => Buffer.from(JSON.stringify(part)).toString("base64url");
  const bad = {
    expired: await access.token(ADMIN, { exp: past }),
    "never expires": await access.token(ADMIN, { exp: undefined }),
    "not valid yet": await access.token(ADMIN, { nbf: past + 7200 }),
    "another application": await access.token(ADMIN, { aud: ["other"] }),
    "no application": await access.token(ADMIN, { aud: undefined }),
    "another team": await access.token(ADMIN, { iss: "https://other.cloudflareaccess.com" }),
    "no email": await access.token(undefined),
    "unknown key": await access.token(ADMIN, {}, { kid: "nope" }),
    unsigned: `${payload({ alg: "none" })}.${good.split(".")[1]}.`,
    "changed after signing": `${head}.${payload({ iss: access.team, aud: [access.aud], email: ADMIN, exp: past + 7200 })}.${tail}`,
    nonsense: "a.b",
  };
  for (const [name, token] of Object.entries(bad)) {
    assert.equal((await open("plan", { token })).status, 403, name);
    assert.equal((await post({}, { token })).status, 403, name);
  }
  assert.equal(github.commits.length, 0);
  assert.equal((await open("plan", { token: good })).status, 200);
});

test("a new signing key is picked up", async (t) => {
  const { open } = await setup(t);
  assert.equal((await open("plan")).status, 200);
  await access.addKey("second");
  assert.equal((await open("plan", { token: await access.token(ADMIN, {}, {}, "second") })).status, 200);
});

test("without the sign-in settings nobody gets in", async (t) => {
  for (const name of ["ACCESS_TEAM", "ACCESS_AUD"]) {
    const { open, post, github } = await setup(t, {}, { [name]: "" });
    const { status, html } = await open("plan");
    assert.equal(status, 500);
    assert.ok(html.includes(`${name} is missing`));
    assert.equal((await post()).status, 500);
    assert.equal(github.commits.length, 0);
  }
});

test("a form sent from another site saves nothing", async (t) => {
  const { post, plan, github } = await setup(t);
  for (const origin of ["https://evil.example", "null", null, `${SITE}.evil.example`]) {
    assert.equal((await post({}, { origin })).status, 403, String(origin));
    assert.equal((await plan({}, { origin })).status, 403, String(origin));
  }
  assert.equal(github.commits.length, 0);
});

test("no email address reaches the public repository", async (t) => {
  const { post, plan, github } = await setup(t);
  await post({}, { as: USER });
  await plan();
  assert.equal(github.commits.length, 2);
  assert.ok(!JSON.stringify([...github.files, ...github.commits]).includes("@example.com"));
});

test("refuses unknown ids and bad dates", async (t) => {
  const { post, github } = await setup(t);
  const bad = [
    { machine: "nope" }, { machine: "../../x" }, { machine: "" }, { person: "nope" }, { person: "__proto__" }, { person: [] }, { person: ["p1", "nope"] },
    { cleaned_on: "" }, { cleaned_on: "2026-02-30" }, { cleaned_on: "../x" }, { cleaned_on: "2999-01-01" }, { cleaned_on: addDays(TODAY, -91) },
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
  const noToken = await (await setup(t, {}, { GITHUB_TOKEN: "" })).post();
  assert.equal(noToken.status, 500);
  assert.match(noToken.html, /GITHUB_TOKEN is missing/);
  const noAdmin = await setup(t, {}, { ADMIN_EMAILS: undefined });
  assert.match((await noAdmin.plan()).html, /ADMIN_EMAILS is missing/);
  assert.equal((await noAdmin.post()).status, 200, "recording works before an admin is set");
});

test("the plan form shows the saved plan and links to nearby weeks", async (t) => {
  const { open } = await setup(t);
  const { status, html } = await open(`plan?week=${NEXT}`);
  assert.equal(status, 200);
  assert.match(html, /name="machine" value="m1" checked/);
  assert.match(html, /name="machine" value="m2">/);
  assert.doesNotMatch(html, /value="p1" checked/);
  assert.ok(html.includes(`/plan?week=${addDays(NEXT, 7)}`));
  assert.ok((await open("plan")).html.includes(`name="week" value="${weekOf(TODAY)}"`));
  assert.ok(!(await open("plan")).html.includes("Earlier week"));
  for (const week of [addDays(weekOf(TODAY), -7), "2999-01-07"]) assert.equal((await open(`plan?week=${week}`)).status, 400);
});

test("the plan form offers every week, starting with this one", async (t) => {
  const { open } = await setup(t);
  const { html } = await open(`plan?week=${NEXT}`);
  assert.match(html, new RegExp(`<option value="${weekOf(TODAY)}">This week, [^<(]*</option>`));
  assert.match(html, new RegExp(`<option value="${NEXT}" selected>Next week, [^<]* \\(planned\\)</option>`));
  const weeks = [...html.matchAll(/<option value="(\d{4}-\d\d-\d\d)"/g)].map((m) => m[1]);
  assert.equal(weeks.length, 54);
  assert.equal((await open(`plan?week=${weeks.at(-1)}`)).status, 200);
});

test("saving a plan replaces only that week and keeps the weeks in order", async (t) => {
  const { plan, schedule, github } = await setup(t);
  const later = addDays(NEXT, 7);
  assert.equal((await plan({ week: later, machine: ["m1", "m2"], "who:m1": ["p1", "p2"], "who:m2": "p2" })).status, 200);
  assert.deepEqual(schedule(), {
    timezone: "UTC",
    weeks: { [weekOf(TODAY)]: [], [NEXT]: [{ machine: "m1" }], [later]: [{ machine: "m1", people: ["p1", "p2"] }, { machine: "m2", people: ["p2"] }] },
  });
  assert.deepEqual(Object.keys(schedule().weeks), [weekOf(TODAY), NEXT, later]);
  await plan({ week: later, machine: [] });
  assert.deepEqual(schedule().weeks[later], []);
  await plan({ week: later, machine: [] });
  assert.equal(github.commits.length, 2, "saving the same plan again makes no commit");
});

test("machines already cleaned that week are not offered, and keep their plan", async (t) => {
  const week = weekOf(TODAY);
  const { open, plan, post, schedule } = await setup(t);
  await plan({ week, machine: ["m1", "m2"], "who:m2": "p1" });
  await post();
  const { html } = await open(`plan?week=${week}`);
  assert.match(html, /Already cleaned: One\./);
  assert.ok(!html.includes('value="m1"') && html.includes('name="shown" value="m2"'));
  assert.ok((await open(`plan?week=${NEXT}`)).html.includes('value="m1"'), "other weeks still offer it");

  assert.match((await plan({ week, shown: "m2", machine: "m2", "who:m2": "p2" })).html, /Plan saved/);
  const kept = { machine: "m1", people: ["p1"] };
  assert.deepEqual(schedule().weeks[week], [kept, { machine: "m2", people: ["p2"] }]);
  assert.match((await plan({ week, shown: "m2", machine: [] })).html, /No other machines are planned/);
  assert.deepEqual(schedule().weeks[week], [kept]);

  await post({ machine: "m2" });
  const done = (await open(`plan?week=${week}`)).html;
  assert.ok(done.includes("nothing left to plan") && !done.includes("Save plan"));
});

test("next week fills itself in, cleaned longest ago first, until someone changes it", async (t) => {
  const week = weekOf(TODAY);
  const ago = (days) => addDays(week, -days);
  const file = (day, ...cleanings) => [`data/cleanings/${weekOf(day)}.json`, JSON.stringify({ week: weekOf(day), cleanings })];
  const { github, schedule, post, plan, open, edit, saved, fill } = await setup(t, Object.fromEntries([
    ["data/machines.json", JSON.stringify({ machines: ["m1", "m2", "m3", "m4"].map((id) => ({ id, name: id })) })],
    ["data/people.json", JSON.stringify({ people: [{ id: "p1", name: "A" }, { id: "p2", name: "B" }, { id: "p3", name: "C", hidden: true }] })],
    ["data/schedule.json", JSON.stringify({ timezone: "UTC", weeks: { [week]: ["m1", "m4", "m2"].map((machine) => ({ machine, people: ["p1"] })), [NEXT]: [] } })],
    file(ago(7), untimed("m1", "p2", ago(7)), untimed("m2", ["p2", "p3"], ago(6))),
    file(ago(14), untimed("m1", "p1", ago(14)), untimed("m3", "p3", ago(14))),
  ]));
  await fill();
  // As many machines as this week, and nobody chosen for them. m4 was never cleaned.
  const filled = [{ machine: "m4" }, { machine: "m3" }, { machine: "m1" }];
  assert.deepEqual(schedule().weeks[NEXT], filled);
  assert.deepEqual(schedule().chosenBy, { [NEXT]: "auto" });
  const commits = github.commits.length;
  await fill();
  assert.equal(github.commits.length, commits, "nothing new to fill in");

  await post({ machine: "m4", person: "p2" });
  assert.deepEqual(schedule().weeks[NEXT].map((turn) => turn.machine), ["m3", "m1", "m2"], "updated after a cleaning");
  const { html } = await open(`plan?week=${NEXT}`);
  assert.deepEqual([...html.matchAll(/name="machine" value="(m\d)"/g)].map((m) => m[1]), ["m3", "m1", "m2", "m4"]);
  assert.match(html, /Cleaned \d+ days ago/);
  assert.match((await open("")).html, /<option value="m1">m1 \(Cleaned \d+ days ago\)<.*>m4 \(Cleaned today\)</s);
  assert.match(html, /Cleaned today/);

  const shown = "m1 m2 m3 m4";
  assert.equal((await plan({ shown, machine: "m2", "who:m2": "p1" })).status, 200);
  assert.equal(schedule().chosenBy, undefined);
  await edit(saved().cleanings[0], { action: "remove" });
  await fill();
  assert.deepEqual(schedule().weeks[NEXT], [{ machine: "m2", people: ["p1"] }], "a plan chosen by hand stays");
  await plan({ shown, machine: [] });
  await fill();
  assert.deepEqual(schedule().weeks[NEXT], [], "a cleared week stays empty");

  const before = github.commits.length;
  const suggested = (await open(`plan?week=${NEXT}&fill=1`)).html;
  assert.match(suggested, /not saved yet/);
  assert.match(suggested, /value="m4" checked/);
  assert.equal(github.commits.length, before);
});

test("choosing who cleans in an automatic plan keeps it from changing later", async (t) => {
  const { plan, schedule, fill } = await setup(t, {
    "data/schedule.json": JSON.stringify({ timezone: "UTC", weeks: { [weekOf(TODAY)]: [{ machine: "m1", people: ["p1"] }] } }),
  });
  await fill();
  assert.equal(schedule().chosenBy[NEXT], "auto");
  assert.match((await plan({ "who:m1": [] })).html, /Still to fill in: who cleans One\./);
  assert.equal((await plan()).status, 200);
  assert.deepEqual(schedule().weeks[NEXT], [{ machine: "m1", people: ["p1"] }]);
  assert.equal(schedule().chosenBy, undefined);
});

test("a cleaning is saved even if next week can't be filled in", async (t) => {
  const { post, saved } = await setup(t, {
    "data/schedule.json": JSON.stringify({ timezone: "UTC", weeks: {} }), "data/cleanings/2020-01-06.json": "broken",
  });
  assert.match((await post()).html, /<h1>Saved/);
  assert.equal(saved().cleanings.length, 1);
});

test("refuses bad plans", async (t) => {
  const { plan, github } = await setup(t);
  const bad = [
    { week: addDays(NEXT, 1) }, { week: addDays(weekOf(TODAY), -7) }, { week: "2999-01-07" }, { week: "__proto__" }, { week: "" },
    { machine: "nope" }, { "who:m1": "nope" }, { shown: "m2" }, { shown: [] },
  ];
  for (const fields of bad) assert.equal((await plan(fields)).status, 422, JSON.stringify(fields));
  assert.equal(github.commits.length, 0);
});

test("a plan keeps another week that was planned at the same moment", async (t) => {
  const { plan, schedule, github } = await setup(t);
  const other = { timezone: "UTC", weeks: { [weekOf(TODAY)]: [{ machine: "m2" }] } };
  github.beforeWrite = () => github.files.set("data/schedule.json", JSON.stringify(other));
  assert.equal((await plan()).status, 200);
  assert.deepEqual(schedule().weeks, { ...other.weeks, [NEXT]: [{ machine: "m1", people: ["p1"] }] });
});

test("every page leads back to the cleaning page", async (t) => {
  const { open, post, plan } = await setup(t);
  const pages = [await open(""), await open("plan"), await post(), await plan(), await post({}, { as: null }), await open("nothing")];
  for (const { html } of pages) assert.match(html, /<a href="https:\/\/froyocrew\.com\/">/);
});

test("the old address leads to the same page at the new one, but still saves an open form", async (t) => {
  const { env, github } = await setup(t, {}, { OLD_HOST: "old.example", FORMS_ADDRESS: SITE });
  const visit = async (address, init = {}) => {
    const headers = { "Cf-Access-Jwt-Assertion": await access.token(ADMIN), ...init.headers };
    return recorder.fetch(new Request(address, { ...init, headers }), env);
  };
  const moved = await visit("https://old.example/plan?week=2026-12-28");
  assert.equal(moved.status, 302);
  assert.equal(moved.headers.get("Location"), `${SITE}/plan?week=2026-12-28`);
  assert.equal((await visit("https://old.example//evil.example")).headers.get("Location"), `${SITE}//evil.example`);
  assert.equal((await visit(`${SITE}/plan`)).status, 200);

  const body = encode({ machine: "m1", person: "p1", cleaned_on: TODAY, started_at: "09:00", ended_at: "09:30" });
  const saved = await visit("https://old.example/", { method: "POST", body, headers: { Origin: "https://old.example" } });
  assert.equal(saved.status, 200);
  assert.equal(github.commits.length, 1);
});

test("the main page's data is read live, without a sign-in, and nothing else is", async (t) => {
  const raw = [];
  const publicCopy = createServer((request, response) => {
    raw.push(request.url);
    response.end('{"from":"public copy"}');
  });
  await new Promise((resolve) => publicCopy.listen(0, "127.0.0.1", resolve));
  t.after(() => publicCopy.close());
  const kept = new Map();
  globalThis.caches = {
    default: {
      match: async (key) => kept.get(key)?.clone(),
      put: async (key, response) => void kept.set(key, response),
      delete: async (key) => kept.delete(key),
    },
  };
  t.after(() => delete globalThis.caches);
  const { env, post, github } = await setup(t, {}, {
    PAGE_HOST: "page.example",
    GITHUB_RAW: `http://127.0.0.1:${publicCopy.address().port}`,
  });
  const get = (path, init) => recorder.fetch(new Request(`https://page.example${path}`, init), env);

  assert.equal((await (await get("/data/machines.json")).json()).machines.length, 2);
  assert.equal((await get(`/${FILE}`)).status, 404);
  assert.equal((await post()).status, 200);
  assert.deepEqual((await (await get(`/${FILE}`)).json()).cleanings, [record("m1", "p1")], "a save shows at once");

  github.files.set("data/secret.json", "{}");
  for (const path of ["/", "/plan", "/people", "/data/secret.json", "/data/cleanings/2026-12-22.json", "/data/../wrangler.toml"]) {
    assert.equal((await get(path)).status, 404, path);
  }
  assert.equal((await get("/data/people.json", { method: "POST", body: "x" })).status, 405);

  kept.clear();
  assert.deepEqual(raw, []);
  env.GITHUB_TOKEN = "expired";
  assert.deepEqual(await (await get("/data/people.json")).json(), { from: "public copy" });
  assert.deepEqual(raw, ["/owner/repo/main/data/people.json"]);
});

const PLACEHOLDERS = {
  "data/people.json": JSON.stringify({
    placeholder: true,
    people: [{ id: "person-1", name: "Placeholder Person 1", github: "x" }, { id: "person-2", name: "Placeholder Person 2" }],
  }),
};

test("initials replace placeholders, keep the id, and new people get a new id", async (t) => {
  const { people, names, open } = await setup(t, PLACEHOLDERS);
  assert.equal((await people({ "name:person-1": "RB" })).status, 200);
  assert.equal(names().placeholder, true, "one placeholder is still offered");
  await people({ "name:person-2": "", added: "J. K" });
  assert.deepEqual(names(), {
    people: [
      { id: "person-1", name: "RB", github: "x" },
      { id: "person-2", name: "Placeholder Person 2", hidden: true },
      { id: "person-3", name: "J. K" },
    ],
  });
  for (const path of ["", "plan", "people"]) {
    const { html } = await open(path);
    assert.ok(html.includes("RB") && !html.includes("Placeholder Person 2"), path);
  }
});

test("a plan keeps someone who is no longer offered", async (t) => {
  const { people, open } = await setup(t, {
    ...PLACEHOLDERS,
    "data/schedule.json": JSON.stringify({ timezone: "UTC", weeks: { [NEXT]: [{ machine: "m1", person: "person-2" }] } }),
  });
  await people({ "name:person-2": "" });
  assert.match((await open(`plan?week=${NEXT}`)).html, /value="person-2" checked/);
});

test("refuses bad names", async (t) => {
  const { people, github, post } = await setup(t, PLACEHOLDERS);
  const bad = ["a@b.co", "555 123 4567", "A 555-1234", "<b>x</b>", "x".repeat(21), "...", "12"];
  for (const name of bad) {
    assert.equal((await people({ added: name })).status, 422, name);
    assert.equal((await post({ person: [], new_person: name })).status, 422, name);
  }
  assert.equal((await people({ "name:person-1": "RB", "name:person-2": "rb" })).status, 422);
  assert.equal(github.commits.length, 0);
});

test("recording with typed initials adds the person once, next to those ticked", async (t) => {
  const { post, saved, names, github } = await setup(t, PLACEHOLDERS);
  assert.match((await post({ person: "person-1", new_person: "RB" })).html, /by Placeholder Person 1 and RB/);
  assert.equal((await post({ machine: "m2", person: [], new_person: "rb" })).status, 200);
  assert.deepEqual(saved().cleanings, [record("m1", ["person-1", "person-3"]), record("m2", "person-3")]);
  assert.equal(names().people.length, 3);
  assert.equal(github.commits.length, 3);
  // A cleaning that can't be saved doesn't leave a new person behind.
  assert.equal((await post({ person: [], new_person: "ZZ" })).status, 422);
  assert.equal((await post({ person: [], new_person: "ZZ", machine: "nope" })).status, 422);
  assert.equal(names().people.length, 3);
});

test("several people can share a cleaning", async (t) => {
  const { post, saved } = await setup(t);
  assert.match((await post({ person: ["p1", "p2", "p1"] })).html, /cleaned by Zoë and &#60;b/);
  assert.deepEqual(saved().cleanings, [record("m1", ["p1", "p2"])]);
  assert.equal((await post({ person: ["p2", "p1"] })).status, 200, "the same people in another order");
});

const OLD = { machine: "m1", person: "p1", cleanedOn: TODAY };
const weekWith = (...cleanings) => ({ [FILE]: JSON.stringify({ week: weekOf(TODAY), cleanings }) });

test("a record in the old format can be opened and corrected, and others stay as they are", async (t) => {
  const other = { machine: "m2", person: "p2", cleanedOn: TODAY };
  const { open, edit, saved, github } = await setup(t, weekWith(OLD, other));
  const page = await open(`edit?week=${weekOf(TODAY)}&machine=m1`);
  assert.equal(page.status, 200);
  assert.match(page.html, /value="p1" checked/);
  assert.equal((await edit(OLD)).status, 200);
  assert.equal(github.commits.length, 0, "nothing changed");
  assert.equal((await edit(OLD, { person: ["p1", "p2"] })).status, 200);
  assert.deepEqual(saved().cleanings, [untimed("m1", ["p1", "p2"]), other]);
});

test("a cleaning can have a start and end time, which can be corrected", async (t) => {
  const { post, edit, open, saved, github } = await setup(t);
  assert.match((await post({ started_at: "09:05", ended_at: "13:30:00" })).html, /, 9:05\sAM to 1:30\sPM\./);
  const times = { ...record("m1", "p1"), startedAt: "09:05", endedAt: "13:30" };
  assert.deepEqual(saved().cleanings, [times]);
  assert.match((await open(`edit?week=${weekOf(TODAY)}&machine=m1`)).html, /name="started_at"[^>]*value="09:05"/);
  assert.equal((await edit(record("m1", "p1"))).status, 422, "opened before the times were changed");
  const corrected = { ...times, startedAt: "23:40", endedAt: "00:20" };
  assert.equal((await edit(times, { started_at: "23:40", ended_at: "00:20" })).status, 200, "past midnight");
  assert.deepEqual(saved().cleanings, [corrected]);

  const commits = github.commits.length;
  for (const [started_at, ended_at] of [["14:00", "13:50"], ["14:00", "02:30"], ["25:00", "09:00"], ["09:00", "9:5"], ["x", "y"], ["", ""], ["", "09:00"]]) {
    assert.equal((await edit(corrected, { started_at, ended_at })).status, 422, `${started_at} ${ended_at}`);
  }
  assert.equal(github.commits.length, commits);
});

test("the forms say everything that is still missing, and keep what was filled in", async (t) => {
  const { post, plan, edit, open, github, saved } = await setup(t, weekWith(OLD));
  const empty = await post({ machine: "", person: [], cleaned_on: "", started_at: "", ended_at: "" });
  assert.equal(empty.status, 422);
  assert.match(empty.html, /Still to fill in: the machine, who cleaned it, the date, the start time, the end time\./);
  const one = await post({ machine: "m2", ended_at: "" });
  assert.match(one.html, /Still to fill in: the end time\./);
  assert.match(one.html, /value="m2" selected/);
  assert.match(one.html, /name="started_at"[^>]* required value="09:00"/);
  assert.match((await plan({ "who:m1": [] })).html, /Still to fill in: who cleans One\./);
  assert.match((await plan({ week: addDays(NEXT, 7), machine: [] })).html, /Tick at least one machine\./);
  assert.equal(github.commits.length, 0);

  // OLD is from before times were kept, so it can stay without them, but not with only one.
  assert.doesNotMatch((await open(`edit?week=${weekOf(TODAY)}&machine=m1`)).html, /name="started_at"[^>]* required/);
  assert.match((await edit(OLD, { started_at: "09:00" })).html, /Still to fill in: the end time\./);
  assert.equal((await edit(OLD, { person: "p2" })).status, 200);
  assert.deepEqual(saved().cleanings, [untimed("m1", "p2")]);
});

test("every form has the same tabs, with its own marked", async (t) => {
  const { open, post, edit } = await setup(t);
  const current = (html) => [...html.matchAll(/<a href="([^"]*)" aria-current="page">/g)].map((m) => m[1]);
  for (const path of ["", "plan", "edit", "people"]) {
    const { html } = await open(path);
    for (const tab of ["/", "/plan", "/edit", "/people"]) assert.ok(html.includes(`<a href="${tab}"`), `${path}: ${tab}`);
    assert.deepEqual(current(html), [`/${path}`]);
  }
  assert.deepEqual(current((await post()).html), ["/"]);
  assert.deepEqual(current((await edit(record("m1", "p1"), { action: "remove" })).html), ["/edit"]);
  assert.deepEqual(current((await open("nothing")).html), []);
});

test("the edit tab lists saved cleanings, newest first, a few weeks at a time", async (t) => {
  assert.match((await (await setup(t)).open("edit")).html, /no saved cleanings/);
  const mondays = Array.from({ length: 12 }, (_, i) => addDays(weekOf(TODAY), -7 * i));
  const files = mondays.map((week, i) => [
    `data/cleanings/${week}.json`,
    JSON.stringify({ week, ...(i === 1 && { placeholder: true }), cleanings: [record("m1", ["p1", "p2"], week)] }),
  ]);
  const { open } = await setup(t, Object.fromEntries(files));
  const listed = (html) => [...html.matchAll(/\/edit\?week=([\d-]+)&#38;machine=m1/g)].map((m) => m[1]);
  const first = (await open("edit")).html;
  assert.deepEqual(listed(first), [mondays[0], ...mondays.slice(2, 10)]);
  assert.match(first, /One, cleaned by Zoë and &#60;b&#62;Bo/);
  const older = first.match(/\/(edit\?before=[\d-]+)/)[1];
  const second = (await open(older)).html;
  assert.deepEqual(listed(second), mondays.slice(10));
  assert.ok(!second.includes("Older cleanings"));
  assert.equal((await open(`edit?week=${mondays[0]}&machine=m1`)).status, 200);
});

test("a record can be removed, and recorded again", async (t) => {
  const { edit, saved, post, open } = await setup(t, weekWith(OLD));
  assert.match((await edit(OLD, { action: "remove" })).html, /<h1>Removed/);
  assert.deepEqual(saved().cleanings, []);
  assert.equal((await open(`edit?week=${weekOf(TODAY)}&machine=m1`)).status, 404);
  assert.equal((await post()).status, 200);
});

test("a corrected date can move a record to another week", async (t) => {
  const { edit, saved, github } = await setup(t, weekWith(OLD));
  const earlier = addDays(TODAY, -7);
  assert.equal((await edit(OLD, { cleaned_on: earlier })).status, 200);
  assert.deepEqual(saved().cleanings, []);
  const moved = JSON.parse(github.files.get(`data/cleanings/${weekOf(earlier)}.json`));
  assert.deepEqual(moved, { week: weekOf(earlier), cleanings: [untimed("m1", "p1", earlier)] });
});

test("an edit is refused if it clashes or is out of date", async (t) => {
  const { edit, github, names } = await setup(t, weekWith(OLD, { machine: "m2", person: "p2", cleanedOn: TODAY }));
  const people = names().people.length;
  assert.equal((await edit(OLD, { machine: "m2", new_person: "ZZ" })).status, 422);
  assert.match((await edit({ ...OLD, person: "p2" }, { action: "remove" })).html, /changed in the meantime/);
  assert.equal((await edit(OLD, { person: [] })).status, 422);
  assert.equal((await edit(OLD, { cleaned_on: addDays(TODAY, -91) })).status, 422);
  for (const original of ["", "null", "{}", '{"machine":"m1","people":"p1","cleanedOn":"../x"}']) {
    assert.equal((await edit(OLD, { original })).status, 400, original);
  }
  assert.equal(github.commits.length, 0);
  assert.equal(names().people.length, people);
});

test("a record older than the limit can be corrected if its date stays", async (t) => {
  const day = addDays(TODAY, -200);
  const file = `data/cleanings/${weekOf(day)}.json`;
  const old = { ...OLD, cleanedOn: day };
  const { edit, github } = await setup(t, { [file]: JSON.stringify({ week: weekOf(day), cleanings: [old] }) });
  assert.equal((await edit(old, { person: "p2" })).status, 200);
  assert.deepEqual(JSON.parse(github.files.get(file)).cleanings, [untimed("m1", "p2", day)]);
});

test("dates follow the timezone, and weeks start on Monday", () => {
  const moment = new Date("2026-12-20T20:00:00Z");
  assert.equal(dateIn("UTC", moment), "2026-12-20");
  assert.equal(dateIn("Asia/Kolkata", moment), "2026-12-21");
  assert.equal(weekOf("2026-12-27"), "2026-12-21");
  assert.equal(weekOf("2027-01-01"), "2026-12-28");
  assert.equal(isRealDate("2026-13-01"), false);
});

/** The People page with a working allow list. Submits what the page shows, with some fields changed. */
async function setupAccess(t, options = {}) {
  const cloudflare = await startFakeCloudflare({ emails: [ADMIN, USER], aud: access.aud, ...options });
  t.after(() => cloudflare.close());
  const site = await setup(t, {}, { ...cloudflare.env, CLOUDFLARE_API: cloudflare.url });
  const submit = async (changes = {}, who = {}) => {
    const { html } = await site.open("people");
    const fields = [...html.matchAll(/<input type="?(?:hidden|email)"? name="([^"]+)"[^>]*value="([^"]*)"|<input name="([^"]+)"[^>]*value="([^"]*)"/g)]
      .map((m) => [m[1] ?? m[3], (m[2] ?? m[4]).replace(/&#(\d+);/g, (_, code) => String.fromCharCode(code))]);
    const names = new Set(Object.keys(changes));
    const all = [...fields.filter(([name]) => !names.has(name)), ...encode(changes)];
    return site.people(all, who);
  };
  return { ...site, cloudflare, submit, page: async () => (await site.open("people")).html };
}

test("the admin gives someone an email, and it can sign in from then on", async (t) => {
  const { submit, cloudflare, page, github, names } = await setupAccess(t);
  assert.match(await page(), /Remove user@example\.com/);
  assert.match(await page(), /admin@example\.com \(admin\)/);
  assert.equal((await submit({ "email:p1": " Zoe@Example.com ", added: "RB", added_email: "rb@example.com" })).status, 200);
  assert.deepEqual(cloudflare.allowed(), [ADMIN, USER, "zoe@example.com", "rb@example.com"]);
  const html = await page();
  assert.match(html, /name="email:p1"[^>]*value="zoe@example\.com"/);
  assert.match(html, /name="email:person-1"[^>]*value="rb@example\.com"/);
  assert.equal(names().people.at(-1).name, "RB");
  assert.ok(!JSON.stringify([...github.files, ...github.commits]).includes("@example.com"), "no email in git");
  const saved = cloudflare.state.saves[0];
  assert.equal(saved.session_duration, "720h", "other settings of the policy stay");
  assert.deepEqual(saved.include[2], { ip: { ip: "192.0.2.1/32" } });
  assert.ok(!("id" in saved) && !("created_at" in saved));
  await submit();
  await submit({ "name:p1": "ZO" });
  assert.equal(cloudflare.state.saves.length, 1, "nothing about sign-in changed");
});

test("a cleaning keeps who saved it, by short name and never by email", async (t) => {
  const { submit, post, edit, open, saved, github } = await setupAccess(t);
  assert.match((await post({ machine: "m2" }, { as: USER })).html, /can't show who saved it yet\. Ask the admin/);
  assert.equal("updatedBy" in saved().cleanings[0], false);
  await submit({ "email:p1": ADMIN, "email:p2": USER });

  const answer = (await post({}, { as: USER })).html;
  assert.match(answer, /Updated by &#60;b&#62;Bo&#60;\/b&#62;\./);
  assert.match(answer, /Signed in as &#60;b&#62;Bo/);
  assert.ok(!answer.includes("@example.com"));
  assert.deepEqual(saved().cleanings[1], { ...record("m1", "p1"), updatedBy: "p2" });

  const commits = github.commits.length;
  assert.equal((await edit(saved().cleanings[1])).status, 200);
  assert.equal(github.commits.length, commits, "saving without a change doesn't change who saved it");
  assert.match((await edit(saved().cleanings[1], { person: ["p1", "p2"] })).html, /Updated by Zoë/);
  assert.equal(saved().cleanings[1].updatedBy, "p1");
  for (const path of ["", "edit", "plan", `edit?week=${weekOf(TODAY)}&machine=m1`]) {
    const { html } = await open(path);
    assert.ok(html.includes("Signed in as Zoë") && !html.includes("@example.com"), path);
  }
  assert.ok(!JSON.stringify([...github.files, ...github.commits]).includes("@example.com"));
});

test("works with a policy that belongs to the application", async (t) => {
  const { submit, cloudflare } = await setupAccess(t, { reusable: false });
  assert.equal((await submit({ "email:p1": "zoe@example.com" })).status, 200);
  assert.ok(cloudflare.allowed().includes("zoe@example.com"));
});

test("someone removed is shut out at once, even while signed in, until they are added again", async (t) => {
  const { submit, cloudflare, open, post } = await setupAccess(t);
  await submit({ "email:p1": "zoe@example.com" });
  const token = await access.token("zoe@example.com", { iat: Math.floor(Date.now() / 1000) - 5 });
  assert.equal((await open("", { token })).status, 200);
  for (const change of [{ "email:p1": "" }, { "email:p1": "new@example.com" }, { "name:p1": "" }]) {
    assert.equal((await submit(change)).status, 200);
    assert.ok(!cloudflare.allowed().includes("zoe@example.com"), JSON.stringify(change));
    assert.equal((await open("", { token })).status, 403);
    assert.equal((await post({}, { token })).status, 403);
    await submit({ added: "Zoë", added_email: "" });
    await submit({ "email:p1": "zoe@example.com" });
    assert.equal((await open("", { token })).status, 200);
  }
  await submit({ "email:p1": "" });
  const later = await access.token("zoe@example.com", { iat: Math.floor(Date.now() / 1000) + 5 });
  assert.equal((await open("", { token: later })).status, 200, "let in again from Cloudflare's side");
  await submit({ remove: USER });
  assert.deepEqual(cloudflare.allowed(), [ADMIN]);
});

test("the admin can't be shut out", async (t) => {
  const { submit, cloudflare, open } = await setupAccess(t);
  await submit({ remove: [ADMIN] });
  await submit({ "email:p1": ADMIN });
  await submit({ "email:p1": "" });
  assert.ok(cloudflare.allowed().includes(ADMIN));
  assert.equal((await open("plan")).status, 200);
});

test("bad emails save nothing, and keep what was typed", async (t) => {
  const { submit, cloudflare, github } = await setupAccess(t);
  const bad = [
    { "email:p1": "zoe" }, { "email:p1": "a@b.co, c@d.co" }, { "email:p1": "@example.com" }, { "email:p1": `${"x".repeat(250)}@b.co` },
    { "email:p1": "same@example.com", "email:p2": "SAME@example.com" }, { added: "", added_email: "rb@example.com" },
  ];
  for (const fields of bad) {
    const { status, html } = await submit({ "name:p1": "ZZ", ...fields });
    assert.equal(status, 422, JSON.stringify(fields));
    assert.ok(html.includes('value="ZZ"'));
  }
  assert.equal(github.commits.length + cloudflare.state.saves.length, 0);
});

test("a user can't change who signs in", async (t) => {
  const { submit, cloudflare, github } = await setupAccess(t);
  assert.equal((await submit({ "email:p1": "zoe@example.com" }, { as: USER })).status, 403);
  assert.equal(github.commits.length + cloudflare.state.saves.length, 0);
});

test("a form opened earlier doesn't undo an email that changed since", async (t) => {
  const { submit, cloudflare, page } = await setupAccess(t);
  await submit({ "email:p1": "zoe@example.com" });
  await submit({ "email:p1": "", "shown_email:p1": "", "name:p2": "BB" });
  assert.ok(cloudflare.allowed().includes("zoe@example.com"));
  assert.match(await page(), /name="email:p1"[^>]*value="zoe@example\.com"/);
});

test("without a working token names can still be changed, and emails are never half saved", async (t) => {
  t.mock.method(console, "error", () => {});
  const plain = await setup(t);
  assert.match((await plain.open("people")).html, /ACCESS_TOKEN has to be set/);
  const { submit, cloudflare, page, people, github } = await setupAccess(t);
  cloudflare.state.status = 403;
  const html = await page();
  assert.match(html, /emails can&#39;t be loaded/);
  assert.ok(!html.includes('type="email"') && !html.includes("has to be set"));
  assert.equal((await submit({ "name:p1": "ZZ" })).status, 200);
  assert.equal((await people({ with_emails: "1", "name:p1": "YY", "email:p1": "zoe@example.com" })).status, 502);
  assert.equal(github.commits.length, 1);
});
