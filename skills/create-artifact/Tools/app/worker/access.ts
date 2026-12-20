// Cloudflare Access identity: verify the Cf-Access-Jwt-Assertion JWT (RS256) against the
// team's JWKS, pinned to the app AUD and the team issuer. Nothing else identifies a caller.

export type Identity = { email: string; serviceToken?: string };

export type AccessConfig = {
  teamDomain: string; // https://<team>.cloudflareaccess.com
  aud: string;
  allowedDomains: string[]; // email domains allowed at all, e.g. ["example.com"]
  serviceTokens?: string[]; // explicit administrative client IDs, never client secrets
  fetchJwks?: (url: string) => Promise<Jwks>;
  now?: () => number; // seconds
};

type Jwk = JsonWebKey & { kid?: string };
export type Jwks = { keys: Jwk[] };

const jwksCache = new Map<string, { at: number; keys: Jwk[] }>();
const JWKS_TTL_SECONDS = 600;

export class AccessError extends Error {}

function b64urlBytes(s: string): Uint8Array<ArrayBuffer> {
  const pad = s.length % 4 === 0 ? "" : "=".repeat(4 - (s.length % 4));
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + pad);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

function b64urlJson(s: string): Record<string, unknown> {
  return JSON.parse(new TextDecoder().decode(b64urlBytes(s)));
}

async function keysFor(cfg: AccessConfig, now: number, refresh: boolean): Promise<Jwk[]> {
  const url = `${cfg.teamDomain}/cdn-cgi/access/certs`;
  const hit = jwksCache.get(url);
  if (hit && !refresh && now - hit.at < JWKS_TTL_SECONDS) return hit.keys;
  const jwks = cfg.fetchJwks
    ? await cfg.fetchJwks(url)
    : ((await (await fetch(url)).json()) as Jwks);
  const keys = Array.isArray(jwks?.keys) ? jwks.keys : [];
  jwksCache.set(url, { at: now, keys });
  return keys;
}

export function clearJwksCache(): void {
  jwksCache.clear();
}

export async function verifyAccessJwt(token: string, cfg: AccessConfig): Promise<Identity> {
  if (!cfg.aud || !cfg.teamDomain) throw new AccessError("access not configured");
  const parts = token.split(".");
  if (parts.length !== 3) throw new AccessError("malformed token");
  const [h, p, s] = parts;
  const header = b64urlJson(h);
  if (header.alg !== "RS256") throw new AccessError("unsupported alg");
  const now = cfg.now ? cfg.now() : Math.floor(Date.now() / 1000);

  let keys = await keysFor(cfg, now, false);
  let jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) {
    keys = await keysFor(cfg, now, true); // key rotation
    jwk = keys.find((k) => k.kid === header.kid);
  }
  if (!jwk) throw new AccessError("unknown signing key");

  const key = await crypto.subtle.importKey(
    "jwk",
    { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: "RS256", ext: true },
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["verify"],
  );
  const ok = await crypto.subtle.verify(
    "RSASSA-PKCS1-v1_5",
    key,
    b64urlBytes(s),
    new TextEncoder().encode(`${h}.${p}`),
  );
  if (!ok) throw new AccessError("bad signature");

  const claims = b64urlJson(p);
  const auds = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!auds.includes(cfg.aud)) throw new AccessError("wrong audience");
  if (claims.iss !== cfg.teamDomain) throw new AccessError("wrong issuer");
  if (typeof claims.exp !== "number" || claims.exp <= now) throw new AccessError("expired");
  if (typeof claims.nbf === "number" && claims.nbf > now + 60) throw new AccessError("not yet valid");
  if (!cfg.allowedDomains.length) throw new AccessError("email domain not allowed");
  if (claims.sub === "" && typeof claims.common_name === "string") {
    if (!cfg.serviceTokens?.includes(claims.common_name)) throw new AccessError("service token not authorized");
    return { email: `service:${claims.common_name}`, serviceToken: claims.common_name };
  }
  const email = typeof claims.email === "string" ? claims.email.toLowerCase() : "";
  if (!email) throw new AccessError("no email identity");
  const domain = email.split("@")[1] ?? "";
  if (!cfg.allowedDomains.includes(domain)) throw new AccessError("email domain not allowed");
  return { email };
}

// The only way a request gets an identity. The plain email header is advisory and must agree.
export async function identify(req: Request, cfg: AccessConfig): Promise<Identity> {
  const token = req.headers.get("Cf-Access-Jwt-Assertion");
  if (!token) throw new AccessError("missing access assertion");
  const id = await verifyAccessJwt(token, cfg);
  const header = req.headers.get("Cf-Access-Authenticated-User-Email");
  if (header && header.toLowerCase() !== id.email) throw new AccessError("identity header mismatch");
  return id;
}
