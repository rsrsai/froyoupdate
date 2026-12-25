// The rules for what may be recorded. No network access here, so it is easy to test.

const DAY_MS = 24 * 60 * 60 * 1000;

/** A problem to show to the person filling in the form. */
export class Rejection extends Error {}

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

/** The Monday of the week that a date falls in. */
export function weekOf(date) {
  const start = new Date(`${date}T00:00:00Z`);
  return new Date(start.getTime() - ((start.getUTCDay() + 6) % 7) * DAY_MS).toISOString().slice(0, 10);
}

/** Checks a submitted form and returns the record to save. */
export function validate(form, { machines, people, startWeek, today }) {
  const machine = machines.find((m) => m.id === form.machine);
  if (!machine) throw new Rejection("Choose a machine from the list.");
  const person = people.find((p) => p.id === form.person);
  if (!person) throw new Rejection("Choose who cleaned it from the list.");
  if (!isRealDate(form.cleanedOn)) throw new Rejection("Enter the date it was cleaned.");
  if (form.cleanedOn > today) throw new Rejection("The date is in the future.");
  if (form.cleanedOn < startWeek) throw new Rejection(`The date is before records began on ${startWeek}.`);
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
