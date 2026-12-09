#!/usr/bin/env bun
import { readFile, readdir } from "node:fs/promises";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dir, "..");
const failures: string[] = [];
const fail = (file: string, line: number, message: string) => failures.push(`${file}:${line}: ${message}`);
const skills = (await readdir(join(root, "skills"), { withFileTypes: true })).filter(entry => entry.isDirectory()).map(entry => entry.name).sort();
if (!skills.length) fail("skills", 1, "no skill directories");
for (const name of skills) {
  const file = `skills/${name}/SKILL.md`;
  try {
    const source = await readFile(join(root, file), "utf8");
    const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(source)?.[1];
    const metadata = frontmatter ? Bun.YAML.parse(frontmatter) as { name?: unknown; description?: unknown } : undefined;
    if (!metadata || metadata.name !== name) fail(file, 1, "frontmatter name must match directory");
    if (typeof metadata?.description !== "string" || !metadata.description.trim()) fail(file, 1, "frontmatter requires a nonempty description");
  } catch (error) { fail(file, 1, `cannot read skill: ${error instanceof Error ? error.message : error}`); }
}
const marketFile = ".claude-plugin/marketplace.json";
try {
  const market = JSON.parse(await readFile(join(root, marketFile), "utf8"));
  if (!Array.isArray(market.plugins)) throw new Error("plugins must be an array");
  const seen = new Set<string>();
  for (const entry of market.plugins) {
    if (!entry || typeof entry.name !== "string" || !skills.includes(entry.name) || seen.has(entry.name)) {
      fail(marketFile, 1, "entries must name each skill directory exactly once");
      continue;
    }
    seen.add(entry.name);
    if (entry.source !== "./" || entry.strict !== false || !Array.isArray(entry.skills) || entry.skills.length !== 1 || entry.skills[0] !== `./skills/${entry.name}`) fail(marketFile, 1, `invalid root-source skill entry: ${entry.name}`);
  }
  for (const name of skills) if (!seen.has(name)) fail(marketFile, 1, `missing skill entry: ${name}`);
} catch (error) { fail(marketFile, 1, `invalid marketplace: ${error instanceof Error ? error.message : error}`); }

// Escape or split the patterns so the scanner's own source obeys its policy.
const privateMarkers = [
  /\/Users\//i, /\/home\/[a-z]/i, /\.pai\//i, /rule:\/\//i, /skill:\/\//i,
  /acc_[0-9a-f]{8}/i, /\bnoam\b/i, /main[s]tay/i, /tailf28[a]84/i,
  /mac[-]studio/i, /open[b]ao/i, /1pass[w]ord/i,
];
const author = new RegExp("\\bno" + "am Siegel\\b", "gi");
const tracked = Bun.spawnSync(["git", "-C", root, "ls-files", "-z"], { stdout: "pipe", stderr: "pipe" });
if (tracked.exitCode !== 0) throw new Error(tracked.stderr.toString());
const files = tracked.stdout.toString().split("\0").filter(Boolean);
if (!files.length) fail(".", 1, "no tracked files; stage the intended files before checking");
for (const file of files) {
  try {
    const bytes = await readFile(join(root, file));
    if (bytes.includes(0)) continue;
    let text: string;
    try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
    catch { continue; }
    for (const [index, line] of text.split(/\r?\n/).entries()) {
      const ownerLine = file === "LICENSE" && /^Copyright \(c\) \d{4} /.test(line)
        || file === "README.md" && /^Reusable agent skills by /.test(line)
        || file === marketFile && /^    "name": "/.test(line);
      const checked = ownerLine ? line.replace(author, "the author") : line;
      for (const marker of privateMarkers) if (marker.test(checked)) fail(file, index + 1, `private marker ${marker.source}`);
    }
  } catch (error) { fail(file, 1, `cannot scan tracked file: ${error instanceof Error ? error.message : error}`); }
}
if (failures.length) {
  console.error(failures.join("\n"));
  process.exit(1);
}
console.log(`Checked ${skills.length} skill(s), marketplace and ${files.length} tracked files.`);
