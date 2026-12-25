// The rules for changing data/people.json. Ids never change and are never reused, so
// that saved plans and cleanings keep pointing at the right person.

import { checkName, Rejection } from "./record.mjs";

const MAX_PEOPLE = 200;

const sameName = (a, b) => a.toLowerCase() === b.toLowerCase();

function nextId(people) {
  const numbers = people.map((p) => Number(/^person-(\d+)$/.exec(p.id)?.[1] ?? 0));
  return `person-${Math.max(0, ...numbers) + 1}`;
}

/**
 * Applies changes to the contents of data/people.json. Renames map an id to a new name, or to
 * "" to stop offering that person in the forms. Adding someone who is there already offers
 * them again. Returns the new list, and the new file contents or null if nothing changes.
 */
export function changePeople(file, { renames = {}, added = [] }) {
  let people = file.people.map((person) => {
    const typed = Object.hasOwn(renames, person.id) ? renames[person.id].trim() : person.name;
    if (typed === person.name) return person;
    if (typed === "") return { ...person, hidden: true };
    const { hidden, ...rest } = person;
    return { ...rest, name: checkName(typed) };
  });

  for (const name of added.map(checkName)) {
    const known = people.find((p) => sameName(p.name, name));
    if (!known) {
      people = [...people, { id: nextId(people), name }];
    } else if (known.hidden) {
      const { hidden, ...rest } = known;
      people = people.map((p) => (p === known ? rest : p));
    }
  }

  const offered = people.filter((p) => !p.hidden);
  if (offered.some((p, i) => offered.findIndex((q) => sameName(p.name, q.name)) !== i)) {
    throw new Rejection("Two people have the same initials. Make them different.");
  }
  if (people.length > MAX_PEOPLE) throw new Rejection("There are too many people on the list.");
  if (JSON.stringify(people) === JSON.stringify(file.people)) return { people, text: null };

  const { placeholder, ...rest } = file;
  const stillMadeUp = placeholder === true && offered.some((p) => p.name.startsWith("Placeholder "));
  const fields = Object.entries({ ...(stillMadeUp && { placeholder }), ...rest, people }).map(([key, value]) => {
    if (key !== "people") return `  ${JSON.stringify(key)}: ${JSON.stringify(value)}`;
    const lines = value.map(
      (p) => `    { ${Object.entries(p).map(([k, v]) => `${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(", ")} }`,
    );
    return `  "people": [\n${lines.join(",\n")}\n  ]`;
  });
  return { people, text: `{\n${fields.join(",\n")}\n}\n` };
}

export function findByName(people, name) {
  return people.find((p) => sameName(p.name, checkName(name)));
}
