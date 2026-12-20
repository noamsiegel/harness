import { expect, test } from "bun:test";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { syncRules } from "./check-rules";

const body = "# Engineering rules\n\nKeep evidence.\n";
const copies = [
  ["CLAUDE.md", ""],
  ["GEMINI.md", ""],
  [".cursor/rules/engineering.mdc", "---\ndescription: Engineering rules\nalwaysApply: true\n---\n\n"],
  [".clinerules/engineering.md", ""],
  [".github/copilot-instructions.md", ""],
  [".windsurf/rules/engineering.md", "---\ntrigger: always_on\n---\n\n"],
  ["engineering.md", "---\ndescription: Engineering rules\nalwaysApply: true\n---\n\n"],
] as const;

async function fixture(run: (root: string) => Promise<void>) {
  const root = await mkdtemp(join(import.meta.dir, ".check-rules-test-"));
  try {
    await mkdir(join(root, "rules"));
    await writeFile(join(root, "rules/AGENTS.md"), body);
    await run(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

async function seedCopies(root: string) {
  for (const [path, prefix] of copies) {
    const destination = join(root, "rules", path);
    await mkdir(join(destination, ".."), { recursive: true });
    await writeFile(destination, prefix + body);
  }
}

test("generation writes each harness format and in-sync checks pass", () => fixture(async root => {
  await syncRules(root, true);
  for (const [path, prefix] of copies) {
    expect(await readFile(join(root, "rules", path), "utf8")).toBe(prefix + body);
  }
  expect(await syncRules(root)).toEqual([]);
}));

test("check reports every changed body and does not repair drift", () => fixture(async root => {
  await seedCopies(root);
  for (const [path, prefix] of copies) {
    await writeFile(join(root, "rules", path), prefix + "# Stale instructions\n");
  }
  expect(await syncRules(root)).toEqual(copies.map(([path]) => `rules/${path}`));
  expect(await readFile(join(root, "rules/CLAUDE.md"), "utf8")).toBe("# Stale instructions\n");
  await syncRules(root, true);
  expect(await syncRules(root)).toEqual([]);
}));

test("disabled harness activation is drift even when the body matches", () => fixture(async root => {
  await seedCopies(root);
  await writeFile(join(root, "rules/.cursor/rules/engineering.mdc"), "---\ndescription: Engineering rules\nalwaysApply: false\n---\n\n" + body);
  await writeFile(join(root, "rules/.windsurf/rules/engineering.md"), "---\ntrigger: manual\n---\n\n" + body);
  await writeFile(join(root, "rules/engineering.md"), "---\ndescription: Engineering rules\nalwaysApply: false\n---\n\n" + body);
  expect(await syncRules(root)).toEqual([
    "rules/.cursor/rules/engineering.mdc",
    "rules/.windsurf/rules/engineering.md",
    "rules/engineering.md",
  ]);
}));

test("missing copies fail check without creating directories", () => fixture(async root => {
  expect(await syncRules(root)).toEqual(copies.map(([path]) => `rules/${path}`));
  expect(await Bun.file(join(root, "rules/CLAUDE.md")).exists()).toBe(false);
}));

test("empty or missing canonical rules cannot erase installed guidance", () => fixture(async root => {
  await seedCopies(root);
  await writeFile(join(root, "rules/AGENTS.md"), " \n");
  await expect(syncRules(root, true)).rejects.toThrow("rules/AGENTS.md is empty");
  expect(await readFile(join(root, "rules/CLAUDE.md"), "utf8")).toBe(body);
  await rm(join(root, "rules/AGENTS.md"));
  await expect(syncRules(root, true)).rejects.toThrow();
}));

test("CLI exits nonzero on drift and invalid options, then generation repairs copies", () => fixture(async root => {
  await mkdir(join(root, "scripts"));
  const script = join(root, "scripts/check-rules.ts");
  await copyFile(join(import.meta.dir, "check-rules.ts"), script);
  const run = (...args: string[]) => Bun.spawnSync([process.execPath, script, ...args], { stdout: "pipe", stderr: "pipe" });
  const drift = run();
  expect(drift.exitCode).toBe(1);
  expect(drift.stderr.toString()).toContain("rules/CLAUDE.md drifted");
  expect(run("--write").exitCode).toBe(0);
  const clean = run();
  expect(clean.exitCode).toBe(0);
  expect(clean.stdout.toString()).toContain("rule copies match rules/AGENTS.md");
  expect(run("--unknown").exitCode).toBe(1);
  expect(run("--write", "--write").exitCode).toBe(1);
}));
