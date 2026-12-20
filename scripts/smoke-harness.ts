#!/usr/bin/env bun
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, readdir, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, resolve } from "node:path";

// Integration checks are deliberately separate from the offline repository check.
// Never inherit harness roots, injected extensions, runtime sockets or credentials.
const root = resolve(import.meta.dir, "..");
const scratch = await mkdtemp(join(tmpdir(), "harness-smoke-"));
const cwd = join(scratch, "work");
const home = join(scratch, "home");
const env = {
  PATH: process.env.PATH ?? "",
  HOME: home,
  TMPDIR: scratch,
  XDG_CONFIG_HOME: join(home, ".config"),
  XDG_DATA_HOME: join(home, ".local/share"),
  XDG_STATE_HOME: join(home, ".local/state"),
  XDG_CACHE_HOME: join(home, ".cache"),
  npm_config_cache: join(home, ".npm"),
  CI: "1",
  NO_COLOR: "1",
};
const failures: string[] = [];
const skills = (await readdir(join(root, "skills"), { withFileTypes: true })).filter(entry => entry.isDirectory()).map(entry => entry.name).sort();
const canonical = (await readFile(join(root, "rules/AGENTS.md"), "utf8")).trim();
const catalog = JSON.parse(await readFile(join(root, ".claude-plugin/marketplace.json"), "utf8"));
const plugin = `harness@${catalog.name}`;

async function run(command: string[], required = true) {
  console.log(`$ ${command.map(arg => JSON.stringify(arg)).join(" ")}`);
  const child = Bun.spawn(command, { cwd, env, stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: 120_000 });
  const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
  console.log(`exit ${code}`);
  if (stderr.trim()) console.log(stderr.trim());
  if (required && code !== 0) throw new Error(`${command[0]} ${command[1]} failed (${code}): ${stdout.trim()}`);
  return { code, stdout, stderr };
}

try {
  await mkdir(cwd);
  await mkdir(home);
  console.log(`Isolated HOME=${home}; cwd=${cwd}`);
  try {
    console.log((await run(["omp", "--version"])).stdout.trim());
    console.log((await run(["omp", "plugin", "marketplace", "add", root])).stdout.trim());
    console.log((await run(["omp", "plugin", "install", plugin])).stdout.trim());
    const rendered = (await run(["omp", "render-system", "-p", "--no-project"])).stdout;
    const noRules = (await run(["omp", "render-system", "-p", "--no-project", "--no-rules"])).stdout;
    for (const name of skills) assert(rendered.includes(`- ${name}:`), `OMP prompt missing skill ${name}`);
    assert(canonical, "canonical rules are empty");
    assert(rendered.includes(canonical), "OMP prompt missing full canonical engineering rules");
    assert(!noRules.includes(canonical), "rule evidence must disappear with --no-rules");
    console.log(`PASS OMP prompt: ${skills.join(", ")}`);
    console.log("PASS OMP rules: full canonical body injected; absent with --no-rules");
    const prompt = "List the names of every available skill, then quote the loaded engineering rule about plain hyphens. Do not read any files or call tools; answer only from your provided context.";
    const turn = await run(["omp", "-p", "--no-session", "--no-title", "--no-tools", "--tools", "read", "--no-context-files", "--max-time", "30s", prompt], false);
    console.log(turn.stdout.trim());
    if (turn.code !== 0) failures.push(`OMP print turn blocked: ${turn.stderr.trim() || turn.stdout.trim() || `exit ${turn.code}`}`);
    else {
      for (const name of skills) assert(turn.stdout.includes(name), `OMP answer missing skill ${name}`);
      assert(/hyphen/i.test(turn.stdout), "OMP answer did not identify the engineering rule");
      console.log("PASS OMP print turn: skills and engineering rule confirmed");
    }
  } catch (error) { failures.push(`OMP: ${error instanceof Error ? error.message : error}`); }

  try {
    const installed = await run(["npx", "--yes", "skills", "add", root, "--global", "--agent", "universal", "--skill", "*", "--yes", "--no-telemetry"]);
    console.log(installed.stdout.trim());
    const destination = join(home, ".agents/skills");
    const actual = (await readdir(destination)).sort();
    assert.deepEqual(actual, skills, "global shared skill directory differs from repository skills");
    for (const name of skills) {
      const file = join(destination, name, "SKILL.md");
      const location = relative(await realpath(home), await realpath(file));
      assert(!isAbsolute(location) && location !== ".." && !location.startsWith("../"), `installed skill escapes disposable HOME: ${name}`);
      assert.equal(await readFile(file, "utf8"), await readFile(join(root, "skills", name, "SKILL.md"), "utf8"));
    }
    console.log(`PASS Skills CLI: ${skills.length} matching SKILL.md files in disposable ~/.agents/skills`);
    if (!Bun.which("orca")) failures.push("Orca discovery blocked: orca is not on PATH");
    else {
      const discovery = await run(["orca", "skills", "installed", "--json"], false);
      console.log(discovery.stdout.trim());
      if (discovery.code !== 0) failures.push(`Orca discovery blocked: ${discovery.stderr.trim() || discovery.stdout.trim() || `exit ${discovery.code}`}`);
      else {
        // A successful process is not proof of discovery: require every installed name.
        const result: unknown = JSON.parse(discovery.stdout);
        const names = new Set<string>();
        const collect = (value: unknown) => {
          if (Array.isArray(value)) value.forEach(collect);
          else if (value !== null && typeof value === "object") {
            if ("name" in value && typeof value.name === "string") names.add(value.name);
            Object.values(value).forEach(collect);
          }
        };
        collect(result);
        for (const name of skills) assert(names.has(name), `Orca did not discover ${name}`);
        console.log(`PASS Orca discovered all ${skills.length} installed skills`);
      }
    }
  } catch (error) { failures.push(`Skills CLI / Orca: ${error instanceof Error ? error.message : error}`); }
} finally {
  await rm(scratch, { recursive: true, force: true });
  console.log("Removed disposable HOME and working directory.");
}
for (const failure of failures) console.error(`BLOCKED/FAIL ${failure}`);
if (failures.length) process.exitCode = 1;
