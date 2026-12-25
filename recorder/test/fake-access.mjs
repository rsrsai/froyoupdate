// A stand-in for Cloudflare Access: signs tokens and publishes the keys to check them with.

import { createServer } from "node:http";

const text = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
const algorithm = { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" };

export async function startFakeAccess({ port = 0 } = {}) {
  const pairs = {};
  const addKey = async (kid) => {
    pairs[kid] = await crypto.subtle.generateKey(algorithm, true, ["sign", "verify"]);
  };
  await addKey("first");
  const server = createServer(async (_, response) => {
    const keys = await Promise.all(
      Object.entries(pairs).map(async ([kid, pair]) => ({ ...(await crypto.subtle.exportKey("jwk", pair.publicKey)), kid })),
    );
    response.end(JSON.stringify({ keys }));
  });
  await new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));
  const team = `http://127.0.0.1:${server.address().port}`;
  const now = Math.floor(Date.now() / 1000);
  return {
    team,
    aud: "froyo-audience",
    addKey,
    close: () => server.close(),
    /** A token as Access would send it. The claims and header can be changed to make a bad one. */
    async token(email, claims = {}, header = {}, signWith = "first") {
      const head = text({ alg: "RS256", kid: signWith, ...header });
      const body = text({ iss: team, aud: ["froyo-audience"], email, nbf: now, exp: now + 600, ...claims });
      const signature = await crypto.subtle.sign(algorithm.name, pairs[signWith].privateKey, Buffer.from(`${head}.${body}`));
      return `${head}.${body}.${Buffer.from(signature).toString("base64url")}`;
    },
  };
}
