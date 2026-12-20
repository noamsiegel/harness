// The local dev stack's one port. ARTIFACTS_DEV_PORT moves Vite, the dev Access issuer
// (TEAM_DOMAIN), dev/app.json's url and the shots server together, e.g. when another
// account's dev server already holds the default.
import { realpathSync } from "node:fs";
import { resolve } from "node:path";

const raw = process.env.ARTIFACTS_DEV_PORT || "5199";
if (!/^\d{1,5}$/.test(raw) || Number(raw) < 1 || Number(raw) > 65535)
  throw new Error(`ARTIFACTS_DEV_PORT must be a TCP port (1-65535), got ${JSON.stringify(raw)}`);

export const DEV_PORT = Number(raw);
export const DEV_URL = `http://localhost:${DEV_PORT}`;
const DEV_CONFIG = realpathSync(resolve(import.meta.dirname, "app.json"));

/** dev/app.json records the default url; the local stack's url follows ARTIFACTS_DEV_PORT. */
export const configUrl = (configPath: string, url: string) => realpathSync(configPath) === DEV_CONFIG ? DEV_URL : url;

/** Unselected targets and development/browser helpers must stay on loopback. */
export function requireLocalUrl(value: string): string {
  const url = new URL(value);
  if (url.protocol !== "http:" || !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) || url.username || url.password)
    throw new Error("Local targets only; use artifacts.ts with an explicit --target NAME for deployed data operations");
  return value;
}
