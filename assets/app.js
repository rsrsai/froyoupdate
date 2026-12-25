import { addDays, mondayOf, peopleLink, planLink, recordLink, todayIn, weekEntries } from "./rota.js";

// The address of the recording service without a path, such as "https://example.com".
// While it is empty, the links to record a cleaning or plan a week are hidden.
const RECORDER_URL = "https://froyo-recorder.rsrs100619.workers.dev";
// The recording service refuses cleanings older than this.
const RECORD_WITHIN_DAYS = 90;
const WEEKS_PER_PAGE = 8;

const $ = (id) => document.getElementById(id);
let state;
let historyWeeks = WEEKS_PER_PAGE;
let shownWeek = null; // The week in the calendar, or null for the current week.
let latestLoad = 0;

async function getJson(path, { optional = false } = {}) {
  const response = await fetch(path, { cache: "no-cache" });
  if (optional && response.status === 404) return null;
  if (!response.ok) throw new Error(`${path} could not be loaded (${response.status}).`);
  try {
    return await response.json();
  } catch {
    throw new Error(`${path} is not valid JSON.`);
  }
}

// A record is null when no file exists, or {error} when it could not be read,
// so that a failed download is never shown as a missed cleaning.
async function getRecord(week) {
  try {
    const record = await getJson(`data/cleanings/${week}.json`, { optional: true });
    if (record && !Array.isArray(record.cleanings)) throw new Error("No cleanings list.");
    return record;
  } catch (error) {
    console.error(week, error);
    return { error: true, cleanings: [] };
  }
}

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function formatDate(date, options = { day: "numeric", month: "short" }) {
  // The year only helps when the date is more than about half a year away.
  const near = date > addDays(state.today, -180) && date < addDays(state.today, 180);
  const year = near ? undefined : "numeric";
  return new Date(`${date}T00:00:00Z`).toLocaleDateString(undefined, { ...options, year, timeZone: "UTC" });
}
const weekRange = (week) => `${formatDate(week)} to ${formatDate(addDays(week, 6))}`;
const machineName = (id) => state.machines.get(id) ?? id;
const personName = (id) => (id ? state.people.get(id) ?? id : "Nobody assigned yet");
const turnsFor = (week) => state.schedule.weeks[week] ?? [];
const longDate = { weekday: "short", day: "numeric", month: "short" };

function link(href, text, className) {
  return el("a", { className, href, target: "_blank", rel: "noopener", textContent: text });
}

// These return an empty list when there is no recording service to link to.
const markLinks = (entry, text, className, cleanedOn) =>
  RECORDER_URL ? [link(recordLink(RECORDER_URL, { ...entry, cleanedOn }), text, className)] : [];
const planLinks = (week, text, className) =>
  RECORDER_URL ? [link(planLink(RECORDER_URL, week), text, className)] : [];

function calendarTitle(week) {
  const offset = { [addDays(state.week, -7)]: "Last", [state.week]: "This", [addDays(state.week, 7)]: "Next" }[week];
  return offset ? `${offset} week’s cleaning` : `Week of ${formatDate(week, { day: "numeric", month: "long" })}`;
}

function markButton(entry, week) {
  const { today } = state;
  const canRecord = week <= today && addDays(week, 6) >= addDays(today, -RECORD_WITHIN_DAYS);
  // For an earlier week the date is not known, so the form asks for it.
  return canRecord ? markLinks(entry, "Mark as cleaned", "button", week === state.week ? today : undefined) : [];
}

// A plan is for a whole week, so machines still to clean sit above the days,
// and each cleaning sits on the day it was done.
function renderCalendar() {
  const week = shownWeek ?? state.week;
  const { today } = state;
  const record = state.records.get(week);
  const turns = turnsFor(week);
  const entries = weekEntries(turns, record?.cleanings ?? []);
  const waiting = entries.filter(({ cleaning }) => !cleaning);

  $("calendar-title").textContent = calendarTitle(week);
  $("calendar-range").textContent = weekRange(week);
  $("current-week").disabled = week === state.week;
  $("following-week").disabled = week >= lastWeek();

  let heading = "To clean on any day this week";
  if (week < state.week) heading = "Planned but not recorded";
  if (week > state.week) heading = "To clean on any day that week";
  if (record?.error) heading = "The record for this week could not be loaded. Reload the page to try again.";
  else if (!turns.length) heading = "Nothing planned";
  else if (!waiting.length) heading = "Every planned machine is cleaned";
  $("waiting-title").textContent = heading;
  $("waiting").replaceChildren(...(record?.error ? [] : waiting).map((entry) =>
    el("li", {}, el("strong", { textContent: machineName(entry.machine) }), el("span", { textContent: personName(entry.person) }), ...markButton(entry, week))));
  $("calendar-plan").replaceChildren(...(week < state.week ? [] : planLinks(week, turns.length ? "Change the plan" : "Plan the week", "plain")),
    ...(RECORDER_URL ? [link(peopleLink(RECORDER_URL), "Change people", "plain")] : []));

  $("days").replaceChildren(...Array.from({ length: 7 }, (_, i) => {
    const date = addDays(week, i);
    const day = el("li", {}, el("h2", {},
      el("span", { textContent: formatDate(date, { weekday: "short" }) }), " ",
      el("span", { className: "date", textContent: formatDate(date) })));
    if (date === today) {
      day.className = "today";
      day.setAttribute("aria-current", "date");
    }
    day.append(...entries.filter(({ cleaning }) => cleaning?.cleanedOn === date).map(({ machine, person }) =>
      el("p", { className: "cleaned" }, el("strong", { textContent: machineName(machine) }), el("span", { className: "done", textContent: `Cleaned by ${personName(person)}` }))));
    return day;
  }));
}

const lastWeek = () => [addDays(state.week, 7), ...Object.keys(state.schedule.weeks)].sort().at(-1);

async function showWeek(week) {
  shownWeek = week === state.week ? null : week;
  if (week < state.week && !state.records.has(week)) {
    const record = await getRecord(week);
    state.records.set(week, record);
    if (shownWeek !== week) return; // Another week was chosen while this one loaded.
  }
  renderCalendar();
}

function turnList(turns) {
  if (!turns.length) return el("p", { className: "undecided", textContent: "Not decided yet" });
  return el("ul", { className: "turns" }, ...turns.map(({ machine, person }) =>
    el("li", {}, el("strong", { textContent: machineName(machine) }), ` ${personName(person)}`)));
}

function renderNextWeek() {
  const next = addDays(state.week, 7);
  const turns = turnsFor(next);
  $("next-range").textContent = weekRange(next);
  $("next-turns").replaceChildren(turnList(turns), ...planLinks(next, turns.length ? "Change next week’s plan" : "Plan next week", "plain"));
}

function renderAhead() {
  const next = addDays(state.week, 7);
  const weeks = Object.keys(state.schedule.weeks).filter((week) => week > next).sort();
  $("ahead").hidden = !weeks.length;
  $("ahead-weeks").replaceChildren(...weeks.map((week) =>
    el("li", {}, el("h3", { textContent: weekRange(week) }), turnList(turnsFor(week)), ...planLinks(week, `${turnsFor(week).length ? "Change plan" : "Plan"} for ${formatDate(week)}`, "plain"))));
}

function historyRows(week) {
  const record = state.records.get(week);
  const row = (...cells) => {
    const labels = ["Week", "Machine", "Cleaned by", "Cleaned on"];
    return el("tr", {}, ...cells.map((cell, i) => {
      const td = el("td", {}, cell);
      td.dataset.label = labels[i];
      return td;
    }));
  };
  if (record?.error) return [row(weekRange(week), "Record could not be loaded", "", "")];

  const canRecord = addDays(week, 6) >= addDays(state.today, -RECORD_WITHIN_DAYS);
  return weekEntries(turnsFor(week), record?.cleanings ?? []).map((entry) => {
    const { machine, person, cleaning } = entry;
    if (cleaning) return row(weekRange(week), machineName(machine), personName(person), formatDate(cleaning.cleanedOn, longDate));
    const missed = row(
      weekRange(week),
      machineName(machine),
      person ? `Not recorded (planned: ${personName(person)})` : "Not recorded",
      (canRecord && markLinks(entry, "Record it", "plain")[0]) || "",
    );
    missed.className = "missed";
    return missed;
  });
}

function renderHistory() {
  const rows = [];
  for (let i = 1; i <= historyWeeks; i++) rows.push(...historyRows(addDays(state.week, -7 * i)));
  $("history-rows").replaceChildren(...rows);
  $("history-table").hidden = rows.length === 0;
  $("history-note").textContent =
    `${rows.length ? "Showing" : "No cleanings found in"} the last ${historyWeeks} weeks.`;
}

function render() {
  renderCalendar();
  renderNextWeek();
  renderAhead();
  renderHistory();
  $("placeholder").hidden = !state.placeholder && ![...state.records.values()].some((record) => record?.placeholder);
}

async function loadRecords(weeks) {
  return Promise.all(weeks.map(async (week) => [week, await getRecord(week)]));
}

const pastWeeks = (week, from, to) =>
  Array.from({ length: to - from }, (_, i) => addDays(week, -7 * (from + i)));

async function load() {
  const thisLoad = ++latestLoad;
  try {
    const [machines, people, schedule] = await Promise.all([
      getJson("data/machines.json"), getJson("data/people.json"), getJson("data/schedule.json"),
    ]);
    const today = todayIn(schedule.timezone);
    const week = mondayOf(today);
    const weeks = pastWeeks(week, 0, historyWeeks + 1);
    if (shownWeek && shownWeek < weeks.at(-1)) weeks.push(shownWeek);
    const records = await loadRecords(weeks);
    if (thisLoad !== latestLoad) return;
    state = {
      today,
      week,
      schedule,
      machines: new Map(machines.machines.map(({ id, name }) => [id, name])),
      people: new Map(people.people.map(({ id, name }) => [id, name])),
      records: new Map(records),
      placeholder: machines.placeholder || people.placeholder || schedule.placeholder,
    };
    render();
    $("error").hidden = true;
    $("content").hidden = false;
  } catch (error) {
    if (thisLoad !== latestLoad) return;
    console.error(error);
    $("error").textContent = `The cleaning data could not be loaded. ${error.message}`;
    $("error").hidden = false;
  }
  $("loading").hidden = true;
}

$("previous-week").addEventListener("click", () => showWeek(addDays(shownWeek ?? state.week, -7)));
$("current-week").addEventListener("click", () => showWeek(state.week));
$("following-week").addEventListener("click", () => showWeek(addDays(shownWeek ?? state.week, 7)));

$("older").addEventListener("click", async () => {
  $("older").disabled = true;
  const { week } = state;
  const added = await loadRecords(pastWeeks(week, historyWeeks + 1, historyWeeks + WEEKS_PER_PAGE + 1));
  historyWeeks += WEEKS_PER_PAGE;
  for (const [key, record] of added) state.records.set(key, record);
  render();
  $("older").disabled = false;
});

// Someone may leave the page open for days, so read the data again on return.
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) load();
});

load();
