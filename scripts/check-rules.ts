#!/usr/bin/env bun
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

const copies = [
  ["CLAUDE.md", ""],
  ["GEMINI.md", ""],
  [".cursor/rules/engineering.mdc", "---\ndescription: Engineering rules\nalwaysApply: true\n---\n\n"],
  [".clinerules/engineering.md", ""],
  [".github/copilot-instructions.md", ""],
  [".windsurf/rules/engineering.md", "---\ntrigger: always_on\n---\n\n"],
  ["engineering.md", "---\ndescription: Engineering rules\nalwaysApply: true\n---\n\n"],
] as const;

export async function syncRules(root: string, write = false): Promise<string[]> {
  const canonical = await readFile(join(root, "rules/AGENTS.md"), "utf8");
  if (!canonical.trim()) throw new Error("rules/AGENTS.md is empty");
  const drift: string[] = [];
  for (const [path, prefix] of copies) {
    const relative = `rules/${path}`;
    const destination = join(root, relative);
    const expected = prefix + canonical;
    let actual: string | undefined;
    try {
      actual = await readFile(destination, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    if (actual !== expected) {
      drift.push(relative);
      if (write) {
        await mkdir(dirname(destination), { recursive: true });
        await writeFile(destination, expected);
      }
    }
  }
  return drift;
}

if (import.meta.main) {
  try {
    const args = process.argv.slice(2);
    if (args.length > 1 || (args.length === 1 && args[0] !== "--write")) {
      throw new Error("Usage: bun scripts/check-rules.ts [--write]");
    }
    const write = args[0] === "--write";
    const drift = await syncRules(resolve(import.meta.dir, ".."), write);
    if (drift.length && !write) {
      console.error(drift.map(path => `${path} drifted from rules/AGENTS.md`).join("\n"));
      console.error("Run bun scripts/check-rules.ts --write to regenerate copies.");
      process.exitCode = 1;
    } else {
      console.log(write ? `Updated ${drift.length} rule copies.` : `${copies.length} rule copies match rules/AGENTS.md.`);
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
