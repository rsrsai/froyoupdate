// The data files for the main page, read from the repository when someone opens it.
// A saved cleaning therefore shows right away, and nothing has to be deployed again.
//
// Cloudflare sends <PAGE_HOST>/data/* to this service. Anyone can read it: the repository is public.

import { readFile } from "./github.mjs";
import { isRealDate, weekOf } from "./record.mjs";

const SECONDS_KEPT = 20; // Limits how often GitHub is asked, however many people have the page open.

export const isPublicPage = (env, url) =>
  Boolean(env.PAGE_HOST) && [env.PAGE_HOST, `www.${env.PAGE_HOST}`].includes(url.hostname);

/** The file in the repository that an address stands for, or null. Nothing else can be read. */
function fileAt(pathname) {
  if (/^\/data\/(machines|people|schedule)\.json$/.test(pathname)) return pathname.slice(1);
  const week = pathname.match(/^\/data\/cleanings\/(\d{4}-\d{2}-\d{2})\.json$/)?.[1];
  return week && isRealDate(week) && weekOf(week) === week ? pathname.slice(1) : null;
}

const cache = () => globalThis.caches?.default;
const cacheKey = (env, path) => `https://${env.PAGE_HOST}/${path}`;

/** The contents as text, or null if there is no such file. */
async function readText(env, path, visitor) {
  // Saving needs the same token, so one visitor can't use up what GitHub allows it.
  const withToken = env.GITHUB_TOKEN && (!env.PUBLIC_LIMITER || (await env.PUBLIC_LIMITER.limit({ key: visitor })).success);
  if (withToken) {
    try {
      const file = await readFile(env, path);
      return file && JSON.stringify(file.json);
    } catch (error) {
      console.error(error); // Such as an expired token.
    }
  }
  // Needs no token, but can be about five minutes old.
  const base = env.GITHUB_RAW ?? "https://raw.githubusercontent.com";
  const response = await fetch(`${base}/${env.REPO}/${env.BRANCH}/${path}`);
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`GitHub answered ${response.status} to reading the public copy of ${path}`);
  return response.text();
}

function answer(text, status, cacheControl) {
  return new Response(text, {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": cacheControl, "X-Content-Type-Options": "nosniff" },
  });
}

export async function publicData(request, env, url) {
  const path = fileAt(url.pathname);
  if (!path) return answer("null", 404, "no-store");
  if (request.method !== "GET" && request.method !== "HEAD") return answer("null", 405, "no-store");
  const kept = await cache()?.match(cacheKey(env, path));
  let [text, status] = kept ? [await kept.text(), kept.status] : [];
  if (!kept) {
    try {
      text = await readText(env, path, request.headers.get("CF-Connecting-IP") ?? "");
    } catch (error) {
      console.error(error);
      return answer("null", 502, "no-store");
    }
    status = text === null ? 404 : 200;
    text ??= "null";
    await cache()?.put(cacheKey(env, path), answer(text, status, `max-age=${SECONDS_KEPT}`));
  }
  return answer(request.method === "HEAD" ? null : text, status, "no-cache");
}

/** After a save, so that whoever saved sees it on the main page at once. */
export async function forget(env, path) {
  if (env.PAGE_HOST) await cache()?.delete(cacheKey(env, path));
}
