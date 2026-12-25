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

// Fills in the form in .github/ISSUE_TEMPLATE/record-cleaning.yml.
export function recordLink(repo, { machine, machineName, person, cleanedOn }) {
  const params = {
    template: "record-cleaning.yml",
    title: `Cleaned: ${machineName}`,
    machine,
    person,
    cleaned_on: cleanedOn,
  };
  const query = Object.entries(params)
    .filter(([, value]) => value)
    .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
    .join("&");
  return `${repo}/issues/new?${query}`;
}
