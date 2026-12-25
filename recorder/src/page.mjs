// The HTML that cleaners and the planner see.

import { addDays, canPlan, oldestCleaning } from "./record.mjs";

/** The public cleaning page, which links to these forms. */
const CLEANING_PAGE = "https://rsrsai.github.io/froyoupdate/";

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
.back { margin-top: 2rem; }
.problem { margin: 0 0 1.25rem; padding: 12px 16px; border-radius: 10px; background: #8f123f; color: #fff; }
`;

function escape(value) {
  return String(value).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function respond(status, title, body) {
  const html = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title)}</title>
<style>${STYLE}</style>
<h1>${escape(title)}</h1>
${body}
<p class="back"><a href="${CLEANING_PAGE}">Back to the cleaning page</a></p>
</html>
`;
  return new Response(html, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Content-Security-Policy":
        "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
      "Referrer-Policy": "no-referrer",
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

/** People to choose from. Someone no longer offered still shows where they are already chosen. */
function offered(people, chosen) {
  return people.filter((p) => !p.hidden || p.id === chosen);
}

function problemNote(problem) {
  return problem ? `<p class="problem" role="alert">${escape(problem)}</p>` : "";
}

// The hidden name lets a password manager keep the two codes apart.
function codeField(account, label) {
  return `<input name="account" value="${account}" autocomplete="username" hidden>
<label>${label} <input type="password" name="code" required autocomplete="current-password"></label>`;
}

export function formPage({ machines, people, today }, values, { problem, status = 200 } = {}) {
  return respond(
    status,
    "Record a cleaning",
    `${problemNote(problem)}
<form method="post" action="/">
<label>Machine <select name="machine" required>${options(machines, values.machine)}</select></label>
<label>Cleaned by <select name="person">${options(offered(people, values.person), values.person)}</select></label>
<label>Not on the list? Type their initials <input name="new_person" maxlength="20" autocomplete="off" value="${escape(values.newPerson)}"></label>
<label>Cleaned on <input type="date" name="cleaned_on" required min="${escape(oldestCleaning(today))}" max="${escape(today)}" value="${escape(values.cleanedOn)}"></label>
${codeField("cleaner", "Code")}
<button>Save</button>
</form>`,
  );
}

export function savedPage({ machine, person, cleanedOn }) {
  return respond(
    200,
    "Saved",
    `<p>${escape(machine.name)} was cleaned by ${escape(person.name)} on ${escape(cleanedOn)}.</p>
<p>The cleaning page can take a few minutes to show it.</p>`,
  );
}

export function messagePage(status, title, message) {
  return respond(status, title, `<p>${escape(message)}</p>`);
}

function weekLink(week, today, text) {
  return canPlan(week, today) ? `<a href="/plan?week=${escape(week)}">${escape(text)}</a>` : "<span></span>";
}

/** Choices are in the form that validatePlan takes. */
export function planPage({ machines, people, today }, week, choices, { problem, status = 200 } = {}) {
  const rows = machines.map(({ id, name }) => {
    const answers = [
      { id: "", name: "Not this week" },
      { id: "undecided", name: "Yes, person not decided" },
      ...offered(people, choices[id]?.replace("person:", "")).map((p) => ({ id: `person:${p.id}`, name: p.name })),
    ].map((a) => `<option value="${escape(a.id)}"${a.id === choices[id] ? " selected" : ""}>${escape(a.name)}</option>`);
    return `<label>${escape(name)} <select name="machine:${escape(id)}">${answers.join("")}</select></label>`;
  });
  return respond(
    status,
    `Plan ${week} to ${addDays(week, 6)}`,
    `<nav>${weekLink(addDays(week, -7), today, "Earlier week")}${weekLink(addDays(week, 7), today, "Later week")}</nav>
${problemNote(problem)}
<p><a href="/people">Change or add people</a></p>
<form method="post" action="/plan">
<input type="hidden" name="week" value="${escape(week)}">
${rows.join("\n")}
${codeField("planner", "Planner code")}
<button>Save plan</button>
</form>`,
  );
}

export function planSavedPage({ machines, people, today }, week, turns) {
  const nameOf = (list, id) => list.find((item) => item.id === id).name;
  const items = turns.map(
    ({ machine, person }) =>
      `<li>${escape(nameOf(machines, machine))}: ${person ? escape(nameOf(people, person)) : "person not decided"}</li>`,
  );
  return respond(
    200,
    "Plan saved",
    `<p>For ${escape(week)} to ${escape(addDays(week, 6))}:</p>
${items.length ? `<ul>${items.join("")}</ul>` : "<p>No machines are planned.</p>"}
<p>The cleaning page can take a few minutes to show it.</p>
<nav>${weekLink(week, today, "Change this plan")}${weekLink(addDays(week, 7), today, "Plan the next week")}</nav>`,
  );
}

/** Names are what was typed for each person's id, and added is what was typed for new people. */
export function peoplePage({ people }, names, added, { problem, status = 200 } = {}) {
  const field = (name, value) => `<input name="${escape(name)}" maxlength="40" autocomplete="off" value="${escape(value)}">`;
  const rows = people
    .filter((p) => !p.hidden)
    .map((p) => `<label>${escape(p.name)} ${field(`name:${p.id}`, names[p.id] ?? p.name)}</label>`);
  return respond(
    status,
    "People who clean",
    `${problemNote(problem)}
<p>Type initials or a first name. Anyone can see them on the cleaning page.</p>
<p>A new name also replaces the old one on saved plans and cleanings, so only change a name for the same person. Clear a name to stop offering it.</p>
<form method="post" action="/people">
${rows.join("\n")}
${[0, 1, 2].map((i) => `<label>Add someone ${field("added", added[i] ?? "")}</label>`).join("\n")}
${codeField("planner", "Planner code")}
<button>Save people</button>
</form>`,
  );
}

export function peopleSavedPage(people) {
  const items = people.filter((p) => !p.hidden).map((p) => `<li>${escape(p.name)}</li>`);
  return respond(
    200,
    "People saved",
    `${items.length ? `<ul>${items.join("")}</ul>` : "<p>Nobody is on the list.</p>"}
<p>The cleaning page can take a few minutes to show the change.</p>
<nav><a href="/plan">Plan this week</a><a href="/people">Change people again</a></nav>`,
  );
}
