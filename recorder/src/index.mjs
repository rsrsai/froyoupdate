// Four forms that save to git, for people without a GitHub account:
//   /      records a cleaning, for everyone who can sign in
//   /edit  lists the recorded cleanings, and corrects or removes one, for the admin
//   /plan  sets which machines are cleaned in a week and by whom, for the admin
//   /people  changes the names of the people who clean, for the admin
// It also fills in next week's plan from past cleanings, every night and after each saved cleaning.
//
// At the main page's address it only serves the data files, without a sign-in. See public-data.mjs.
//
// Cloudflare Access signs people in with an emailed code, and only lets in the emails on
// its allow list. This service checks who they are before it shows or saves anything.

import { readSignIn } from "./access.mjs";
import { canManageAccess, checkEmail, personWith, readAccess, saveAccess, wasRemoved } from "./allow-list.mjs";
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
  removedPage,
  render,
  savedPage,
} from "./page.mjs";
import { changePeople, findByName } from "./people.mjs";
import { forget, isPublicPage, publicData } from "./public-data.mjs";
import {
  addDays,
  addToWeek,
  canPlan,
  changeInWeek,
  cleaningsIn,
  dateIn,
  fillWeek,
  findCleaning,
  isRealDate,
  isRealTime,
  lastCleanings,
  peopleOf,
  Rejection,
  replaceWeek,
  suggestPlan,
  validateCleaning,
  validatePlan,
  weekOf,
  withUnshown,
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
    timezone: schedule.timezone,
    today: dateIn(schedule.timezone, new Date()),
  };
}

/** Commits a change to a file. The change gets the current contents, and returns null if there is nothing to do. */
async function save(env, path, message, change) {
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const existing = await readFile(env, path);
    const text = change(existing?.json);
    if (text === null) return;
    if (await writeFile(env, path, { text, sha: existing?.sha, message })) return forget(env, path);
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
    startedAt: field("started_at").slice(0, 5), // Some browsers add seconds.
    endedAt: field("ended_at").slice(0, 5),
    newPerson: field("new_person"),
  };
}

/** Who saved it goes into the public record as a person's id, never as an email address. */
const signed = (entry, { person }) => ({ ...entry, ...(person && { updatedBy: person.id }) });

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

async function cleaningForm(request, env, url, lists, user) {
  if (request.method === "GET") {
    const cleanedOn = url.searchParams.get("cleaned_on") ?? "";
    return formPage({ ...lists, last: await readLastCleanings(env) }, {
      machine: url.searchParams.get("machine") ?? "",
      people: url.searchParams.getAll("person"),
      cleanedOn: isRealDate(cleanedOn) ? cleanedOn : "",
      newPerson: "",
    });
  }

  const form = readCleaning(await request.formData());
  return submit({
    again: async (problem) => formPage({ ...lists, last: await readLastCleanings(env) }, form, problem),
    attempt: async () => {
      const checked = signed(validateCleaning(form, lists), user);
      const path = weekFile(weekOf(checked.cleanedOn));
      const { entry, people } = await withNewPerson(env, lists, checked, form.newPerson, async (trial) =>
        addToWeek((await readFile(env, path))?.json, trial),
      );
      const message = `Record cleaning of ${entry.machine} by ${entry.people.join(", ")} on ${entry.cleanedOn}`;
      await save(env, path, message, (file) => addToWeek(file, entry));
      await tryFillNextWeek(env);
      return savedPage({ ...lists, people }, entry, { tab: "/", user });
    },
  });
}

function readOriginal(text) {
  try {
    const { machine, person, people, cleanedOn, startedAt, endedAt, updatedBy } = JSON.parse(text);
    const original = { machine, people: peopleOf({ person, people }), cleanedOn, startedAt, endedAt, updatedBy };
    const timesFit = [startedAt, endedAt].every((time) => time === undefined || isRealTime(time));
    if (typeof machine === "string" && Array.isArray(original.people) && isRealDate(cleanedOn) && timesFit) return original;
  } catch {
    // Falls through: only a form that was tampered with gets here.
  }
  return null;
}

/** The weeks that have a file of cleanings, newest first. */
async function recordedWeeks(env) {
  return (await listFiles(env, "data/cleanings"))
    .map((name) => name.replace(/\.json$/, ""))
    .filter(isRealDate)
    .sort()
    .reverse();
}

/** The latest cleaning of each machine. One that isn't in the most recent weeks is missing. */
async function readLastCleanings(env) {
  const weeks = (await recordedWeeks(env)).slice(0, WEEKS_LISTED);
  return lastCleanings(await Promise.all(weeks.map(async (week) => (await readFile(env, weekFile(week)))?.json)));
}

/** Fills in next week's plan from past cleanings, or updates it, unless someone chose it by hand. */
async function fillNextWeek(env) {
  const [lists, last] = await Promise.all([loadLists(env), readLastCleanings(env)]);
  const week = addDays(weekOf(lists.today), 7);
  await save(env, "data/schedule.json", `Fill in the week of ${week} from past cleanings`, (file) =>
    fillWeek(file, week, lists.machines, last),
  );
}

/** For after a cleaning is saved. That one counts as saved even if this fails, and it runs every night too. */
async function tryFillNextWeek(env) {
  try {
    await fillNextWeek(env);
  } catch (error) {
    console.error(error);
  }
}

/** The most recent weeks with cleanings, or those before a date. */
async function editList(env, lists, before) {
  const weeks = (await recordedWeeks(env)).filter((week) => !before || week < before);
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

async function editForm(request, env, url, lists, user) {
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
        await tryFillNextWeek(env);
        return removedPage(lists, original);
      }
      const checked = signed(validateCleaning(form, lists, original), user);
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
      await tryFillNextWeek(env);
      return savedPage({ ...lists, people }, entry, { tab: "/edit", user });
    },
  });
}

/** The ids of the machines that are already cleaned in a week. */
async function cleanedIn(env, week, today) {
  if (week > today) return [];
  return cleaningsIn((await readFile(env, weekFile(week)))?.json).map((c) => c.machine);
}

async function planForm(request, env, url, lists) {
  if (request.method === "GET") {
    const asked = url.searchParams.get("week") ?? "";
    const week = isRealDate(asked) ? weekOf(asked) : weekOf(lists.today);
    if (!canPlan(week, lists.today)) {
      return messagePage("/plan", 400, "Can't plan that week", "Only this week and the year ahead can be planned.");
    }
    const [cleaned, last] = await Promise.all([cleanedIn(env, week, lists.today), readLastCleanings(env)]);
    const filled = url.searchParams.has("fill");
    const turns = filled ? suggestPlan(lists.weeks, week, lists.machines, last, cleaned) : (lists.weeks[week] ?? []);
    return planPage(lists, week, turns, { cleaned, last, filled });
  }

  const data = await request.formData();
  const field = fieldReader(data);
  const week = isRealDate(field("week")) ? field("week") : weekOf(lists.today);
  // People ticked under a machine that is not ticked are hidden on the form, so they don't count.
  const shown = field("shown").split(" ").filter(Boolean);
  const ticked = data.getAll("machine").map(String);
  const turns = [...new Set(ticked)].map((machine) => ({ machine, people: data.getAll(`who:${machine}`).map(String) }));
  const [cleaned, last] = await Promise.all([cleanedIn(env, week, lists.today), readLastCleanings(env)]);
  return submit({
    again: (problem) => planPage(lists, week, turns, { cleaned, last }, problem),
    attempt: async () => {
      if (!shown.length || ticked.some((id) => !shown.includes(id))) {
        throw new Rejection("This form is out of date. Open the plan again from the cleaning page.");
      }
      const planned = (lists.weeks[week] ?? []).some((turn) => shown.includes(turn.machine));
      if (!turns.length && !planned) throw new Rejection("Tick at least one machine.");
      const checked = validatePlan(field("week"), turns, lists);
      await save(env, "data/schedule.json", `Plan the week of ${week}`, (file) =>
        replaceWeek(file, week, withUnshown(file.weeks?.[week] ?? [], checked, shown, lists.machines)),
      );
      return planSavedPage(lists, week, checked, cleaned);
    },
  });
}

const adminsIn = (env) => (env.ADMIN_EMAILS ?? "").toLowerCase().split(/[\s,;]+/).filter(Boolean);

function readPeople(data, lists) {
  const field = fieldReader(data);
  const typed = (prefix) =>
    Object.fromEntries(lists.people.filter(({ id }) => data.has(prefix + id)).map(({ id }) => [id, field(prefix + id)]));
  const [names, emails] = ["added", "added_email"].map((name) => data.getAll(name).map((value) => String(value).trim()));
  return {
    names: typed("name:"),
    emails: typed("email:"),
    // What the form showed. Only fields that were changed count, so an old form undoes nothing.
    shownEmails: typed("shown_email:"),
    added: names.slice(0, 10).map((name, i) => ({ name, email: emails[i] ?? "" })),
    remove: data.getAll("remove").map(String),
  };
}

/** Each person's email after the changes in the form. */
function changedEmails(people, current, form) {
  const emails = { ...current };
  for (const [id, email] of Object.entries(form.emails)) {
    if (email === form.shownEmails[id]) continue;
    if (email) emails[id] = checkEmail(email);
    else delete emails[id];
  }
  for (const { name, email } of form.added) {
    if (!email) continue;
    if (!name) throw new Rejection(`Type a short name for ${email}.`);
    const { id } = findByName(people, name);
    if (emails[id] && emails[id] !== checkEmail(email)) throw new Rejection(`${name} already has an email. Change it there.`);
    emails[id] = checkEmail(email);
  }
  for (const { id, hidden } of people) if (hidden) delete emails[id];
  const all = Object.values(emails);
  const twice = all.find((email, i) => all.indexOf(email) !== i);
  if (twice) throw new Rejection(`Two people have the email ${twice}.`);
  return emails;
}

async function peopleForm(request, env, url, lists) {
  const admins = adminsIn(env);
  if (request.method === "GET") {
    if (!canManageAccess(env)) return peoplePage(lists, null, null);
    try {
      return peoplePage(lists, { ...(await readAccess(env)), admins }, null);
    } catch (error) {
      console.error(error);
      return peoplePage(lists, null, null, { problem: "The emails can't be loaded right now. You can still change names." });
    }
  }

  const data = await request.formData();
  const form = readPeople(data, lists);
  const changes = { renames: form.names, added: form.added.map(({ name }) => name).filter(Boolean) };
  // Read before anything is saved, so that nothing is half saved if Cloudflare refuses.
  const access = data.has("with_emails") ? { ...(await readAccess(env)), admins } : null;
  return submit({
    again: (problem) => peoplePage(lists, access, form, problem),
    attempt: async () => {
      if (!access) return peopleSavedPage(await savePeople(env, changes), {});
      // Checked first, so that names aren't saved when an email is refused.
      changedEmails(changePeople({ people: lists.people }, changes).people, access.emails, form);
      const people = await savePeople(env, changes);
      const emails = changedEmails(people, access.emails, form);
      const [before, after] = [access.emails, emails].map((byId) => Object.values(byId));
      const add = after.filter((email) => !before.includes(email));
      const remove = [...before, ...access.others.filter((email) => form.remove.includes(email))].filter(
        (email) => !after.includes(email) && !admins.includes(email),
      );
      if (add.length || remove.length || JSON.stringify(emails) !== JSON.stringify(access.emails)) {
        await saveAccess(env, { emails, add, remove });
      }
      return peopleSavedPage(people, emails);
    },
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

/** Who is signed in, as { email, admin }, or null. */
async function signedIn(request, env) {
  if (!env.ACCESS_TEAM || !env.ACCESS_AUD) return null;
  const signIn = await readSignIn(request, env);
  if (!signIn || (await wasRemoved(env, signIn))) return null;
  return { email: signIn.email, admin: adminsIn(env).includes(signIn.email) };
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
  const [lists, id] = await Promise.all([loadLists(env), personWith(env, user.email)]);
  user.person = lists.people.find((p) => p.id === id);
  return form.show(request, env, url, lists, user);
}

/**
 * The same page at the new address, for a visit to the old one, or null. A form that is still open at
 * the old address is saved as usual, because a redirect would lose what was filled in.
 */
function movedTo(request, env) {
  const url = new URL(request.url);
  if (!env.OLD_HOST || !env.FORMS_ADDRESS || url.hostname !== env.OLD_HOST) return null;
  if (request.method !== "GET" && request.method !== "HEAD") return null;
  return env.FORMS_ADDRESS + url.pathname + url.search;
}

export default {
  /** Runs every night. See wrangler.toml. */
  async scheduled(_event, env) {
    await fillNextWeek(env);
  },

  async fetch(request, env) {
    const url = new URL(request.url);
    if (isPublicPage(env, url)) return publicData(request, env, url);
    const moved = movedTo(request, env);
    if (moved) return new Response(null, { status: 302, headers: { Location: moved, "Cache-Control": "no-store" } });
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
