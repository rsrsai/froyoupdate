// The HTML that cleaners see.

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

export function formPage({ machines, people, startWeek, today }, values, { problem, status = 200 } = {}) {
  return respond(
    status,
    "Record a cleaning",
    `${problem ? `<p class="problem" role="alert">${escape(problem)}</p>` : ""}
<form method="post" action="/">
<label>Machine <select name="machine" required>${options(machines, values.machine)}</select></label>
<label>Cleaned by <select name="person" required>${options(people, values.person)}</select></label>
<label>Cleaned on <input type="date" name="cleaned_on" required min="${escape(startWeek)}" max="${escape(today)}" value="${escape(values.cleanedOn)}"></label>
<label>Code <input type="password" name="code" required autocomplete="current-password"></label>
<button>Save</button>
</form>`,
  );
}

export function savedPage({ machine, person, cleanedOn }) {
  return respond(
    200,
    "Saved",
    `<p>${escape(machine.name)} was cleaned by ${escape(person.name)} on ${escape(cleanedOn)}.</p>
<p>The cleaning page can take a few minutes to show it. You can close this one.</p>`,
  );
}

export function messagePage(status, title, message) {
  return respond(status, title, `<p>${escape(message)}</p>`);
}
