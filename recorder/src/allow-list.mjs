// Who can sign in, and which person each email address belongs to.
//
// The allow list is the policy of the Cloudflare Access application. The repository is public,
// so the link between a person and their address is kept in Cloudflare's key-value store.

import { Rejection } from "./record.mjs";

const STORE_KEY = "people";
const ADDRESS = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/;

// Saving a policy replaces all of it, so these are sent back as they were.
const POLICY_FIELDS = [
  "name", "decision", "include", "exclude", "require", "precedence", "session_duration", "approval_groups",
  "approval_required", "connection_rules", "isolation_required", "mfa_config", "policy_resolution_account_id",
  "purpose_justification_prompt", "purpose_justification_required",
];

export function checkEmail(text) {
  const email = text.trim().toLowerCase();
  if (email.length > 254 || !ADDRESS.test(email)) throw new Rejection(`"${text.trim()}" is not an email address.`);
  return email;
}

export const canManageAccess = (env) => Boolean(env.PRIVATE && env.ACCESS_ACCOUNT && (env.ACCESS_TOKEN ?? "").trim());

async function cloudflare(env, path, init = {}) {
  const base = env.CLOUDFLARE_API ?? "https://api.cloudflare.com/client/v4";
  const response = await fetch(`${base}/accounts/${env.ACCESS_ACCOUNT}/access/${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${env.ACCESS_TOKEN.trim()}`, "Content-Type": "application/json" },
  });
  if (!response.ok) throw new Error(`Cloudflare answered ${response.status} to ${init.method ?? "GET"} for the allow list`);
  return (await response.json()).result;
}

const emailIn = (rule) => rule.email?.email?.toLowerCase();

/** The policy that lists the emails, and the address to save it at. */
async function readPolicy(env) {
  const apps = await cloudflare(env, `apps?aud=${encodeURIComponent(env.ACCESS_AUD)}`);
  const app = apps.find((a) => a.aud === env.ACCESS_AUD);
  const allowing = (app?.policies ?? []).filter((p) => p.decision === "allow");
  const found = allowing.find((p) => p.include?.some(emailIn)) ?? allowing[0];
  if (!found) throw new Error("The Cloudflare Access application has no policy that allows people");
  const path = found.reusable ? `policies/${found.id}` : `apps/${app.id}/policies/${found.id}`;
  return { path, policy: await cloudflare(env, path) };
}

const readStore = async (env) => ({ emails: {}, removed: {}, ...(await env.PRIVATE.get(STORE_KEY, "json")) });

/** Everyone who can sign in: emails by the person's id, and the addresses that belong to nobody on the list. */
export async function readAccess(env) {
  const [{ policy }, store] = await Promise.all([readPolicy(env), readStore(env)]);
  const allowed = policy.include.map(emailIn).filter(Boolean);
  const emails = Object.fromEntries(Object.entries(store.emails).filter(([, email]) => allowed.includes(email)));
  const known = Object.values(emails);
  return { emails, others: allowed.filter((email) => !known.includes(email)) };
}

/** Saves the emails by person's id, and lets addresses in or shuts them out. */
export async function saveAccess(env, { emails, add, remove }) {
  if (add.length || remove.length) {
    const { path, policy } = await readPolicy(env);
    const kept = policy.include.filter((rule) => !remove.includes(emailIn(rule)));
    const missing = add.filter((email) => !kept.some((rule) => emailIn(rule) === email));
    const include = [...kept, ...missing.map((email) => ({ email: { email } }))];
    if (!include.length) throw new Error("Refused to save an allow list without anyone on it");
    const fields = POLICY_FIELDS.filter((name) => policy[name] !== undefined && policy[name] !== null);
    const body = { ...Object.fromEntries(fields.map((name) => [name, policy[name]])), include };
    await cloudflare(env, path, { method: "PUT", body: JSON.stringify(body) });
  }
  const { removed } = await readStore(env);
  const now = Math.ceil(Date.now() / 1000);
  for (const email of remove) removed[email] = now;
  for (const email of add) delete removed[email];
  await env.PRIVATE.put(STORE_KEY, JSON.stringify({ emails, removed }));
}

/** The id of the person that an email address belongs to, if the admin linked it to one. */
export async function personWith(env, email) {
  if (!env.PRIVATE) return undefined;
  const { emails } = await readStore(env);
  return Object.keys(emails).find((id) => emails[id] === email);
}

/** Whether someone was removed after they signed in. Cloudflare only checks its list when they sign in. */
export async function wasRemoved(env, { email, since }) {
  if (!env.PRIVATE) return false;
  const { removed } = await readStore(env);
  return Object.hasOwn(removed, email) && since <= removed[email];
}
