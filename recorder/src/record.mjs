// The rules for what may be recorded. No network access here, so it is easy to test.

const DAY_MS = 24 * 60 * 60 * 1000;
const OLDEST_CLEANING_DAYS = 90;
const FURTHEST_PLAN_DAYS = 371; // 53 weeks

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

/** Checks a submitted form and returns the record to save. */
export function validate(form, { machines, people, today }) {
  const machine = machines.find((m) => m.id === form.machine);
  if (!machine) throw new Rejection("Choose a machine from the list.");
  // Typed initials win, because the link from the cleaning page already chooses someone.
  const person = form.newPerson
    ? { name: checkName(form.newPerson) }
    : people.find((p) => p.id === form.person);
  if (!person) throw new Rejection("Choose who cleaned it, or type their initials.");
  if (!isRealDate(form.cleanedOn)) throw new Rejection("Enter the date it was cleaned.");
  if (form.cleanedOn > today) throw new Rejection("The date is in the future.");
  if (form.cleanedOn < oldestCleaning(today)) {
    throw new Rejection(`The date is more than ${OLDEST_CLEANING_DAYS} days ago. Check the year.`);
  }
  return { machine, person, cleanedOn: form.cleanedOn, week: weekOf(form.cleanedOn) };
}

/**
 * The new contents of a week's file, or null if this exact cleaning is already in it.
 * A placeholder week is replaced. A record is never overwritten.
 */
export function addToWeek(existing, { machine, person, cleanedOn, week }) {
  const cleanings = existing && existing.placeholder !== true ? existing.cleanings : [];
  const earlier = cleanings.find((c) => c.machine === machine.id);
  if (earlier) {
    if (earlier.person === person.id && earlier.cleanedOn === cleanedOn) return null;
    throw new Rejection(
      `${machine.name} already has a different record for the week of ${week}. Ask whoever runs the page to correct it.`,
    );
  }
  const lines = [...cleanings, { machine: machine.id, person: person.id, cleanedOn }].map(
    (c) => `    { "machine": ${JSON.stringify(c.machine)}, "person": ${JSON.stringify(c.person)}, "cleanedOn": ${JSON.stringify(c.cleanedOn)} }`,
  );
  return `{\n  "week": ${JSON.stringify(week)},\n  "cleanings": [\n${lines.join(",\n")}\n  ]\n}\n`;
}

/** Whether a week, named by its Monday, can be planned: this week or up to a year ahead. */
export function canPlan(week, today) {
  return week >= weekOf(today) && week <= addDays(weekOf(today), FURTHEST_PLAN_DAYS);
}

/**
 * Checks a submitted plan. Choices map each machine id to "" (not this week),
 * "undecided" (planned, nobody chosen yet) or "person:<id>".
 */
export function validatePlan(week, choices, { machines, people, today }) {
  if (!isRealDate(week) || weekOf(week) !== week || !canPlan(week, today)) {
    throw new Rejection("That week can't be planned. Choose this week or a later one.");
  }
  const turns = [];
  for (const machine of machines) {
    const choice = choices[machine.id];
    if (choice === "") continue;
    if (choice === "undecided") {
      turns.push({ machine: machine.id });
      continue;
    }
    const person = people.find((p) => `person:${p.id}` === choice);
    if (!person) throw new Rejection(`Choose an answer for ${machine.name}.`);
    turns.push({ machine: machine.id, person: person.id });
  }
  return turns;
}

/** The new contents of data/schedule.json with one week replaced, or null if nothing changes. */
export function replaceWeek(schedule, week, turns) {
  if (JSON.stringify(schedule.weeks?.[week]) === JSON.stringify(turns)) return null;
  const weeks = Object.entries({ ...schedule.weeks, [week]: turns }).sort(([a], [b]) => (a < b ? -1 : 1));
  const inline = (turn) =>
    `{ ${Object.entries(turn).map(([key, value]) => `${JSON.stringify(key)}: ${JSON.stringify(value)}`).join(", ")} }`;
  const weekLines = weeks.map(([key, list]) => {
    const body = list.length ? `[\n${list.map((turn) => `      ${inline(turn)}`).join(",\n")}\n    ]` : "[]";
    return `    ${JSON.stringify(key)}: ${body}`;
  });
  const fields = Object.entries({ ...schedule, weeks }).map(([key, value]) =>
    key === "weeks" ? `  "weeks": {\n${weekLines.join(",\n")}\n  }` : `  ${JSON.stringify(key)}: ${JSON.stringify(value)}`,
  );
  return `{\n${fields.join(",\n")}\n}\n`;
}
