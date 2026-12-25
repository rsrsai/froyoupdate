// Date, planning and link rules. The data format is described in README.md.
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

// Joins what was planned for a week with what was cleaned. Each machine appears
// once per cleaning; a planned machine with no record has cleaning: null.
export function weekEntries(turns, cleanings) {
  const planned = turns.flatMap(({ machine, person }) => {
    const done = cleanings.filter((cleaning) => cleaning.machine === machine);
    return done.length
      ? done.map((cleaning) => ({ machine, person: cleaning.person, cleaning }))
      : [{ machine, person, cleaning: null }];
  });
  const extra = cleanings
    .filter(({ machine }) => !turns.some((turn) => turn.machine === machine))
    .map((cleaning) => ({ machine: cleaning.machine, person: cleaning.person, cleaning }));
  return [...planned, ...extra];
}

// Links to the forms in the recording service. A value that is not known yet is
// left out, and the form asks for it.
export function recordLink(recorderUrl, { machine, person, cleanedOn }) {
  const url = new URL("/", recorderUrl);
  url.searchParams.set("machine", machine);
  if (person) url.searchParams.set("person", person);
  if (cleanedOn) url.searchParams.set("cleaned_on", cleanedOn);
  return url.href;
}

export const peopleLink = (recorderUrl) => new URL("/people", recorderUrl).href;

export function planLink(recorderUrl, week) {
  const url = new URL("/plan", recorderUrl);
  url.searchParams.set("week", week);
  return url.href;
}
