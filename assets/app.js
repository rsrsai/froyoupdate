import { addDays, mondayOf, planFor, recordLink, todayIn } from "./rota.js";

// The full address of the recording form, such as "https://example.com/record".
// While it is empty, the "Mark as cleaned" and "Record it" links are hidden.
const RECORDER_URL = "";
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
  const year = date.slice(0, 4) === state.today.slice(0, 4) ? undefined : "numeric";
  return new Date(`${date}T00:00:00Z`).toLocaleDateString(undefined, { ...options, year, timeZone: "UTC" });
}
const weekRange = (week) => `${formatDate(week)} to ${formatDate(addDays(week, 6))}`;
const machineName = (id) => state.machines.get(id) ?? id;
const personName = (id) => state.people.get(id) ?? id;

function markLink(plan, text, cleanedOn) {
  return el("a", {
    className: "mark",
    href: recordLink(RECORDER_URL, { ...plan, cleanedOn }),
    target: "_blank",
    rel: "noopener",
    textContent: text,
  });
}

function cleaningLine({ machine, person, cleanedOn }) {
  return `${personName(person)} cleaned ${machineName(machine)} on ${formatDate(cleanedOn, { weekday: "long", day: "numeric", month: "short" })}.`;
}

function renderThisWeek() {
  const { week, plan, records } = state;
  const record = records.get(week);
  const cleanings = record?.cleanings ?? [];
  const planDone = plan && cleanings.some((cleaning) => cleaning.machine === plan.machine);

  $("this-range").textContent = weekRange(week);
  const { startWeek } = state.rotation;
  $("this-machine").textContent = plan ? machineName(plan.machine) : "Nobody is scheduled";
  $("this-person").textContent = plan
    ? `${personName(plan.person)}’s turn to clean`
    : week < startWeek ? `The rotation starts on ${formatDate(startWeek, { weekday: "long", day: "numeric", month: "long" })}` : "";

  const status = [];
  if (record?.error) {
    status.push(el("p", { textContent: "This week’s record could not be loaded. Reload the page to try again." }));
  } else {
    status.push(...cleanings.map((cleaning) => el("p", { className: "done", textContent: cleaningLine(cleaning) })));
    if (plan && !planDone) {
      status.push(el("p", { textContent: "Not marked as cleaned yet" }));
      if (RECORDER_URL) {
        status.push(
          markLink(plan, "Mark as cleaned", state.today),
          el("p", { className: "hint", textContent: "The page can take a few minutes to update." }),
        );
      }
    }
  }
  $("this-status").replaceChildren(...status);
}

function renderNextWeek() {
  const next = addDays(state.week, 7);
  const plan = planFor(next, state.rotation);
  $("next-range").textContent = weekRange(next);
  $("next-person").textContent = plan ? personName(plan.person) : "Nobody is scheduled";
  $("next-machine").textContent = plan ? machineName(plan.machine) : "";
}

function historyRows(week) {
  const record = state.records.get(week);
  const plan = planFor(week, state.rotation);
  const row = (...cells) => {
    const labels = ["Week", "Machine", "Cleaned by", "Cleaned on"];
    return el("tr", {}, ...cells.map((cell, i) => {
      const td = el("td", {}, cell);
      td.dataset.label = labels[i];
      return td;
    }));
  };
  if (record?.error) return [row(weekRange(week), "Record could not be loaded", "", "")];

  const rows = (record?.cleanings ?? []).map(({ machine, person, cleanedOn }) =>
    row(weekRange(week), machineName(machine), personName(person), formatDate(cleanedOn, { weekday: "short", day: "numeric", month: "short" })));
  if (plan && !record?.cleanings.some(({ machine }) => machine === plan.machine)) {
    const missed = row(
      weekRange(week),
      machineName(plan.machine),
      `Not recorded (${personName(plan.person)}’s turn)`,
      RECORDER_URL ? markLink(plan, "Record it") : "",
    );
    missed.className = "missed";
    rows.push(missed);
  }
  return rows;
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
    const [machines, people, rotation] = await Promise.all([
      getJson("data/machines.json"), getJson("data/people.json"), getJson("data/rotation.json"),
    ]);
    const today = todayIn(rotation.timezone);
    const week = mondayOf(today);
    const records = await loadRecords(pastWeeks(week, 0, historyWeeks + 1));
    if (thisLoad !== latestLoad) return;
    state = {
      today,
      week,
      rotation,
      plan: planFor(week, rotation),
      machines: new Map(machines.machines.map(({ id, name }) => [id, name])),
      people: new Map(people.people.map(({ id, name }) => [id, name])),
      records: new Map(records),
      placeholder: machines.placeholder || people.placeholder || rotation.placeholder,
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
