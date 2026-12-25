// Four forms that save to git, for people without a GitHub account:
//   /      records a cleaning, for everyone who can sign in
//   /edit  lists the recorded cleanings, and corrects or removes one, for the admin
//   /plan  sets which machines are cleaned in a week and by whom, for the admin
//   /people  changes the names of the people who clean, for the admin
// Cloudflare Access signs people in with an emailed code, and only lets in the emails on
// its allow list. This service checks who they are before it shows or saves anything.

import { signedInEmail } from "./access.mjs";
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
  render,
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

const ATTEMPTS = 4;
const WEEKS_LISTED = 10; // Each is a request to GitHub, and Cloudflare limits those per visit.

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
async function submit({ attempt, again }) {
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

  const form = readCleaning(await request.formData());
  return submit({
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
    again: (problem) => peoplePage(lists, names, added, problem),
    attempt: async () => peopleSavedPage(await savePeople(env, { renames: names, added })),
  });
}

const FORMS = {
  "/": { show: cleaningForm },
  "/edit": { show: editForm, adminOnly: true },
  "/plan": { show: planForm, adminOnly: true },
  "/people": { show: peopleForm, adminOnly: true },
};

/** What still has to be set for these names, as a page, or null. */
function setupProblem(env, tab, names) {
  const missing = names.filter((name) => !(env[name] ?? "").trim());
  if (!missing.length) return null;
  return messagePage(tab, 500, "Not set up yet", `In the settings: ${missing.map((name) => `${name} is missing`).join("; ")}.`);
}

/** The person who is signed in, as { email, admin }, or null. */
async function signedIn(request, env) {
  if (!env.ACCESS_TEAM || !env.ACCESS_AUD) return null;
  const email = await signedInEmail(request, env);
  if (!email) return null;
  const admins = (env.ADMIN_EMAILS ?? "").toLowerCase().split(/[\s,;]+/);
  return { email, admin: admins.includes(email) };
}

async function handle(request, env, user) {
  const url = new URL(request.url);
  const tab = Object.hasOwn(FORMS, url.pathname) ? url.pathname : null;
  const noSignIn = setupProblem(env, tab, ["ACCESS_TEAM", "ACCESS_AUD"]);
  if (noSignIn) return noSignIn;
  if (!user) {
    return messagePage(tab, 403, "Sign-in needed", "This service only works for people who are signed in. If you weren't asked for your email, sign-in is not turned on in Cloudflare.");
  }
  if (!tab) return messagePage(null, 404, "Not found", "There is nothing at this address.");
  const form = FORMS[tab];
  if (request.method !== "GET" && request.method !== "POST") {
    return messagePage(tab, 405, "Not allowed", "This address only shows and saves the form.");
  }
  // The sign-in cookie comes along with a form sent by any other site, so only accept our own.
  if (request.method === "POST" && request.headers.get("Origin") !== url.origin) {
    return messagePage(tab, 403, "Not saved", "Open the form here and try again.");
  }
  const notReady = setupProblem(env, tab, ["GITHUB_TOKEN", ...(form.adminOnly ? ["ADMIN_EMAILS"] : [])]);
  if (notReady) return notReady;
  if (form.adminOnly && !user.admin) {
    return messagePage(tab, 403, "Only for the admin", "You can record cleanings. Ask the admin to change plans, people or saved cleanings.");
  }
  if (!(await env.LIMITER.limit({ key: user.email })).success) {
    return messagePage(tab, 429, "Too many tries", "Wait a minute, then go back and try again.");
  }
  return form.show(request, env, url);
}

export default {
  async fetch(request, env) {
    let user = null;
    try {
      user = await signedIn(request, env);
      return render(await handle(request, env, user), user);
    } catch (error) {
      console.error(error);
      return render(
        messagePage(null, 502, "Something went wrong", "It may not have been saved. Check the cleaning page in a few minutes before trying again."),
        user,
      );
    }
  },
};
