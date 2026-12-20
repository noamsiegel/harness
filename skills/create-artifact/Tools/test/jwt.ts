// Test signer standing in for Cloudflare Access: an RSA key pair, its JWKS, and RS256 tokens.
export const TEAM = "https://team.cloudflareaccess.com";
export const AUD = "aud-123";

const b64url = (data: ArrayBuffer | Uint8Array | string) =>
  Buffer.from(typeof data === "string" ? data : data instanceof Uint8Array ? data : new Uint8Array(data))
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

export async function makeSigner(kid = "k1") {
  const pair = (await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"],
  )) as CryptoKeyPair;
  const pub = await crypto.subtle.exportKey("jwk", pair.publicKey);
  const jwks = { keys: [{ ...pub, kid }] };
  const sign = async (claims: Record<string, unknown>, header: Record<string, unknown> = {}) => {
    const h = b64url(JSON.stringify({ alg: "RS256", kid, typ: "JWT", ...header }));
    const p = b64url(JSON.stringify(claims));
    const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", pair.privateKey, new TextEncoder().encode(`${h}.${p}`));
    return `${h}.${p}.${b64url(sig)}`;
  };
  const now = Math.floor(Date.now() / 1000);
  const token = (email: string, over: Record<string, unknown> = {}) =>
    sign({ aud: [AUD], iss: TEAM, email, exp: now + 600, iat: now, nbf: now, sub: "u1", ...over });
  return { jwks, sign, token, now };
}
