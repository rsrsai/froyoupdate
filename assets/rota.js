// Date and rotation rules. The data format is described in README.md.
// Dates are "YYYY-MM-DD" strings, and a week is named by its Monday.

const DAY = 86400000;
const toMs = (date) => Date.parse(`${date}T00:00:00Z`);

export function addDays(date, days) {
  return new Date(toMs(date) + days * DAY).toISOString().slice(0, 10);
}

export function mondayOf(date) {
  const weekday = new Date(toMs(date)).getUTCDay(); // 0 is Sunday
  return addDays(date, -((weekday + 6) % 7));
}

export function todayIn(timeZone, now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(now);
  const get = (type) => parts.find((part) => part.type === type).value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}

// Whose turn it is, or null before the rotation starts or when a list is empty.
export function planFor(week, { startWeek, machineOrder, personOrder }) {
  const n = Math.round((toMs(week) - toMs(startWeek)) / (7 * DAY));
  if (!(n >= 0) || !machineOrder.length || !personOrder.length) return null;
  return {
    machine: machineOrder[n % machineOrder.length],
    person: personOrder[n % personOrder.length],
  };
}

// Opens the recording form with the known values filled in. The form asks for
// the date when cleanedOn is left out.
export function recordLink(recorderUrl, { machine, person, cleanedOn }) {
  const url = new URL(recorderUrl);
  url.searchParams.set("machine", machine);
  url.searchParams.set("person", person);
  if (cleanedOn) url.searchParams.set("cleaned_on", cleanedOn);
  return url.href;
}
