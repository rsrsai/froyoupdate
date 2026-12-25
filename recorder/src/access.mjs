// Finds out who Cloudflare Access signed in, from the signed token it adds to each request.
//
// Workers also have ctx.access for this, but it was reported to be missing for some signed-in
// requests, and to mix up requests: https://github.com/cloudflare/workerd/issues/8997

const CLOCK_SKEW = 60; // Seconds.

/** The team's public keys by id. Kept between requests, and fetched again when a new key shows up. */
let known = { team: null, keys: new Map() };

function decode(part) {
  return Uint8Array.from(atob(part.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
}

const decodeJson = (part) => JSON.parse(new TextDecoder().decode(decode(part)));

async function publicKey(team, id) {
  if (known.team !== team || !known.keys.has(id)) {
    const response = await fetch(`${team}/cdn-cgi/access/certs`);
    if (!response.ok) throw new Error(`Cloudflare Access answered ${response.status} to reading its keys`);
    const { keys } = await response.json();
    known = { team, keys: new Map(keys.map((key) => [key.kid, key])) };
  }
  const key = known.keys.get(id);
  if (!key) return null;
  return crypto.subtle.importKey("jwk", key, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
}

/** Who is signed in, as { email, since }, or null. The email is in lower case, and since is in seconds. */
export async function readSignIn(request, env) {
  const token = request.headers.get("Cf-Access-Jwt-Assertion");
  if (!token) return null;
  let header, claims, signature;
  const [head, body, tail] = token.split(".");
  try {
    [header, claims, signature] = [decodeJson(head), decodeJson(body), decode(tail)];
  } catch {
    return null;
  }
  if (header?.alg !== "RS256") return null;
  const key = await publicKey(env.ACCESS_TEAM, header.kid);
  const signed = new TextEncoder().encode(`${head}.${body}`);
  if (!key || !(await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, signature, signed))) return null;

  const now = Date.now() / 1000;
  const current = claims.exp > now - CLOCK_SKEW && !(claims.nbf > now + CLOCK_SKEW);
  const forUs = claims.iss === env.ACCESS_TEAM && [claims.aud].flat().includes(env.ACCESS_AUD);
  if (!current || !forUs || typeof claims.email !== "string") return null;
  const email = claims.email.trim().toLowerCase();
  return email ? { email, since: claims.iat ?? 0 } : null;
}
