// The HTML that users and the admin see.

import { addDays, canPlan, daysBetween, lacksTimes, oldestCleaning, oldestFirst, plannableWeeks, peopleOf, weekOf } from "./record.mjs";

/** The public cleaning page, which links to these forms. */
const CLEANING_PAGE = "https://rsrsai.github.io/froyoupdate/";

/** Signs out of this service. Cloudflare Access answers at this address, not the recorder. */
const SIGN_OUT = "/cdn-cgi/access/logout";

/** What the service can do, shown as tabs on every page. */
const TABS = [
  { address: "/", name: "Record" },
  { address: "/plan", name: "Plan", adminOnly: true },
  { address: "/edit", name: "Edit", adminOnly: true },
  { address: "/people", name: "People", adminOnly: true },
  { address: CLEANING_PAGE, name: "Main page" },
];

/**
 * Tapping an empty time fills in the current time where the machines are, and opens the clock.
 * Browsers can't require one box out of several, so that is added here. The service checks it all again.
 */
const FORM_SCRIPT = `
for (const input of document.querySelectorAll("input[type=time]")) {
  input.addEventListener("click", () => {
    if (!input.value) {
      const { timeZone } = input.dataset;
      input.value = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date());
    }
    try { input.showPicker(); } catch { /* Browsers without a clock let people type. */ }
  });
}
function checkBoxes() {
  for (const group of document.querySelectorAll("fieldset[data-needs]")) {
    const machine = group.parentElement.querySelector(":scope > input[type=checkbox]");
    const needed = machine ? machine.checked : !group.form.elements.new_person.value.trim();
    const boxes = [...group.querySelectorAll("input")];
    boxes[0]?.setCustomValidity(needed && !boxes.some((box) => box.checked) ? group.dataset.needs : "");
  }
}
document.addEventListener("input", checkBoxes);
window.addEventListener("pageshow", checkBoxes);
`;

const STYLE = `
:root { color-scheme: light dark; --bg: light-dark(#fff, #241019); --ink: light-dark(#2b1019, #fbeaf0); --soft: light-dark(#6f4a58, #d3aebc); }
* { box-sizing: border-box; }
body { margin: 0 auto; max-width: 30rem; padding: 2rem 1rem; background: var(--bg); color: var(--ink); font: 1rem/1.5 ui-rounded, "SF Pro Rounded", "Segoe UI", system-ui, sans-serif; overflow-wrap: anywhere; }
h1 { margin: 0 0 1rem; line-height: 1.2; }
form { display: grid; gap: 1.25rem; }
label { display: grid; gap: .25rem; font-weight: 700; }
select, input { width: 100%; min-height: 48px; padding: 8px 12px; border: 1px solid var(--soft); border-radius: 10px; background: var(--bg); color: inherit; font: inherit; }
button { min-height: 48px; border: 0; border-radius: 24px; background: #ffc94d; color: #2b1019; font: inherit; font-weight: 700; cursor: pointer; }
:focus-visible { outline: 3px solid currentColor; outline-offset: 3px; }
a { color: inherit; }
nav { display: flex; justify-content: space-between; gap: 1rem; margin-bottom: 1.25rem; }
.tabs { flex-wrap: wrap; justify-content: flex-start; gap: 0 .25rem; margin: -1rem 0 1.5rem; border-bottom: 1px solid var(--soft); }
.tabs a { display: flex; align-items: center; min-height: 48px; padding: 0 8px; border-bottom: 4px solid transparent; text-decoration: none; }
.tabs a:hover { text-decoration: underline; }
.tabs a[aria-current] { border-color: #b3174f; border-color: light-dark(#b3174f, #ffc94d); font-weight: 700; }
.records { display: grid; gap: .5rem; margin: 0 0 1.5rem; padding: 0; list-style: none; }
.records a { display: block; padding: 10px 12px; border: 1px solid var(--soft); border-radius: 10px; }
h2 { margin: 0 0 .5rem; font-size: 1.1rem; }
fieldset { margin: 0; padding: 0; border: 0; }
legend { padding: 0; margin-bottom: .25rem; font-weight: 700; }
.ticks { display: grid; grid-template-columns: repeat(auto-fill, minmax(8.5rem, 1fr)); gap: .5rem; }
.tick { display: flex; align-items: center; gap: .6rem; min-height: 48px; padding: 8px 12px; border: 1px solid var(--soft); border-radius: 10px; font-weight: 400; cursor: pointer; }
.tick input { flex: none; width: 20px; min-height: 20px; margin: 0; accent-color: #b3174f; }
.machine > .tick { font-weight: 700; }
.machine > .who { margin: .5rem 0 0 1.5rem; }
.machine > input:not(:checked) ~ .who { display: none; }
.machine { position: relative; }
.machine > input { position: absolute; left: 12px; top: 14px; width: 20px; min-height: 20px; margin: 0; accent-color: #b3174f; }
.machine > input + .tick { padding-left: 44px; }
.times { display: grid; grid-template-columns: 1fr 1fr; gap: .5rem; }
.times input { min-width: 0; }
.hint { margin: .25rem 0 0; color: var(--soft); }
.person { display: grid; gap: .75rem; padding: 12px; border: 1px solid var(--soft); border-radius: 10px; }
.person label { font-weight: 400; }
.age { display: inline-block; margin-left: .25rem; padding: 1px 9px; border-radius: 10px; background: var(--ink); color: var(--bg); font-size: .8125rem; }
.picker { margin-bottom: 1.25rem; gap: .5rem; }
button.plain, button.remove { border: 2px solid currentColor; background: none; color: inherit; }
.back { margin-top: 2rem; }
.problem { margin: 0 0 1.25rem; padding: 12px 16px; border-radius: 10px; background: #8f123f; color: #fff; }
`;

function escape(value) {
  return String(value).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function tabBar(current, user) {
  const links = TABS.filter((tab) => !tab.adminOnly || user?.admin).map(
    ({ address, name }) => `<a href="${address}"${address === current ? ' aria-current="page"' : ""}>${name}</a>`,
  );
  return `<nav class="tabs" aria-label="Forms">${links.join("")}</nav>`;
}

/** A page to render. The tab is the address of the form that it belongs to, or null if none. */
function respond(tab, status, title, body) {
  return { tab, status, title, body };
}

/**
 * The user is { email, admin, person }, or null if nobody is signed in. The person is missing
 * if the email is linked to nobody. The email itself is never shown here.
 */
export function render({ tab, status, title, body }, user) {
  const nonce = crypto.randomUUID();
  const html = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title)}</title>
<style>${STYLE}</style>
${tabBar(tab, user)}
<h1>${escape(title)}</h1>
${body}
<p class="back"><a href="${CLEANING_PAGE}">Back to the cleaning page</a></p>
${user ? `<p>Signed in${user.person ? ` as ${escape(user.person.name)}` : ""}. <a href="${SIGN_OUT}">Sign out</a></p>` : ""}
<script nonce="${nonce}">${FORM_SCRIPT}</script>
</html>
`;
  return new Response(html, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Content-Security-Policy":
        `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'`,
      // Not "no-referrer": browsers then hide which site a form was sent from, which saving checks.
      "Referrer-Policy": "same-origin",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

function options(items, chosen) {
  const known = items.some((item) => item.id === chosen);
  return [
    `<option value=""${known ? "" : " selected"} disabled>Choose…</option>`,
    ...items.map(
      ({ id, name }) => `<option value="${escape(id)}"${id === chosen ? " selected" : ""}>${escape(name)}</option>`,
    ),
  ].join("");
}

/** A box to tick for each person. Someone no longer offered still shows where already chosen. */
function personTicks(name, people, chosen) {
  return people
    .filter((p) => !p.hidden || chosen.includes(p.id))
    .map(
      (p) =>
        `<label class="tick"><input type="checkbox" name="${escape(name)}" value="${escape(p.id)}"${chosen.includes(p.id) ? " checked" : ""}> ${escape(p.name)}</label>`,
    )
    .join("");
}

/** The names of some people, or of some machines. */
function names(items, ids) {
  const list = ids.map((id) => items.find((p) => p.id === id)?.name ?? id);
  return list.length > 1 ? `${list.slice(0, -1).join(", ")} and ${list.at(-1)}` : (list[0] ?? "");
}

/** A time such as "14:05" as "2:05 PM". */
function clock(time) {
  const format = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: "UTC" });
  return format.format(new Date(`2000-01-01T${time}:00Z`));
}

/** When a cleaning was done: its date, and its times if they were recorded. */
function when({ cleanedOn, startedAt, endedAt }) {
  if (startedAt && endedAt) return `${cleanedOn}, ${clock(startedAt)} to ${clock(endedAt)}`;
  if (startedAt) return `${cleanedOn}, from ${clock(startedAt)}`;
  return endedAt ? `${cleanedOn}, until ${clock(endedAt)}` : cleanedOn;
}

const updatedBy = (people, entry) => (entry.updatedBy ? `Updated by ${names(people, [entry.updatedBy])}.` : "");

function problemNote(problem) {
  return problem ? `<p class="problem" role="alert">${escape(problem)}</p>` : "";
}

function cleaningFields({ machines, people, today, timezone }, values, oldest, { needTimes = true } = {}) {
  const time = (name, label, value) =>
    `<label>${label} <input type="time" name="${name}" data-time-zone="${escape(timezone)}"${needTimes ? " required" : ""} value="${escape(value ?? "")}"></label>`;
  return `<label>Machine <select name="machine" required>${options(machines, values.machine)}</select></label>
<fieldset data-needs="Tick who cleaned it, or type their initials."><legend>Cleaned by</legend><div class="ticks">${personTicks("person", people, values.people)}</div></fieldset>
<label>Someone else? Type their initials (optional) <input name="new_person" maxlength="20" autocomplete="off" value="${escape(values.newPerson)}"></label>
<label>Cleaned on <input type="date" name="cleaned_on" required min="${escape(oldest)}" max="${escape(today)}" value="${escape(values.cleanedOn)}"></label>
<div><div class="times">${time("started_at", "Start time", values.startedAt)}${time("ended_at", "End time", values.endedAt)}</div>
<p class="hint">Tap a time to fill in the current time.${needTimes ? "" : " This cleaning was saved without times, so you can leave both empty."}</p></div>`;
}

/** Lists has the latest cleaning of each machine as last. The choices say how long ago that was. */
export function formPage(lists, values, { problem, status = 200 } = {}) {
  const machines = lists.machines.map(({ id, name }) => ({ id, name: `${name} (${lastCleaned(lists.last[id], lists.today)})` }));
  return respond(
    "/",
    status,
    "Record a cleaning",
    `${problemNote(problem)}
<form method="post" action="/">
${cleaningFields({ ...lists, machines }, values, oldestCleaning(lists.today))}
<button>Save</button>
</form>`,
  );
}

/** Weeks are { week, cleanings }, newest first. Older is the Monday to continue before, if there are more. */
export function editListPage({ machines, people }, weeks, older) {
  const machineName = (id) => machines.find((m) => m.id === id)?.name ?? id;
  const sections = weeks.map(({ week, cleanings }) => {
    const items = cleanings.map((c) => {
      const address = `/edit?${new URLSearchParams({ week, machine: c.machine })}`;
      const text = `${machineName(c.machine)}, cleaned by ${names(people, peopleOf(c))} on ${when(c)}. ${updatedBy(people, c)}`.trim();
      return `<li><a href="${escape(address)}">${escape(text)}</a></li>`;
    });
    return `<h2>${escape(weekRange(week))}</h2>\n<ul class="records">${items.join("")}</ul>`;
  });
  return respond(
    "/edit",
    200,
    "Edit a cleaning",
    `${sections.length ? `<p>Choose a cleaning to correct or remove.</p>\n${sections.join("\n")}` : "<p>There are no saved cleanings here.</p>"}
${older ? `<p><a href="/edit?before=${escape(older)}">Older cleanings</a></p>` : ""}`,
  );
}

/** The original is the saved cleaning that is being corrected, and values is what the form shows. */
export function editPage(lists, original, values, { problem, status = 200 } = {}) {
  const oldest = [oldestCleaning(lists.today), original.cleanedOn].sort()[0];
  return respond(
    "/edit",
    status,
    "Edit a cleaning",
    `${problemNote(problem)}
${original.updatedBy ? `<p>${escape(updatedBy(lists.people, original))}</p>` : ""}
<form method="post" action="/edit">
<input type="hidden" name="week" value="${escape(weekOf(original.cleanedOn))}">
<input type="hidden" name="original" value="${escape(JSON.stringify(original))}">
${cleaningFields(lists, values, oldest, { needTimes: !lacksTimes(original) })}
<button name="action" value="save">Save changes</button>
<button name="action" value="remove" class="remove" formnovalidate>Remove this record</button>
</form>`,
  );
}

function sentence({ machines, people }, entry) {
  const machine = machines.find((m) => m.id === entry.machine)?.name ?? entry.machine;
  return escape(`${machine} was cleaned by ${names(people, peopleOf(entry))} on ${when(entry)}.`);
}

export function savedPage(lists, entry, { tab, user }) {
  const link = user.admin ? 'Add your email next to your short name on <a href="/people">People</a>.' : "Ask the admin to add your email next to your short name.";
  return respond(
    tab,
    200,
    "Saved",
    `<p>${sentence(lists, entry)} ${escape(updatedBy(lists.people, entry))}</p>
${user.person ? "" : `<p>This record can't show who saved it yet. ${link}</p>`}
<p>The cleaning page can take a few minutes to show it.</p>`,
  );
}

export function removedPage(lists, entry) {
  return respond(
    "/edit",
    200,
    "Removed",
    `<p>${sentence(lists, entry)} This record is no longer on the list.</p>
<p>The cleaning page can take a few minutes to show it.</p>`,
  );
}

export function messagePage(tab, status, title, message) {
  return respond(tab, status, title, `<p>${escape(message)}</p>`);
}

function weekLink(week, today, text) {
  return canPlan(week, today) ? `<a href="/plan?week=${escape(week)}">${escape(text)}</a>` : "<span></span>";
}

/** A week named by its Monday, such as "Dec 28 to Jan 3". */
function weekRange(week) {
  const format = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  return [week, addDays(week, 6)].map((date) => format.format(new Date(`${date}T00:00:00Z`))).join(" to ");
}

function weekPicker(week, today, weeks) {
  const choices = plannableWeeks(today).map((id, i) => {
    const when = ["This week, ", "Next week, "][i] ?? "";
    return { id, name: `${when}${weekRange(id)}${weeks[id]?.length ? " (planned)" : ""}` };
  });
  return `<form method="get" action="/plan" class="picker">
<label>Week to plan <select name="week">${options(choices, week)}</select></label>
<button class="plain">Show the chosen week</button>
</form>`;
}

function lastCleaned(cleaning, today) {
  if (!cleaning) return "No cleaning recorded";
  const days = daysBetween(cleaning.cleanedOn, today);
  return days === 0 ? "Cleaned today" : `Cleaned ${days} ${days === 1 ? "day" : "days"} ago`;
}

function cleanedNote(machines, cleaned) {
  const ids = machines.map((m) => m.id).filter((id) => cleaned.includes(id));
  return ids.length ? `<p>Already cleaned: ${escape(names(machines, ids))}.</p>` : "";
}

/**
 * Turns are the week's plan: a machine, and its people if they are decided. Cleaned are the ids of
 * the machines that are already cleaned that week, which are not offered. Last has the latest
 * cleaning of each machine. Filled says that the turns are a suggestion that isn't saved.
 */
export function planPage({ machines, people, today, weeks }, week, turns, { cleaned, last, filled }, { problem, status = 200 } = {}) {
  const offered = oldestFirst(machines, last).filter((m) => !cleaned.includes(m.id));
  const rows = offered.map(({ id, name }, i) => {
    const turn = turns.find((t) => t.machine === id);
    return `<div class="machine"><input type="checkbox" id="m${i}" name="machine" value="${escape(id)}"${turn ? " checked" : ""}>
<label class="tick" for="m${i}"><span>${escape(name)} <span class="age">${lastCleaned(last[id], today)}</span></span></label>
<fieldset class="who" data-needs="Tick who cleans ${escape(name)}."><legend>Who cleans ${escape(name)}?</legend><div class="ticks">${personTicks(`who:${id}`, people, turn ? peopleOf(turn) : [])}</div></fieldset></div>`;
  });
  return respond(
    "/plan",
    status,
    `Plan ${weekRange(week)}`,
    `${weekPicker(week, today, weeks)}
<nav>${weekLink(addDays(week, -7), today, "Earlier week")}${weekLink(addDays(week, 7), today, "Later week")}</nav>
${problemNote(problem)}
${cleanedNote(machines, cleaned)}
${offered.length ? "" : "<p>There is nothing left to plan for this week.</p>"}
${offered.length ? `<p>Tick the machines to clean, then who cleans each one. <a href="/people">Change or add people</a></p>
<p>${filled ? "The machines are filled in from past cleanings and not saved yet. Choose who cleans them, then save." : `<a href="/plan?week=${escape(week)}&amp;fill=1">Fill in from past cleanings</a>`}</p>
<form method="post" action="/plan">
<input type="hidden" name="week" value="${escape(week)}">
<input type="hidden" name="shown" value="${escape(offered.map((m) => m.id).join(" "))}">
${rows.join("\n")}
<button>Save plan</button>
</form>` : ""}`,
  );
}

export function planSavedPage({ machines, people, today }, week, turns, cleaned) {
  const items = turns.map((turn) => {
    const machine = machines.find((m) => m.id === turn.machine).name;
    return `<li>${escape(machine)}: ${escape(names(people, peopleOf(turn)) || "nobody decided yet")}</li>`;
  });
  return respond(
    "/plan",
    200,
    "Plan saved",
    `<p>For ${escape(weekRange(week))}:</p>
${items.length ? `<ul>${items.join("")}</ul>` : `<p>No ${cleaned.length ? "other " : ""}machines are planned.</p>`}
${cleanedNote(machines, cleaned)}
<p>The cleaning page can take a few minutes to show it.</p>
<nav>${weekLink(week, today, "Change this plan")}${weekLink(addDays(week, 7), today, "Plan the next week")}</nav>`,
  );
}

/**
 * Access is { emails, others, admins }: emails by person's id, addresses that belong to nobody on
 * the list, and the admins. It is null if this service can't change who signs in. Typed is what
 * the form held when it was sent, or null.
 */
export function peoplePage({ people }, access, typed, { problem, status = 200 } = {}) {
  const nameField = (name, value) =>
    `<label>Short name <input name="${escape(name)}" maxlength="40" autocomplete="off" value="${escape(value)}"></label>`;
  const emailField = (name, value) =>
    access
      ? `<label>Email <input type="email" name="${escape(name)}" maxlength="254" autocomplete="off" value="${escape(value)}"></label>`
      : "";
  const rows = people
    .filter((p) => !p.hidden)
    .map(({ id, name }) => {
      const shown = access?.emails[id] ?? "";
      const email = emailField(`email:${id}`, typed?.emails[id] ?? shown);
      const hidden = access ? `<input type="hidden" name="shown_email:${escape(id)}" value="${escape(shown)}">` : "";
      return `<fieldset class="person"><legend>${escape(name)}</legend>${nameField(`name:${id}`, typed?.names[id] ?? name)}${email}${hidden}</fieldset>`;
    });
  const added = [0, 1, 2].map((i) => {
    const { name = "", email = "" } = typed?.added[i] ?? {};
    return `<fieldset class="person"><legend>Add someone</legend>${nameField("added", name)}${emailField("added_email", email)}</fieldset>`;
  });
  const others = (access?.others ?? []).map((email) =>
    access.admins.includes(email)
      ? `<p>${escape(email)} (admin)</p>`
      : `<label class="tick"><input type="checkbox" name="remove" value="${escape(email)}"> Remove ${escape(email)}</label>`,
  );
  return respond(
    "/people",
    status,
    "People who clean",
    `${problemNote(problem)}
<p>Short names are initials or a first name. Anyone can see them on the cleaning page. A new name also replaces the old one on saved plans and cleanings, so only change a name for the same person.</p>
${
  access
    ? "<p>Everyone with an email here can sign in and record cleanings. Emails are only shown on this page. Records show the short name of whoever saved them. Clear an email to stop that person from signing in. Clear a name to stop offering it too.</p>"
    : `<p>Clear a name to stop offering it.${problem ? "" : " To add emails here, an ACCESS_TOKEN has to be set in Cloudflare first."}</p>`
}
<form method="post" action="/people">
${access ? '<input type="hidden" name="with_emails" value="1">' : ""}
${rows.join("\n")}
${added.join("\n")}
${others.length ? `<fieldset><legend>Can also sign in, without a short name</legend>${others.join("")}</fieldset>` : ""}
<button>Save people</button>
</form>`,
  );
}

export function peopleSavedPage(people, emails) {
  const items = people
    .filter((p) => !p.hidden)
    .map((p) => `<li>${escape(p.name)}${emails[p.id] ? ", can sign in" : ""}</li>`);
  return respond(
    "/people",
    200,
    "People saved",
    `${items.length ? `<ul>${items.join("")}</ul>` : "<p>Nobody is on the list.</p>"}
<p>The cleaning page can take a few minutes to show new names. New emails can sign in right away.</p>
<nav><a href="/plan">Plan this week</a><a href="/people">Change people again</a></nav>`,
  );
}
