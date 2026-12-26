// The rules for what may be recorded. No network access here, so it is easy to test.

const DAY_MS = 24 * 60 * 60 * 1000;
const OLDEST_CLEANING_DAYS = 90;
const FURTHEST_PLAN_DAYS = 371; // 53 weeks
const LONGEST_CLEANING_HOURS = 6;

/** A problem to show to the person filling in the form. */
export class Rejection extends Error {}

const NAME = /^(?=.*\p{L})[\p{L}\p{M}\p{N} .'’-]{1,20}$/u;

/** Checks initials or a first name. The repository is public, so contact details are refused. */
export function checkName(text) {
  const name = text.trim().replace(/\s+/g, " ");
  if (!NAME.test(name) || /\d{5}/.test(name.replace(/[^\p{L}\p{N}]/gu, ""))) {
    throw new Rejection("Use initials or a first name: up to 20 letters, and no contact details.");
  }
  return name;
}

/** The calendar date, as YYYY-MM-DD, at a moment in a timezone. */
export function dateIn(timezone, moment) {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(moment);
  const part = (type) => parts.find((p) => p.type === type).value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}

export function isRealDate(text) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const date = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(text);
}

/** Whether a text is a time of day, as HH:MM on a 24-hour clock. */
export function isRealTime(text) {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(text);
}

export function addDays(date, days) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** The Monday of the week that a date falls in. */
export function weekOf(date) {
  return addDays(date, -((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7));
}

/** The first date that a cleaning can still be recorded for. */
export function oldestCleaning(today) {
  return addDays(today, -OLDEST_CLEANING_DAYS);
}

/** The ids of the people on a planned or recorded entry. Older entries hold a single "person". */
export function peopleOf(entry) {
  return entry.people ?? (entry.person ? [entry.person] : []);
}

/** Whether two entries say the same. Who saved them doesn't count. */
function sameEntry(a, b) {
  const key = (e) =>
    JSON.stringify([e.machine, e.cleanedOn, e.startedAt ?? "", e.endedAt ?? "", [...peopleOf(e)].sort()]);
  return key(a) === key(b);
}

/** One entry on one line, as in the files that people edit by hand. */
function inline(entry) {
  const text = (value) => (Array.isArray(value) ? `[${value.map(text).join(", ")}]` : JSON.stringify(value));
  return `{ ${Object.entries(entry).map(([key, value]) => `${JSON.stringify(key)}: ${text(value)}`).join(", ")} }`;
}

/** Checks the times. An end before the start is after midnight, unless that takes too long to be true. */
function checkTimes({ startedAt, endedAt }) {
  if ([startedAt, endedAt].some((time) => time && !isRealTime(time))) {
    throw new Rejection("Enter the times as hours and minutes.");
  }
  if (startedAt && endedAt) {
    const [start, end] = [startedAt, endedAt].map((time) => time.slice(0, 2) * 60 + Number(time.slice(3)));
    if ((end - start + 24 * 60) % (24 * 60) > LONGEST_CLEANING_HOURS * 60) {
      throw new Rejection(`The end time is before the start time, or more than ${LONGEST_CLEANING_HOURS} hours after it. Check AM and PM.`);
    }
  }
  return { ...(startedAt && { startedAt }), ...(endedAt && { endedAt }) };
}

/** Whether a cleaning was saved before times were recorded. */
export const lacksTimes = (entry) => !entry.startedAt && !entry.endedAt;

/**
 * Checks a submitted cleaning. The result still lacks anyone whose initials were typed, since
 * they may not have an id yet. A correction that keeps its date may be of any age, and may leave
 * out the times if the saved cleaning is from before they were recorded.
 */
export function validateCleaning(form, { machines, people, today }, original) {
  const timesNeeded = !original || !lacksTimes(original) || form.startedAt || form.endedAt;
  const missing = [
    !form.machine && "the machine",
    !form.people.length && !form.newPerson && "who cleaned it",
    !form.cleanedOn && "the date",
    timesNeeded && !form.startedAt && "the start time",
    timesNeeded && !form.endedAt && "the end time",
  ].filter(Boolean);
  if (missing.length) throw new Rejection(`Still to fill in: ${missing.join(", ")}.`);
  const machine = machines.find((m) => m.id === form.machine);
  if (!machine) throw new Rejection("Choose a machine from the list.");
  if (form.people.some((id) => !people.some((p) => p.id === id))) {
    throw new Rejection("Choose people from the list.");
  }
  if (form.newPerson) checkName(form.newPerson);
  if (!isRealDate(form.cleanedOn)) throw new Rejection("Enter the date it was cleaned.");
  if (form.cleanedOn > today) throw new Rejection("The date is in the future.");
  if (form.cleanedOn < oldestCleaning(today) && form.cleanedOn !== original?.cleanedOn) {
    throw new Rejection(`The date is more than ${OLDEST_CLEANING_DAYS} days ago. Check the year.`);
  }
  return { machine: machine.id, people: [...new Set(form.people)], cleanedOn: form.cleanedOn, ...checkTimes(form) };
}

/** The cleanings in a week's file, which may be missing or hold only a placeholder. */
export function cleaningsIn(file) {
  return file && file.placeholder !== true ? file.cleanings : [];
}

function weekText(week, cleanings) {
  const lines = cleanings.map((c) => `    ${inline(c)}`);
  const list = lines.length ? `[\n${lines.join(",\n")}\n  ]` : "[]";
  return `{\n  "week": ${JSON.stringify(week)},\n  "cleanings": ${list}\n}\n`;
}

export function findCleaning(file, machine) {
  return cleaningsIn(file).find((c) => c.machine === machine);
}

/**
 * The new contents of a week's file with a cleaning added, or null if exactly that one is in it.
 * A placeholder week is replaced. Another cleaning of the same machine is never overwritten.
 */
export function addToWeek(file, entry) {
  const earlier = findCleaning(file, entry.machine);
  if (earlier && sameEntry(earlier, entry)) return null;
  const week = weekOf(entry.cleanedOn);
  if (earlier) {
    throw new Rejection(`That machine already has a different record for the week of ${week}. Edit that one instead.`);
  }
  return weekText(week, [...cleaningsIn(file), entry]);
}

/**
 * The new contents of a week's file with one cleaning replaced, or removed if there is no
 * replacement. Refused if the cleaning is no longer what the person was looking at.
 */
export function changeInWeek(file, week, original, replacement) {
  const cleanings = cleaningsIn(file);
  const index = cleanings.findIndex((c) => sameEntry(c, original));
  if (index < 0) throw new Rejection("This record was changed in the meantime. Open it again from the cleaning page.");
  if (replacement && sameEntry(original, replacement)) return null;
  if (replacement && cleanings.some((c, i) => i !== index && c.machine === replacement.machine)) {
    throw new Rejection("That machine already has a different record for that week. Edit that one instead.");
  }
  return weekText(week, cleanings.toSpliced(index, 1, ...(replacement ? [replacement] : [])));
}

/** Whether a week, named by its Monday, can be planned: this week or up to a year ahead. */
export function canPlan(week, today) {
  return week >= weekOf(today) && week <= addDays(weekOf(today), FURTHEST_PLAN_DAYS);
}

/** The Mondays of all weeks that can be planned, starting with this week. */
export function plannableWeeks(today) {
  const weeks = [];
  for (let week = weekOf(today); canPlan(week, today); week = addDays(week, 7)) weeks.push(week);
  return weeks;
}

/** Checks a submitted plan: for each machine to clean, the ids of the people. */
export function validatePlan(week, turns, { machines, people, today }) {
  if (!isRealDate(week) || weekOf(week) !== week || !canPlan(week, today)) {
    throw new Rejection("That week can't be planned. Choose this week or a later one.");
  }
  const undecided = turns.filter((turn) => !turn.people.length).map((turn) => machines.find((m) => m.id === turn.machine)?.name);
  if (undecided.some(Boolean)) throw new Rejection(`Still to fill in: who cleans ${undecided.filter(Boolean).join(", ")}.`);
  return turns.map((turn) => {
    if (!machines.some((m) => m.id === turn.machine)) throw new Rejection("Choose machines from the list.");
    if (turn.people.some((id) => !people.some((p) => p.id === id))) {
      throw new Rejection("Choose people from the list.");
    }
    return { machine: turn.machine, people: [...new Set(turn.people)] };
  });
}

/**
 * A week's plan after a save. Machines that the form didn't show, such as those already cleaned,
 * keep what was planned for them. In the order of the machines.
 */
export function withUnshown(current, turns, shown, machines) {
  const place = (turn) => machines.findIndex((m) => m.id === turn.machine);
  return [...current.filter((turn) => !shown.includes(turn.machine)), ...turns].sort((a, b) => place(a) - place(b));
}

/** The latest cleaning of each machine, by the machine's id, from the files of some weeks. */
export function lastCleanings(files) {
  const last = {};
  for (const cleaning of files.flatMap(cleaningsIn)) {
    if (!last[cleaning.machine] || cleaning.cleanedOn > last[cleaning.machine].cleanedOn) last[cleaning.machine] = cleaning;
  }
  return last;
}

/** The machines, starting with those without a cleaning and then the one cleaned longest ago. */
export function oldestFirst(machines, last) {
  const day = ({ id }) => last[id]?.cleanedOn ?? "";
  return machines.toSorted((a, b) => (day(a) < day(b) ? -1 : day(a) > day(b) ? 1 : 0));
}

export function daysBetween(from, to) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
}

/**
 * A plan for a week from the weeks before it: as many machines as the latest planned week had,
 * the ones cleaned longest ago first. Each goes to the people who cleaned it last, or else to
 * those last planned for it. Machines already cleaned that week count, but are left out.
 */
export function suggestPlan(weeks, week, { machines, people }, last, cleaned = []) {
  const earlier = Object.keys(weeks).filter((w) => w < week && weeks[w].length).sort().reverse();
  const count = earlier.length ? weeks[earlier[0]].length : machines.length;
  const offered = people.filter((p) => !p.hidden).map((p) => p.id);
  const peopleFor = (id) =>
    [last[id], ...earlier.map((w) => weeks[w].find((turn) => turn.machine === id))]
      .map((entry) => (entry ? peopleOf(entry).filter((person) => offered.includes(person)) : []))
      .find((ids) => ids.length);
  return oldestFirst(machines, last)
    .filter(({ id }) => !cleaned.includes(id))
    .slice(0, Math.max(0, count - cleaned.length))
    .map(({ id }) => ({ machine: id, ...(peopleFor(id) && { people: peopleFor(id) }) }));
}

/** Who chose a week's plan: "auto", "hand", or null if there is none. A week cleared by hand stays empty. */
function chosenBy(schedule, week) {
  return schedule.chosenBy?.[week] ?? (schedule.weeks?.[week]?.length ? "hand" : null);
}

/** Like replaceWeek, with the suggested plan. Null as well if someone chose that week's plan by hand. */
export function fillWeek(schedule, week, lists, last) {
  if (chosenBy(schedule, week) === "hand") return null;
  return replaceWeek(schedule, week, suggestPlan(schedule.weeks ?? {}, week, lists, last), "auto");
}

/** The new contents of data/schedule.json with one week replaced, or null if nothing changes. */
export function replaceWeek(schedule, week, turns, by = "hand") {
  const current = schedule.weeks?.[week];
  const same = current?.length === turns.length && current.every((turn, i) => sameEntry(turn, turns[i]));
  if (same && (chosenBy(schedule, week) ?? by) === by) return null;
  // Only what the plan itself doesn't tell is written down. See chosenBy.
  const { [week]: _, ...marks } = schedule.chosenBy ?? {};
  if (by === "auto" || !turns.length) marks[week] = by;
  const weeks = Object.entries({ ...schedule.weeks, [week]: turns }).sort(([a], [b]) => (a < b ? -1 : 1));
  const weekLines = weeks.map(([key, list]) => {
    const body = list.length ? `[\n${list.map((turn) => `      ${inline(turn)}`).join(",\n")}\n    ]` : "[]";
    return `    ${JSON.stringify(key)}: ${body}`;
  });
  const fields = Object.entries({ ...schedule, weeks, chosenBy: marks }).filter(([key]) => key !== "chosenBy" || Object.keys(marks).length).map(([key, value]) =>
    key === "weeks" ? `  "weeks": {\n${weekLines.join(",\n")}\n  }` : `  ${JSON.stringify(key)}: ${JSON.stringify(value)}`,
  );
  return `{\n${fields.join(",\n")}\n}\n`;
}
