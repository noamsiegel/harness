// Dev server only: stand in for Cloudflare Access. Serves a JWKS at /cdn-cgi/access/certs and
// signs a Cf-Access-Jwt-Assertion for every request, so the Worker's real verification runs
// locally. `apply: "serve"` keeps it out of every build.
import type { Plugin } from "vite";

const b64url = (data: ArrayBuffer | string) =>
  Buffer.from(typeof data === "string" ? data : new Uint8Array(data)).toString("base64url");

export function devAccess(opts: { teamDomain: string; aud: string; email: string }): Plugin {
  return {
    name: "artifacts-dev-access",
    apply: "serve",
    async configureServer(server) {
      const pair = await crypto.subtle.generateKey(
        { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
        true,
        ["sign", "verify"],
      );
      const jwks = JSON.stringify({ keys: [{ ...(await crypto.subtle.exportKey("jwk", pair.publicKey)), kid: "dev" }] });
      const header = b64url(JSON.stringify({ alg: "RS256", kid: "dev", typ: "JWT" }));

      server.middlewares.use(async (req, res, next) => {
        if (req.url === "/cdn-cgi/access/certs") {
          res.setHeader("Content-Type", "application/json");
          res.end(jwks);
          return;
        }
        // DEV_EMAIL lets the agent loop act as a second reviewer.
        const email = process.env.DEV_EMAIL ?? opts.email;
        const now = Math.floor(Date.now() / 1000);
        const payload = b64url(JSON.stringify({ aud: [opts.aud], iss: opts.teamDomain, email, iat: now, nbf: now, exp: now + 600 }));
        const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", pair.privateKey, new TextEncoder().encode(`${header}.${payload}`));
        req.headers["cf-access-jwt-assertion"] = `${header}.${payload}.${b64url(sig)}`;
        next();
      });
    },
  };
}
