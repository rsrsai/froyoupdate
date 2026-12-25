import { addDays, mondayOf, planLink, recordLink, todayIn, weekEntries } from "./rota.js";

// The address of the recording service without a path, such as "https://example.com".
// While it is empty, the links to record a cleaning or plan a week are hidden.
const RECORDER_URL = "https://froyo-recorder.rsrs100619.workers.dev";
// The recording service refuses cleanings older than this.
const RECORD_WITHIN_DAYS = 90;
const WEEKS_PER_PAGE = 8;

const $ = (id) => document.getElementById(id);
let state;
let historyWeeks = WEEKS_PER_PAGE;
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

function renderThisWeek() {
  const { week, today, records } = state;
  const record = records.get(week);
  const entries = weekEntries(turnsFor(week), record?.cleanings ?? []);
  $("this-range").textContent = weekRange(week);

  $("this-turns").replaceChildren(...entries.map((entry) => {
    const item = el("li", {}, el("p", { className: "machine", textContent: machineName(entry.machine) }));
    if (entry.cleaning) {
      item.append(el("p", { className: "done", textContent: `Cleaned by ${personName(entry.person)} on ${formatDate(entry.cleaning.cleanedOn, longDate)}` }));
    } else {
      item.append(el("p", { textContent: personName(entry.person) }));
      if (!record?.error) {
        item.append(el("p", { className: "small", textContent: "Not marked as cleaned yet" }), ...markLinks(entry, "Mark as cleaned", "button", today));
      }
    }
    return item;
  }));

  const note = [];
  if (!entries.length) note.push(el("p", { className: "machine", textContent: "Nothing planned this week" }));
  if (record?.error) note.push(el("p", { textContent: "This week’s record could not be loaded. Reload the page to try again." }));
  note.push(...planLinks(week, turnsFor(week).length ? "Change this week’s plan" : "Plan this week", "plain"));
  $("this-note").replaceChildren(...note);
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
  renderThisWeek();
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
    const records = await loadRecords(pastWeeks(week, 0, historyWeeks + 1));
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
