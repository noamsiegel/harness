#!/usr/bin/env bun
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { mkdir, stat } from "node:fs/promises";

const help = `Build a single offline presentation HTML file with embedded Latin WOFF2 fonts and GSAP.
Usage: bun build-deck.ts INPUT OUTPUT [--offline]

INPUT must contain exactly one /*FONTS*/ marker and at most one /*GSAP*/ marker
(write it as <script>/*GSAP*/</script>). OUTPUT must differ from INPUT.
Fetches Instrument Serif (regular/italic), Geist and Geist Mono from Google Fonts, and
GSAP 3.15.1 from jsDelivr, checked against a pinned SHA-256.
Caches both under $XDG_CACHE_HOME/create-presentation (or ~/.cache/create-presentation).
Reads the former presentations cache when the corresponding new file is absent.
--offline requires a populated cache and never fetches. First build needs internet.
Only fonts and GSAP are bundled; keep images, styles and other scripts inline in the source.
`;
const args = process.argv.slice(2);
if (args.includes("--help")) {
  console.log(help);
  process.exit(0);
}
const offline = args.includes("--offline");
const paths = args.filter((arg) => arg !== "--offline");
if (paths.length !== 2 || paths.some((arg) => arg.startsWith("--"))) {
  console.error(help);
  process.exit(2);
}

const fontUrl = "https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600&family=Geist+Mono:wght@400;500&family=Instrument+Serif:ital@0;1&display=swap";
const userAgent = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const key = createHash("sha256").update(fontUrl + userAgent).digest("hex").slice(0, 16);
const cacheRoot = process.env.XDG_CACHE_HOME || join(homedir(), ".cache");
const cacheDir = join(cacheRoot, "create-presentation");
const legacyCacheDir = join(cacheRoot, "presentations");
const cache = join(cacheDir, `fonts-${key}.css`);
const gsapVersion = "3.15.1";
const gsapUrl = `https://cdn.jsdelivr.net/npm/gsap@${gsapVersion}/dist/gsap.min.js`;
const gsapSha256 = "3d1bea374ab1b703cc5c4105358eec63c4465efdc573931dc116e34a0a190c1b";
const gsapCache = join(cacheDir, `gsap-${gsapVersion}.min.js`);

async function fetchResource(url: string) {
  const response = await fetch(url, {
    headers: { "User-Agent": userAgent },
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`Fetch failed: HTTP ${response.status} for ${url}`);
  return response;
}

function checkGsap(code: string, cachePath = gsapCache) {
  if (createHash("sha256").update(code).digest("hex") !== gsapSha256) {
    throw new Error(`GSAP does not match the pinned SHA-256 for ${gsapVersion}; remove ${cachePath} and rebuild online`);
  }
  return code;
}

async function gsap() {
  const current = Bun.file(gsapCache);
  const cached = await current.exists() ? current : Bun.file(join(legacyCacheDir, `gsap-${gsapVersion}.min.js`));
  if (await cached.exists()) return checkGsap(await cached.text(), cached.name);
  if (offline) throw new Error(`Offline GSAP cache missing: ${gsapCache}`);
  const code = checkGsap(await (await fetchResource(gsapUrl)).text());
  await mkdir(cacheDir, { recursive: true });
  await Bun.write(gsapCache, code);
  return code;
}

function validateFonts(css: string) {
  const faces = css.match(/@font-face\s*\{[^}]+\}/g) || [];
  if (faces.length < 4 || !["Instrument Serif", "Geist", "Geist Mono"].every((family) => css.includes(`font-family: '${family}'`))) {
    throw new Error("Font cache is incomplete; remove the named cache file and rebuild online");
  }
  if (/https?:|local\(/i.test(css) || faces.some((face) => !/src:\s*url\(data:font\/woff2;base64,[A-Za-z0-9+/=]+\)/.test(face))) {
    throw new Error("Font cache contains non-embedded font sources");
  }
  for (const face of faces) {
    const encoded = face.match(/base64,([A-Za-z0-9+/=]+)/)![1];
    const data = Buffer.from(encoded, "base64");
    if (data.length < 4 || data.readUInt32BE(0) !== 0x774f4632) throw new Error("Cached font is not WOFF2");
  }
}

async function fonts() {
  const current = Bun.file(cache);
  const cached = await current.exists() ? current : Bun.file(join(legacyCacheDir, `fonts-${key}.css`));
  if (await cached.exists()) {
    const css = await cached.text();
    validateFonts(css);
    return css;
  }
  if (offline) throw new Error(`Offline font cache missing: ${cache}`);
  const response = await fetchResource(fontUrl);
  const css = await response.text();
  // Request Latin only: latin-ext and other subsets are deliberately excluded.
  const faces = [...css.matchAll(/\/\* latin \*\/\s*(@font-face\s*\{[^}]+\})/g)].map((match) => match[1]);
  if (!faces.length) throw new Error("Google Fonts returned no Latin font faces");
  const embedded: string[] = [];
  const downloads = new Map<string, string>();
  for (const face of faces) {
    const match = face.match(/url\((https:\/\/fonts\.gstatic\.com\/[^)]+)\) format\('woff2'\)/);
    if (!match) throw new Error("Unexpected Google Fonts source format");
    let encoded = downloads.get(match[1]);
    if (!encoded) {
      const buffer = await (await fetchResource(match[1])).arrayBuffer();
      if (new DataView(buffer).byteLength < 4 || new DataView(buffer).getUint32(0) !== 0x774f4632) {
        throw new Error("Font response is not WOFF2");
      }
      encoded = Buffer.from(buffer).toString("base64");
      downloads.set(match[1], encoded);
    }
    embedded.push(face.replace(match[1], `data:font/woff2;base64,${encoded}`));
  }
  const result = embedded.join("\n");
  validateFonts(result);
  await mkdir(dirname(cache), { recursive: true });
  await Bun.write(cache, result);
  return result;
}

try {
  const input = resolve(paths[0]);
  const output = resolve(paths[1]);
  if (await Bun.file(output).exists()) {
    const [from, to] = await Promise.all([stat(input), stat(output)]);
    if (from.dev === to.dev && from.ino === to.ino) throw new Error("INPUT and OUTPUT must differ; source will not be overwritten");
  }
  const source = await Bun.file(input).text();
  if (source.split("/*FONTS*/").length !== 2) throw new Error("Expected exactly one /*FONTS*/ marker");
  const gsapMarkers = source.split("/*GSAP*/").length - 1;
  if (gsapMarkers > 1) throw new Error("Expected at most one /*GSAP*/ marker");
  // Function replacers insert code verbatim; a replacement string would expand `$` patterns.
  const fontCss = await fonts();
  let result = source.replace("/*FONTS*/", () => fontCss);
  if (gsapMarkers) {
    const code = await gsap();
    result = result.replace("/*GSAP*/", () => code);
  }
  await mkdir(dirname(output), { recursive: true });
  await Bun.write(output, result);
  console.log(`Built ${output} (${Buffer.byteLength(result)} bytes); fonts${gsapMarkers ? " and GSAP" : ""} embedded; cache ${cacheDir}`);
} catch (error) {
  console.error(`FAIL: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
