import { beforeEach, describe, expect, test } from "bun:test";
import { type AccessConfig, clearJwksCache, identify, verifyAccessJwt } from "../app/worker/access";
import { AUD, makeSigner, TEAM } from "./jwt";

const signer = await makeSigner();
const other = await makeSigner(); // same kid, different key: a forger
const cfg: AccessConfig = { teamDomain: TEAM, aud: AUD, allowedDomains: ["example.com"], fetchJwks: async () => signer.jwks };

beforeEach(clearJwksCache);

describe("verifyAccessJwt", () => {
  test("accepts a valid token and lowercases the email", async () => {
    expect(await verifyAccessJwt(await signer.token("Admin@EXAMPLE.COM"), cfg)).toEqual({ email: "admin@example.com" });
  });

  const rejects: [string, () => Promise<string>, string][] = [
    ["forged signature", () => other.token("a@example.com"), "bad signature"],
    ["wrong audience", () => signer.token("a@example.com", { aud: ["someone-else"] }), "wrong audience"],
    ["wrong issuer", () => signer.token("a@example.com", { iss: "https://evil.cloudflareaccess.com" }), "wrong issuer"],
    ["expired", () => signer.token("a@example.com", { exp: signer.now - 1 }), "expired"],
    ["missing exp", () => signer.token("a@example.com", { exp: undefined }), "expired"],
    ["not yet valid", () => signer.token("a@example.com", { nbf: signer.now + 3600 }), "not yet valid"],
    ["service token without email", () => signer.token("", { common_name: "svc" }), "no email identity"],
    ["outside domain", () => signer.token("a@example.org"), "email domain not allowed"],
    ["lookalike domain", () => signer.token("a@example.com.example.org"), "email domain not allowed"],
    ["unknown kid", () => signer.sign({ aud: [AUD], iss: TEAM, email: "a@example.com", exp: signer.now + 60 }, { kid: "nope" }), "unknown signing key"],
    ["alg none", async () => `${btoa(JSON.stringify({ alg: "none", kid: "k1" }))}.${btoa(JSON.stringify({ aud: [AUD], iss: TEAM, email: "a@example.com", exp: signer.now + 60 }))}.`, "unsupported alg"],
    ["HS256", () => signer.sign({ aud: [AUD], iss: TEAM, email: "a@example.com", exp: signer.now + 60 }, { alg: "HS256" }), "unsupported alg"],
  ];
  for (const [name, make, msg] of rejects) {
    test(`rejects ${name}`, async () => {
      await expect(verifyAccessJwt(await make(), cfg)).rejects.toThrow(msg);
    });
  }

  test("refuses to run without an AUD", async () => {
    await expect(verifyAccessJwt(await signer.token("a@example.com"), { ...cfg, aud: "" })).rejects.toThrow("not configured");
  });
});

describe("identify", () => {
  const req = (headers: Record<string, string>) => new Request("https://x.test/", { headers });

  test("requires the assertion header; the email header alone proves nothing", async () => {
    await expect(identify(req({ "Cf-Access-Authenticated-User-Email": "a@example.com" }), cfg)).rejects.toThrow("missing");
  });

  test("rejects an email header that disagrees with the token", async () => {
    const token = await signer.token("a@example.com");
    await expect(
      identify(req({ "Cf-Access-Jwt-Assertion": token, "Cf-Access-Authenticated-User-Email": "b@example.com" }), cfg),
    ).rejects.toThrow("mismatch");
  });

  test("returns the token's email", async () => {
    const token = await signer.token("a@example.com");
    expect(await identify(req({ "Cf-Access-Jwt-Assertion": token }), cfg)).toEqual({ email: "a@example.com" });
  });
});
