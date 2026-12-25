// Reads and writes files in the repository through the GitHub API.

export class GitHubError extends Error {
  constructor(status, action) {
    super(`GitHub answered ${status} to ${action}`);
    this.status = status;
  }
}

function request(env, path, init = {}) {
  const base = env.GITHUB_API ?? "https://api.github.com";
  return fetch(`${base}/repos/${env.REPO}/contents/${path}`, {
    ...init,
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${env.GITHUB_TOKEN}`,
      "User-Agent": "froyo-recorder",
      "X-GitHub-Api-Version": "2022-11-28",
    },
  });
}

/** Returns { json, sha }, or null if there is no such file. */
export async function readFile(env, path) {
  const response = await request(env, `${path}?ref=${encodeURIComponent(env.BRANCH)}`);
  if (response.status === 404) return null;
  if (!response.ok) throw new GitHubError(response.status, `reading ${path}`);
  const { content, sha } = await response.json();
  const bytes = Uint8Array.from(atob(content.replace(/\s/g, "")), (c) => c.charCodeAt(0));
  return { json: JSON.parse(new TextDecoder().decode(bytes)), sha };
}

/** The names of the files in a folder, or none if there is no such folder. */
export async function listFiles(env, path) {
  const response = await request(env, `${path}?ref=${encodeURIComponent(env.BRANCH)}`);
  if (response.status === 404) return [];
  if (!response.ok) throw new GitHubError(response.status, `listing ${path}`);
  return (await response.json()).filter((item) => item.type === "file").map((item) => item.name);
}

/** Commits a file. Returns false if the file or branch changed in the meantime. */
export async function writeFile(env, path, { text, sha, message }) {
  // Named here, or GitHub would credit every record to the owner of the token.
  const identity = { name: "Froyo recorder", email: "recorder@froyoupdate.invalid" };
  const response = await request(env, path, {
    method: "PUT",
    body: JSON.stringify({
      message,
      content: btoa(String.fromCharCode(...new TextEncoder().encode(text))),
      branch: env.BRANCH,
      author: identity,
      committer: identity,
      ...(sha && { sha }),
    }),
  });
  // 409: the file or branch moved. 422: the file was created since it was read.
  if (response.status === 409 || response.status === 422) return false;
  if (!response.ok) throw new GitHubError(response.status, `writing ${path}`);
  return true;
}
