// Four forms that save to git, for people without a GitHub account:
//   /      records a cleaning, with the code that the cleaners share
//   /edit  lists the recorded cleanings, and corrects or removes one, with the planner's code
//   /plan  sets which machines are cleaned in a week and by whom, with the planner's code
//   /people  changes the names of the people who clean, with the planner's code
// The codes are the only access check. They are checked before anything is written.

import { listFiles, readFile, writeFile } from "./github.mjs";
import {
  editListPage,
  editPage,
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
  changeInWeek,
  cleaningsIn,
  dateIn,
  findCleaning,
  isRealDate,
  peopleOf,
  Rejection,
  replaceWeek,
  validateCleaning,
  validatePlan,
  weekOf,
} from "./record.mjs";

const MIN_CODE_LENGTH = 12;
const ATTEMPTS = 4;
const WEEKS_LISTED = 10; // Each is a request to GitHub, and Cloudflare limits those per visit.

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

const weekFile = (week) => `data/cleanings/${week}.json`;

function readCleaning(data) {
  const field = fieldReader(data);
  return {
    machine: field("machine"),
    people: data.getAll("person").map(String),
    cleanedOn: field("cleaned_on"),
    newPerson: field("new_person"),
  };
}

/**
 * Adds the person whose initials were typed to a cleaning. They get a place on the list of
 * people only after the check shows that the cleaning itself can be saved.
 */
async function withNewPerson(env, lists, entry, newPerson, check) {
  if (!newPerson) return { entry, people: lists.people };
  const include = (person) => ({ ...entry, people: [...new Set([...entry.people, person.id])] });
  await check(include(findByName(lists.people, newPerson) ?? { id: "new" }));
  const people = await savePeople(env, { added: [newPerson] });
  return { entry: include(findByName(people, newPerson)), people };
}

async function cleaningForm(request, env, url) {
  const lists = await loadLists(env);
  if (request.method === "GET") {
    const cleanedOn = url.searchParams.get("cleaned_on") ?? "";
    return formPage(lists, {
      machine: url.searchParams.get("machine") ?? "",
      people: url.searchParams.getAll("person"),
      cleanedOn: isRealDate(cleanedOn) ? cleanedOn : "",
      newPerson: "",
    });
  }

  const data = await request.formData();
  const form = readCleaning(data);
  return submit({
    code: fieldReader(data)("code"),
    expected: env.RECORD_CODE,
    again: (problem) => formPage(lists, form, problem),
    attempt: async () => {
      const checked = validateCleaning(form, lists);
      const path = weekFile(weekOf(checked.cleanedOn));
      const { entry, people } = await withNewPerson(env, lists, checked, form.newPerson, async (trial) =>
        addToWeek((await readFile(env, path))?.json, trial),
      );
      const message = `Record cleaning of ${entry.machine} by ${entry.people.join(", ")} on ${entry.cleanedOn}`;
      await save(env, path, message, (file) => addToWeek(file, entry));
      return savedPage({ ...lists, people }, entry, { tab: "/" });
    },
  });
}

function readOriginal(text) {
  try {
    const { machine, person, people, cleanedOn } = JSON.parse(text);
    const original = { machine, people: peopleOf({ person, people }), cleanedOn };
    if (typeof machine === "string" && Array.isArray(original.people) && isRealDate(cleanedOn)) return original;
  } catch {
    // Falls through: only a form that was tampered with gets here.
  }
  return null;
}

/** The most recent weeks with cleanings, or those before a date. */
async function editList(env, lists, before) {
  const weeks = (await listFiles(env, "data/cleanings"))
    .map((name) => name.replace(/\.json$/, ""))
    .filter((week) => isRealDate(week) && (!before || week < before))
    .sort()
    .reverse();
  const shown = await Promise.all(
    weeks
      .slice(0, WEEKS_LISTED)
      .map(async (week) => ({ week, cleanings: cleaningsIn((await readFile(env, weekFile(week)))?.json) })),
  );
  return editListPage(
    lists,
    shown.filter(({ cleanings }) => cleanings.length),
    weeks.length > WEEKS_LISTED ? weeks[WEEKS_LISTED - 1] : null,
  );
}

async function editForm(request, env, url) {
  const lists = await loadLists(env);
  if (request.method === "GET") {
    if (!url.searchParams.has("week") && !url.searchParams.has("machine")) {
      return editList(env, lists, url.searchParams.get("before"));
    }
    const week = url.searchParams.get("week") ?? "";
    const file = isRealDate(week) ? await readFile(env, weekFile(weekOf(week))) : null;
    const original = findCleaning(file?.json, url.searchParams.get("machine"));
    if (!original) {
      return messagePage("/edit", 404, "No such record", "There is no saved cleaning of that machine in that week.");
    }
    const people = peopleOf(original);
    return editPage(lists, original, { ...original, people, newPerson: "" });
  }

  const data = await request.formData();
  const field = fieldReader(data);
  const form = readCleaning(data);
  const original = readOriginal(field("original"));
  if (!original) return messagePage("/edit", 400, "Can't edit that", "Open the record again from the cleaning page.");
  const week = weekOf(original.cleanedOn);
  const about = `cleaning of ${original.machine} on ${original.cleanedOn}`;
  return submit({
    code: field("code"),
    expected: env.PLAN_CODE,
    again: (problem) => editPage(lists, original, form, problem),
    attempt: async () => {
      if (field("action") === "remove") {
        await save(env, weekFile(week), `Remove ${about}`, (file) => changeInWeek(file, week, original, null));
        return savedPage(lists, original, { tab: "/edit", title: "Removed" });
      }
      const checked = validateCleaning(form, lists, { unchangedDate: original.cleanedOn });
      const newWeek = weekOf(checked.cleanedOn);
      const check = async (trial) => {
        const file = (await readFile(env, weekFile(week)))?.json;
        changeInWeek(file, week, original, newWeek === week ? trial : null);
        if (newWeek !== week) addToWeek((await readFile(env, weekFile(newWeek)))?.json, trial);
      };
      // Checked first, so that a move to another week doesn't stop halfway.
      await check(checked);
      const { entry, people } = await withNewPerson(env, lists, checked, form.newPerson, check);
      if (newWeek === week) {
        await save(env, weekFile(week), `Correct ${about}`, (file) => changeInWeek(file, week, original, entry));
      } else {
        // The new week goes first: if the second step fails, the cleaning shows twice but isn't lost.
        await save(env, weekFile(newWeek), `Move ${about} to ${entry.cleanedOn}`, (file) => addToWeek(file, entry));
        await save(env, weekFile(week), `Remove moved ${about}`, (file) => changeInWeek(file, week, original, null));
      }
      return savedPage({ ...lists, people }, entry, { tab: "/edit" });
    },
  });
}

async function planForm(request, env, url) {
  const lists = await loadLists(env);
  if (request.method === "GET") {
    const asked = url.searchParams.get("week") ?? "";
    const week = isRealDate(asked) ? weekOf(asked) : weekOf(lists.today);
    if (!canPlan(week, lists.today)) {
      return messagePage("/plan", 400, "Can't plan that week", "Only this week and the year ahead can be planned.");
    }
    return planPage(lists, week, lists.weeks[week] ?? []);
  }

  const data = await request.formData();
  const field = fieldReader(data);
  const week = isRealDate(field("week")) ? field("week") : weekOf(lists.today);
  // People ticked under a machine that is not ticked are hidden on the form, so they don't count.
  const planned = data.getAll("machine").map(String);
  const turns = [...new Set(planned)].map((machine) => ({ machine, people: data.getAll(`who:${machine}`).map(String) }));
  return submit({
    code: field("code"),
    expected: env.PLAN_CODE,
    again: (problem) => planPage(lists, week, turns, problem),
    attempt: async () => {
      // Without this, a form opened before the machines changed would silently unplan the missing ones.
      if (field("shown") !== lists.machines.map((m) => m.id).join(" ")) {
        throw new Rejection("This form is out of date. Open the plan again from the cleaning page.");
      }
      const checked = validatePlan(field("week"), turns, lists);
      await save(env, "data/schedule.json", `Plan the week of ${week}`, (file) => replaceWeek(file, week, checked));
      return planSavedPage(lists, week, checked);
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
  "/edit": { show: editForm, secret: "PLAN_CODE" },
  "/plan": { show: planForm, secret: "PLAN_CODE" },
  "/people": { show: peopleForm, secret: "PLAN_CODE" },
};

async function handle(request, env) {
  const url = new URL(request.url);
  const form = Object.hasOwn(FORMS, url.pathname) ? FORMS[url.pathname] : null;
  if (!form) return messagePage(null, 404, "Not found", "There is nothing at this address.");
  if (request.method !== "GET" && request.method !== "POST") {
    return messagePage(url.pathname, 405, "Not allowed", "This address only shows and saves the form.");
  }
  const problems = setupProblems(env, form.secret);
  if (problems.length) {
    return messagePage(url.pathname, 500, "Not set up yet", `In the Cloudflare settings: ${problems.join("; ")}.`);
  }

  const visitor = request.headers.get("CF-Connecting-IP") ?? "unknown";
  if (!(await env.LIMITER.limit({ key: visitor })).success) {
    return messagePage(url.pathname, 429, "Too many tries", "Wait a minute, then go back and try again.");
  }
  return form.show(request, env, url);
}

export default {
  async fetch(request, env) {
    try {
      return await handle(request, env);
    } catch (error) {
      console.error(error);
      return messagePage(null, 502, "Something went wrong", "It may not have been saved. Check the cleaning page in a few minutes before trying again.");
    }
  },
};
