import { afterEach, beforeEach, expect, test } from "bun:test";
import { linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";

let root: string;
const tool = join(import.meta.dir, "build-deck.ts");
beforeEach(() => { root = mkdtempSync(join(tmpdir(), "presentation-build-")); });
afterEach(() => rmSync(root, { recursive: true, force: true }));
const run = (input: string, output: string) => Bun.spawnSync([process.execPath, tool, input, output, "--offline"], {
  env: { ...process.env, XDG_CACHE_HOME: join(root, "cache") },
});

test("refuses source aliases without changing the source", () => {
  const source = join(root, "source.html");
  writeFileSync(source, "/*FONTS*/original");
  symlinkSync(source, join(root, "symbolic.html"));
  linkSync(source, join(root, "hard.html"));
  for (const output of [source, join(root, "symbolic.html"), join(root, "hard.html")]) {
    const result = run(source, output);
    expect(result.exitCode).toBe(1);
    expect(result.stderr.toString()).toContain("INPUT and OUTPUT must differ");
    expect(readFileSync(source, "utf8")).toBe("/*FONTS*/original");
  }
});

test("rejects missing or duplicate font insertion markers", () => {
  const source = join(root, "source.html");
  for (const text of ["no marker", "/*FONTS*//*FONTS*/"]) {
    writeFileSync(source, text);
    const result = run(source, join(root, "out.html"));
    expect(result.exitCode).toBe(1);
    expect(result.stderr.toString()).toContain("exactly one /*FONTS*/ marker");
  }
});

test("offline build fails closed on a missing or corrupt font cache", () => {
  const source = join(root, "source.html");
  writeFileSync(source, "/*FONTS*/");
  const missing = run(source, join(root, "out.html"));
  expect(missing.exitCode).toBe(1);
  const cache = missing.stderr.toString().match(/Offline font cache missing: (.+)/)?.[1];
  expect(cache).toBeDefined();
  expect(dirname(cache!)).toBe(join(root, "cache", "create-presentation"));
  mkdirSync(dirname(cache!), { recursive: true });
  // Explicitly corrupt synthetic data, not a bundled or downloaded font.
  const faces = ["Instrument Serif", "Instrument Serif", "Geist", "Geist Mono"].map((family) =>
    `@font-face {font-family: '${family}'; src: url(data:font/woff2;base64,YmFk);}`,
  ).join("\n");
  writeFileSync(cache!, faces);
  const corrupt = run(source, join(root, "out.html"));
  expect(corrupt.exitCode).toBe(1);
  expect(corrupt.stderr.toString()).toContain("Cached font is not WOFF2");
});

// Synthetic font cache whose faces carry a WOFF2 signature; enough for the builder's validation.
const fakeFonts = (cache: string) => {
  const woff2 = Buffer.from("wOF2fake").toString("base64");
  mkdirSync(dirname(cache), { recursive: true });
  writeFileSync(cache, ["Instrument Serif", "Instrument Serif", "Geist", "Geist Mono"].map((family) =>
    `@font-face {font-family: '${family}'; src: url(data:font/woff2;base64,${woff2});}`).join("\n"));
};

test("rejects duplicate GSAP markers", () => {
  const source = join(root, "source.html");
  writeFileSync(source, "/*FONTS*/<script>/*GSAP*/</script><script>/*GSAP*/</script>");
  const result = run(source, join(root, "out.html"));
  expect(result.exitCode).toBe(1);
  expect(result.stderr.toString()).toContain("at most one /*GSAP*/ marker");
});

test("offline GSAP build fails closed on a missing or tampered cache", () => {
  const source = join(root, "source.html");
  writeFileSync(source, "/*FONTS*/");
  fakeFonts(run(source, join(root, "out.html")).stderr.toString().match(/Offline font cache missing: (.+)/)![1]);
  writeFileSync(source, "/*FONTS*/<script>/*GSAP*/</script>");
  const missing = run(source, join(root, "out.html"));
  expect(missing.exitCode).toBe(1);
  const cache = missing.stderr.toString().match(/Offline GSAP cache missing: (.+)/)?.[1];
  expect(cache).toBeDefined();
  writeFileSync(cache!, "window.gsap = { tampered: true };");
  const tampered = run(source, join(root, "out.html"));
  expect(tampered.exitCode).toBe(1);
  expect(tampered.stderr.toString()).toContain("does not match the pinned SHA-256");
  expect(readFileSync(join(root, "source.html"), "utf8")).toBe("/*FONTS*/<script>/*GSAP*/</script>");
});

test("a deck without a GSAP marker builds without GSAP", () => {
  const source = join(root, "source.html");
  writeFileSync(source, "<style>/*FONTS*/</style>");
  fakeFonts(run(source, join(root, "out.html")).stderr.toString().match(/Offline font cache missing: (.+)/)![1]);
  const result = run(source, join(root, "out.html"));
  expect(result.exitCode).toBe(0);
});

test("offline builds reuse legacy font caches and still validate legacy GSAP", () => {
  const source = join(root, "source.html"), output = join(root, "out.html");
  writeFileSync(source, "<style>/*FONTS*/</style>");
  const cache = run(source, output).stderr.toString().match(/Offline font cache missing: (.+)/)![1];
  const legacy = join(root, "cache", "presentations");
  fakeFonts(join(legacy, basename(cache)));
  expect(run(source, output).exitCode).toBe(0);
  expect(readFileSync(output, "utf8")).toContain("data:font/woff2;base64,");
  writeFileSync(source, "/*FONTS*/<script>/*GSAP*/</script>");
  const gsapCache = run(source, output).stderr.toString().match(/Offline GSAP cache missing: (.+)/)![1];
  writeFileSync(join(legacy, basename(gsapCache)), "window.gsap = { tampered: true };");
  const invalid = run(source, output);
  expect(invalid.exitCode).toBe(1);
  expect(invalid.stderr.toString()).toContain("does not match the pinned SHA-256");
  expect(invalid.stderr.toString()).toContain(`remove ${join(legacy, basename(gsapCache))} and rebuild online`);
  // A corrupt current cache must not silently fall back to older valid bytes.
  fakeFonts(cache);
  writeFileSync(cache, readFileSync(cache, "utf8").replaceAll(Buffer.from("wOF2fake").toString("base64"), "YmFk"));
  writeFileSync(source, "/*FONTS*/");
  const currentInvalid = run(source, output);
  expect(currentInvalid.exitCode).toBe(1);
  expect(currentInvalid.stderr.toString()).toContain("Cached font is not WOFF2");
});
