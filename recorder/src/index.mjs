// Three forms that save to git, for people without a GitHub account:
//   /      records a cleaning, with the code that the cleaners share
//   /plan  sets which machines are cleaned in a week and by whom, with the planner's code
//   /people  changes the names of the people who clean, with the planner's code
// The codes are the only access check. They are checked before anything is written.

import { readFile, writeFile } from "./github.mjs";
import {
  formPage,
  messagePage,
  peoplePage,
  peopleSavedPage,
  planPage,
  planSavedPage,
  savedPage,
} from "./page.mjs";
import { changePeople, findByName } from "./people.mjs";
import {
  addToWeek,
  canPlan,
  dateIn,
  isRealDate,
  Rejection,
  replaceWeek,
  validate,
  validatePlan,
  weekOf,
} from "./record.mjs";

const MIN_CODE_LENGTH = 12;
const ATTEMPTS = 4;

async function sameText(a, b) {
  // Comparing hashes takes the same time wherever the texts differ.
  const [x, y] = await Promise.all(
    [a, b].map(async (text) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)))),
  );
  return x.reduce((difference, byte, i) => difference | (byte ^ y[i]), 0) === 0;
}

async function loadLists(env) {
  const [machines, people, schedule] = await Promise.all(
    ["machines", "people", "schedule"].map(async (name) => {
      const file = await readFile(env, `data/${name}.json`);
      if (!file) throw new Error(`data/${name}.json is missing`);
      return file.json;
    }),
  );
  return {
    machines: machines.machines,
    people: people.people,
    weeks: schedule.weeks ?? {},
    today: dateIn(schedule.timezone, new Date()),
  };
}

/** Commits a change to a file. The change gets the current contents, and returns null if there is nothing to do. */
async function save(env, path, message, change) {
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const existing = await readFile(env, path);
    const text = change(existing?.json);
    if (text === null) return;
    if (await writeFile(env, path, { text, sha: existing?.sha, message })) return;
    await new Promise((resolve) => setTimeout(resolve, 200 * (attempt + 1)));
  }
  throw new Error(`Gave up saving ${path} after ${ATTEMPTS} conflicts`);
}

function fieldReader(data) {
  return (name) => {
    const value = data.get(name);
    return typeof value === "string" ? value.trim() : "";
  };
}

/** Saves and returns the answer page, or shows the form again with what went wrong. */
async function submit({ code, expected, attempt, again }) {
  if (!(await sameText(code, expected.trim()))) {
    return again({ problem: "That code is not right. Nothing was saved.", status: 403 });
  }
  try {
    return await attempt();
  } catch (error) {
    if (!(error instanceof Rejection)) throw error;
    return again({ problem: `${error.message} Nothing was saved.`, status: 422 });
  }
}

async function savePeople(env, changes) {
  let people;
  await save(env, "data/people.json", "Update the people who clean", (file) => {
    const changed = changePeople(file, changes);
    people = changed.people;
    return changed.text;
  });
  return people;
}

async function cleaningForm(request, env, url) {
  if (request.method === "GET") {
    const cleanedOn = url.searchParams.get("cleaned_on") ?? "";
    return formPage(await loadLists(env), {
      machine: url.searchParams.get("machine") ?? "",
      person: url.searchParams.get("person") ?? "",
      cleanedOn: isRealDate(cleanedOn) ? cleanedOn : "",
      newPerson: "",
    });
  }

  const field = fieldReader(await request.formData());
  const form = {
    machine: field("machine"),
    person: field("person"),
    cleanedOn: field("cleaned_on"),
    newPerson: field("new_person"),
  };
  const lists = await loadLists(env);
  return submit({
    code: field("code"),
    expected: env.RECORD_CODE,
    again: (problem) => formPage(lists, form, problem),
    attempt: async () => {
      const record = validate(form, lists);
      const path = `data/cleanings/${record.week}.json`;
      if (form.newPerson) {
        // Look the person up first, and check that the cleaning can be saved before adding them.
        record.person = findByName(lists.people, form.newPerson) ?? record.person;
        addToWeek((await readFile(env, path))?.json, record);
        const people = await savePeople(env, { added: [form.newPerson] });
        record.person = findByName(people, form.newPerson);
      }
      await save(
        env,
        path,
        `Record cleaning of ${record.machine.id} by ${record.person.id} on ${record.cleanedOn}`,
        (existing) => addToWeek(existing, record),
      );
      return savedPage(record);
    },
  });
}

async function planForm(request, env, url) {
  if (request.method === "GET") {
    const lists = await loadLists(env);
    const asked = url.searchParams.get("week") ?? "";
    const week = isRealDate(asked) ? weekOf(asked) : weekOf(lists.today);
    if (!canPlan(week, lists.today)) {
      return messagePage(400, "Can't plan that week", "Only this week and the year ahead can be planned.");
    }
    const planned = lists.weeks[week] ?? [];
    const choices = Object.fromEntries(
      lists.machines.map(({ id }) => {
        const turn = planned.find((t) => t.machine === id);
        return [id, !turn ? "" : turn.person ? `person:${turn.person}` : "undecided"];
      }),
    );
    return planPage(lists, week, choices);
  }

  const data = await request.formData();
  const field = fieldReader(data);
  const lists = await loadLists(env);
  const week = isRealDate(field("week")) ? field("week") : weekOf(lists.today);
  // A machine missing from the form is not "not this week": it was added after the form was opened.
  const choices = Object.fromEntries(
    lists.machines.map(({ id }) => [id, data.has(`machine:${id}`) ? field(`machine:${id}`) : undefined]),
  );
  return submit({
    code: field("code"),
    expected: env.PLAN_CODE,
    again: (problem) => planPage(lists, week, choices, problem),
    attempt: async () => {
      const turns = validatePlan(field("week"), choices, lists);
      await save(env, "data/schedule.json", `Plan the week of ${week}`, (schedule) => replaceWeek(schedule, week, turns));
      return planSavedPage(lists, week, turns);
    },
  });
}

async function peopleForm(request, env) {
  const lists = await loadLists(env);
  if (request.method === "GET") return peoplePage(lists, {}, []);

  const data = await request.formData();
  const field = fieldReader(data);
  const names = Object.fromEntries(
    lists.people.filter(({ id }) => data.has(`name:${id}`)).map(({ id }) => [id, field(`name:${id}`)]),
  );
  const added = data.getAll("added").map((value) => String(value).trim()).filter(Boolean).slice(0, 10);
  return submit({
    code: field("code"),
    expected: env.PLAN_CODE,
    again: (problem) => peoplePage(lists, names, added, problem),
    attempt: async () => peopleSavedPage(await savePeople(env, { renames: names, added })),
  });
}

/** What still has to be set in Cloudflare. Names settings but never shows their values. */
function setupProblems(env, codeName) {
  const set = (name) => (env[name] ?? "").trim();
  const missing = ["GITHUB_TOKEN", codeName].filter((name) => !set(name));
  if (missing.length) return missing.map((name) => `${name} is missing`);
  const problems = [];
  if (set(codeName).length < MIN_CODE_LENGTH) {
    problems.push(`${codeName} needs at least ${MIN_CODE_LENGTH} characters`);
  }
  // The same code for both would let every cleaner change the plan.
  if (set("RECORD_CODE") === set("PLAN_CODE")) problems.push("RECORD_CODE and PLAN_CODE must be different");
  return problems;
}

const FORMS = {
  "/": { show: cleaningForm, secret: "RECORD_CODE" },
  "/plan": { show: planForm, secret: "PLAN_CODE" },
  "/people": { show: peopleForm, secret: "PLAN_CODE" },
};

async function handle(request, env) {
  const url = new URL(request.url);
  const form = Object.hasOwn(FORMS, url.pathname) ? FORMS[url.pathname] : null;
  if (!form) return messagePage(404, "Not found", "There is nothing at this address.");
  if (request.method !== "GET" && request.method !== "POST") {
    return messagePage(405, "Not allowed", "This address only shows and saves the form.");
  }
  const problems = setupProblems(env, form.secret);
  if (problems.length) {
    return messagePage(500, "Not set up yet", `In the Cloudflare settings: ${problems.join("; ")}.`);
  }

  const visitor = request.headers.get("CF-Connecting-IP") ?? "unknown";
  if (!(await env.LIMITER.limit({ key: visitor })).success) {
    return messagePage(429, "Too many tries", "Wait a minute, then go back and try again.");
  }
  return form.show(request, env, url);
}

export default {
  async fetch(request, env) {
    try {
      return await handle(request, env);
    } catch (error) {
      console.error(error);
      return messagePage(502, "Something went wrong", "It may not have been saved. Check the cleaning page in a few minutes before trying again.");
    }
  },
};
