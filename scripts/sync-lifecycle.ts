#!/usr/bin/env bun
import { copyFile, mkdir, readFile, readdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { validateLifecycle } from "../shared/lifecycle.ts";

if (Bun.argv.length !== 2) {
  console.error("Usage: bun scripts/sync-lifecycle.ts\nCopy shared/lifecycle.ts into every skill declaring lifecycle.json.");
  process.exit(Bun.argv.length === 3 && ["--help", "-h"].includes(Bun.argv[2]!) ? 0 : 1);
}
const root = resolve(import.meta.dir, ".."), targets: string[] = [];
for (const entry of await readdir(join(root, "skills"), { withFileTypes: true })) {
  if (!entry.isDirectory()) continue;
  const path = join(root, "skills", entry.name);
  let source: string;
  try { source = await readFile(join(path, "lifecycle.json"), "utf8"); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") continue; throw error; }
  const definition = validateLifecycle(JSON.parse(source));
  if (definition.name !== entry.name) throw new Error(`Lifecycle name does not match skill directory: ${entry.name}`);
  targets.push(path);
}
// Validate every definition before writing any copy.
for (const target of targets) {
  await mkdir(join(target, "Tools"), { recursive: true });
  await copyFile(join(root, "shared/lifecycle.ts"), join(target, "Tools/lifecycle.ts"));
}
console.log(`Synced ${targets.length} lifecycle checker(s).`);
