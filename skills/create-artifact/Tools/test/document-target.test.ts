import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { resolveTarget } from "../document-starter/scripts/target";

// A subprocess per port value: dev/port.ts reads ARTIFACTS_DEV_PORT once, at import.
const targetModule = join(import.meta.dir, "../document-starter/scripts/target.ts");
const resolveWithPort = (port: string | undefined) => {
  const { ARTIFACTS_DEV_PORT: _, ...env } = process.env;
  return Bun.spawnSync(["bun", "-e", `import { resolveTarget } from ${JSON.stringify(targetModule)}; console.log(JSON.stringify(resolveTarget([])))`],
    { env: port === undefined ? env : { ...env, ARTIFACTS_DEV_PORT: port }, stdout: "pipe", stderr: "pipe" });
};

test("starter load and verification default to the local dev config", () => {
  const target = JSON.parse(resolveWithPort(undefined).stdout.toString());
  expect(target.config).toBe(join(import.meta.dir, "../app/dev/app.json"));
  expect(target.url).toBe("http://localhost:5199");
  expect(() => resolveTarget(["--host=https://example.test/a/synthetic"])).toThrow("Local targets only");
  for (const flags of [["--target", "review"], ["--target=review"]])
    expect(() => resolveTarget(flags)).toThrow("Local targets only");
});

test("ARTIFACTS_DEV_PORT moves the local dev config's url and rejects non-ports", () => {
  expect(JSON.parse(resolveWithPort("5299").stdout.toString()).url).toBe("http://localhost:5299");
  const bad = resolveWithPort("52a9");
  expect(bad.exitCode).not.toBe(0);
  expect(bad.stderr.toString()).toContain("ARTIFACTS_DEV_PORT must be a TCP port");
});

test("starter refuses remote targets even with the former production flag", () => {
  const dir = mkdtempSync(join(tmpdir(), "artifacts-target-"));
  const config = join(dir, "app.json");
  try {
    for (const url of ["https://example.org", "http://localhost.example.org", "http://localhost@192.0.2.1", "https://localhost", "http://user:pass@localhost"]) {
      writeFileSync(config, JSON.stringify({ url }));
      expect(() => resolveTarget([`--config=${config}`])).toThrow("Local targets only");
      expect(() => resolveTarget(["--prod", `--config=${config}`])).toThrow("Local targets only");
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("shared CLI refuses unnamed remote URL configs before reading or uploading anything", async () => {
  const dir = mkdtempSync(join(tmpdir(), "artifacts-local-only-"));
  const config = join(dir, "app.json");
  writeFileSync(config, JSON.stringify({ url: "https://example.org" }));
  try {
    for (const args of [["load", "missing-bundle"], ["status"], ["export", "synthetic", "--map", "missing", "--out", "missing"], ["new-round", "synthetic"], ["teardown", "synthetic", "--retire-id", "synthetic"]]) {
      const child = Bun.spawn(["bun", join(import.meta.dir, "../artifacts.ts"), ...args, "--config", config], { stdout: "pipe", stderr: "pipe" });
      const [stderr, code] = await Promise.all([new Response(child.stderr).text(), child.exited]);
      expect(code).toBe(1);
      expect(stderr).toContain("Local targets only");
      expect(stderr).not.toContain("Load preflight");
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("starter target regression rejects a selector that silently ignores a deployed target", async () => {
  const dir = mkdtempSync(join(tmpdir(), "artifact-starter-target-mutation-"));
  try {
    const config = join(dir, "local.json");
    writeFileSync(config, JSON.stringify({ url: "http://localhost:5199" }));
    const check = (select: typeof resolveTarget) =>
      expect(() => select(["--target=review", `--config=${config}`])).toThrow("Local targets only");
    check(resolveTarget);
    const source = (await Bun.file(targetModule).text())
      .replace("'../../app/dev/port'", JSON.stringify(join(import.meta.dir, "../app/dev/port")))
      .replace("if (args.some(", "if (false && args.some(");
    const js = new Bun.Transpiler({ loader: "ts", target: "bun" }).transformSync(source);
    // This module is runtime-selected broken code, not the production selector.
    const mutant = await import(`data:text/javascript;base64,${Buffer.from(js).toString("base64")}`);
    expect(() => check(mutant.resolveTarget)).toThrow();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
