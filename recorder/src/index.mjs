// A form that records a cleaning as a commit, for people without a GitHub account.
// The only thing that lets someone record is the shared code, checked before anything is written.

import { readFile, writeFile } from "./github.mjs";
import { formPage, messagePage, savedPage } from "./page.mjs";
import { addToWeek, dateIn, isRealDate, Rejection, validate } from "./record.mjs";

const MIN_CODE_LENGTH = 12;
const ATTEMPTS = 4;

async function sameText(a, b) {
  // Comparing hashes takes the same time wherever the texts differ.
  const [x, y] = await Promise.all(
    [a, b].map(async (text) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)))),
  );
  return x.reduce((difference, byte, i) => difference | (byte ^ y[i]), 0) === 0;
}

async function loadLists(env) {
  const [machines, people, rotation] = await Promise.all(
    ["machines", "people", "rotation"].map(async (name) => {
      const file = await readFile(env, `data/${name}.json`);
      if (!file) throw new Error(`data/${name}.json is missing`);
      return file.json;
    }),
  );
  return {
    machines: machines.machines,
    people: people.people,
    startWeek: rotation.startWeek,
    today: dateIn(rotation.timezone, new Date()),
  };
}

async function save(env, record) {
  const path = `data/cleanings/${record.week}.json`;
  const message = `Record cleaning of ${record.machine.id} by ${record.person.id} on ${record.cleanedOn}`;
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const existing = await readFile(env, path);
    const text = addToWeek(existing?.json, record);
    if (text === null) return;
    if (await writeFile(env, path, { text, sha: existing?.sha, message })) return;
    await new Promise((resolve) => setTimeout(resolve, 200 * (attempt + 1)));
  }
  throw new Error(`Gave up saving ${path} after ${ATTEMPTS} conflicts`);
}

async function handle(request, env) {
  const url = new URL(request.url);
  if (url.pathname !== "/") return messagePage(404, "Not found", "There is nothing at this address.");
  if (request.method !== "GET" && request.method !== "POST") {
    return messagePage(405, "Not allowed", "This address only shows and saves the form.");
  }
  if (!env.GITHUB_TOKEN || (env.RECORD_CODE ?? "").length < MIN_CODE_LENGTH) {
    console.error(`Set GITHUB_TOKEN, and a RECORD_CODE of at least ${MIN_CODE_LENGTH} characters.`);
    return messagePage(500, "Not set up yet", "Recording is not set up yet. Tell whoever runs the page.");
  }

  const visitor = request.headers.get("CF-Connecting-IP") ?? "unknown";
  if (!(await env.LIMITER.limit({ key: visitor })).success) {
    return messagePage(429, "Too many tries", "Wait a minute, then go back and try again.");
  }

  if (request.method === "GET") {
    const cleanedOn = url.searchParams.get("cleaned_on") ?? "";
    return formPage(await loadLists(env), {
      machine: url.searchParams.get("machine") ?? "",
      person: url.searchParams.get("person") ?? "",
      cleanedOn: isRealDate(cleanedOn) ? cleanedOn : "",
    });
  }

  const data = await request.formData();
  const field = (name) => {
    const value = data.get(name);
    return typeof value === "string" ? value.trim() : "";
  };
  const form = { machine: field("machine"), person: field("person"), cleanedOn: field("cleaned_on") };
  const codeIsRight = await sameText(field("code"), env.RECORD_CODE.trim());
  const lists = await loadLists(env);
  if (!codeIsRight) {
    return formPage(lists, form, { problem: "That code is not right. Nothing was saved.", status: 403 });
  }

  try {
    const record = validate(form, lists);
    await save(env, record);
    return savedPage(record);
  } catch (error) {
    if (!(error instanceof Rejection)) throw error;
    return formPage(lists, form, { problem: `${error.message} Nothing was saved.`, status: 422 });
  }
}

export default {
  async fetch(request, env) {
    try {
      return await handle(request, env);
    } catch (error) {
      console.error(error);
      return messagePage(502, "Something went wrong", "It may not have been saved. Check the cleaning page in a few minutes before trying again.");
    }
  },
};
