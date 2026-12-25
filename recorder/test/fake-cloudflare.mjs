// A stand-in for the parts of Cloudflare that hold the allow list: the Access API and a key-value store.

import { createServer } from "node:http";

export async function startFakeCloudflare({ emails, aud, reusable = true, port = 0 }) {
  const include = [...emails.map((email) => ({ email: { email } })), { ip: { ip: "192.0.2.1/32" } }];
  const policy = {
    id: "policy-1", name: "Froyo users", decision: "allow", reusable, include, exclude: [], require: [],
    session_duration: "720h", created_at: "2026-12-25T00:00:00Z", app_count: 1,
  };
  const state = { policy, saves: [], store: new Map(), status: null };
  const policyPath = reusable ? "/policies/policy-1" : "/apps/app-1/policies/policy-1";
  const server = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    const send = (status, result) => response.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify({ result }));
    if (state.status) return send(state.status, null);
    if (request.headers.authorization !== "Bearer access-token") return send(403, null);
    const { pathname } = new URL(request.url, "http://x");
    const path = pathname.replace("/accounts/account-1/access", "");
    if (path === "/apps") {
      return send(200, [
        { id: "other", aud: "other", policies: [{ id: "no", decision: "allow", include: [{ email: { email: "x@example.com" } }] }] },
        { id: "app-1", aud, policies: [{ ...state.policy, id: "block", decision: "deny" }, state.policy] },
      ]);
    }
    if (path !== policyPath) return send(404, null);
    if (request.method === "PUT") {
      state.saves.push(JSON.parse(body));
      // Like the real one, saving replaces everything.
      const { id, reusable, created_at, app_count } = state.policy;
      state.policy = { id, reusable, created_at, app_count, ...JSON.parse(body) };
    }
    return send(200, state.policy);
  });
  await new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));
  return {
    state,
    url: `http://127.0.0.1:${server.address().port}`,
    close: () => server.close(),
    allowed: () => state.policy.include.map((rule) => rule.email?.email).filter(Boolean),
    env: {
      ACCESS_ACCOUNT: "account-1",
      ACCESS_TOKEN: "access-token",
      PRIVATE: {
        get: async (key) => JSON.parse(state.store.get(key) ?? "null"),
        put: async (key, value) => void state.store.set(key, value),
      },
    },
  };
}
