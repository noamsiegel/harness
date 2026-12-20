#!/usr/bin/env bun
import { readFile, readdir } from "node:fs/promises";
import { join, resolve } from "node:path";

/** Skills install independently, so each sender carries the canonical dependency-free module. */
export async function checkCopies(root: string): Promise<string[]> {
  const canonical = await readFile(join(root, "skills/create-artifact/Tools/review-outbox.ts"));
  if (!canonical.length) throw new Error("Canonical review-outbox.ts is empty");
  const drift: string[] = [];
  const entries = await readdir(join(root, "skills"), { withFileTypes: true });
  const senders = new Set(["create-video", ...entries.filter(e => e.isDirectory() && e.name !== "create-artifact").map(e => e.name)]);
  for (const skill of senders) {
    const path = `skills/${skill}/Tools/review-outbox.ts`;
    try {
      if (!(await readFile(join(root, path))).equals(canonical)) drift.push(path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      if (skill === "create-video") drift.push(path);
    }
  }
  return drift;
}

if (import.meta.main) {
  try {
    if (process.argv.length > 2) throw new Error("Usage: bun scripts/check-copies.ts");
    const drift = await checkCopies(resolve(import.meta.dir, ".."));
    if (drift.length) {
      console.error(drift.map(path => `${path} differs from skills/create-artifact/Tools/review-outbox.ts`).join("\n"));
      process.exitCode = 1;
    } else console.log("Review outbox copies are byte-identical.");
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
