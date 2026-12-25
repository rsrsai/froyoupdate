// A stand-in for the part of the GitHub contents API that the recorder uses.

import { createHash } from "node:crypto";
import { createServer } from "node:http";

export async function startFakeGitHub(files, { port = 0 } = {}) {
  const state = { files: new Map(Object.entries(files)), commits: [], beforeWrite: null, writeStatus: null };
  const sha = (text) => createHash("sha1").update(text).digest("hex");

  const server = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    const send = (status, value) => response.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(value));

    if (request.headers.authorization !== "Bearer test-token") return send(401, {});
    const path = new URL(request.url, "http://x").pathname.replace("/repos/owner/repo/contents/", "");
    if (request.method === "GET") {
      const text = state.files.get(path);
      if (text === undefined) {
        const inFolder = [...state.files.keys()].filter((name) => name.startsWith(`${path}/`));
        if (!inFolder.length) return send(404, {});
        return send(200, inFolder.map((name) => ({ type: "file", name: name.slice(path.length + 1) })));
      }
      return send(200, { sha: sha(text), content: Buffer.from(text).toString("base64").replace(/(.{60})/g, "$1\n") });
    }

    if (state.writeStatus) return send(state.writeStatus, {});
    const hook = state.beforeWrite;
    state.beforeWrite = null;
    hook?.();
    const commit = JSON.parse(body);
    const current = state.files.get(path);
    if (current !== undefined && !commit.sha) return send(422, {});
    if (commit.sha && (current === undefined || commit.sha !== sha(current))) return send(409, {});
    state.files.set(path, Buffer.from(commit.content, "base64").toString());
    state.commits.push({ path, ...commit });
    return send(current === undefined ? 201 : 200, {});
  });
  await new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));
  return { state, url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() };
}
