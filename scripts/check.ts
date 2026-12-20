#!/usr/bin/env bun
import { readFile, readdir, realpath, stat, writeFile } from "node:fs/promises";
import { dirname, extname, isAbsolute, join, relative, resolve } from "node:path";
import { validateLifecycle } from "../shared/lifecycle.ts";
import { syncRules } from "./check-rules";

const fields: Record<string, true> = { name: true, description: true, license: true, compatibility: true, metadata: true, "allowed-tools": true };
const record = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const inside = (parent: string, child: string) => { const path = relative(parent, child); return !isAbsolute(path) && path !== ".." && !path.startsWith("../"); };

// Preserve line numbers while excluding examples from link and heading checks.
function prose(source: string): string {
  let fence = "", width = 0;
  return source.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, text => text.replace(/[^\n]/g, " ")).split("\n").map(line => {
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (marker && marker[1]![0] === fence && marker[1]!.length >= width && !marker[2]!.trim()) fence = "";
      return "";
    }
    if (marker) { fence = marker[1]![0]!; width = marker[1]!.length; return ""; }
    return line;
  }).join("\n");
}

function headings(source: string): Set<string> {
  const slugs = new Set<string>(), lines = prose(source).split("\n");
  for (let i = 0; i < lines.length; i++) {
    const atx = /^ {0,3}#{1,6}[ \t]+(.*?)(?:[ \t]+#+[ \t]*)?$/.exec(lines[i]!);
    const text = atx?.[1] ?? (i + 1 < lines.length && /^ {0,3}(?:=+|-+)[ \t]*$/.test(lines[i + 1]!) && lines[i]!.trim() ? lines[i++]!.trim() : undefined);
    if (text === undefined) continue;
    const base = text.trim().replace(/<[^>]*>/g, "").replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/(^|[\s(])_{1,2}(\S(?:.*?\S)?)_{1,2}(?=$|[\s).,!?:;])/g, "$1$2")
      .replace(/&(?:amp|lt|gt|quot|apos|#\d+|#x[\da-f]+);/gi, entity => {
        const named: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&apos;": "'" };
        return named[entity.toLowerCase()] ?? String.fromCodePoint(/^&#x/i.test(entity) ? parseInt(entity.slice(3), 16) : parseInt(entity.slice(2), 10));
      }).toLowerCase().replace(/[^\p{L}\p{M}\p{N}_\- ]/gu, "").replace(/ /g, "-");
    let slug = base, n = 0;
    while (slugs.has(slug)) slug = `${base}-${++n}`;
    slugs.add(slug);
  }
  return slugs;
}

function links(source: string): { target: string; line: number }[] {
  const found: { target: string; line: number }[] = [];
  const text = prose(source).replace(/(`+)[\s\S]*?\1/g, value => value.replace(/[^\n]/g, " "));
  // Reference definitions are checked too, including ones used by images.
  for (const match of text.matchAll(/^ {0,3}\[[^\]\n]+\]:\s*(?:<([^>\n]+)>|(\S+))/gm)) {
    found.push({ target: match[1] ?? match[2]!, line: text.slice(0, match.index).split("\n").length });
  }
  for (const match of text.matchAll(/(?<!\\)\]\(/g)) {
    let i = match.index! + 2, depth = 0, target = "";
    while (/\s/.test(text[i] ?? "") && i < text.length) i++;
    if (text[i] === "<") {
      const end = text.indexOf(">", i + 1);
      if (end < 0) continue;
      target = text.slice(i + 1, end);
    } else {
      for (; i < text.length; i++) {
        const ch = text[i]!;
        if (ch === "\\" && i + 1 < text.length) { target += text[++i]; continue; }
        if (ch === "(") depth++;
        if (ch === ")") { if (!depth) break; depth--; }
        if (/\s/.test(ch) && !depth) break;
        target += ch;
      }
    }
    found.push({ target, line: text.slice(0, match.index).split("\n").length });
  }
  return found;
}

const slug = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const nonempty = (value: unknown): value is string => typeof value === "string" && !!value.trim();

function validCron(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const parts = value.trim().split(/\s+/), bounds = [[0, 59], [0, 23], [1, 31], [1, 12], [0, 6]];
  return parts.length === 5 && parts.every((part, index) => part.split(",").every(item => {
    const match = /^(\*|\d+(?:-\d+)?)(?:\/([1-9]\d*))?$/.exec(item);
    if (!match) return false;
    if (match[1] === "*") return true;
    const [start, end = start] = match[1]!.split("-").map(Number), [min, max] = bounds[index]!;
    return start! >= min! && end! <= max! && start! <= end!;
  }));
}

function checkBot(source: string, name: string, skills: string[], fail: (message: string) => void) {
  const mapping = (value: unknown, keys: string[], label: string): value is Record<string, unknown> => {
    if (!record(value)) { fail(`${label} must be a mapping`); return false; }
    for (const key of Object.keys(value)) if (!keys.includes(key)) fail(`unknown ${label} key: ${key}`);
    return true;
  };
  const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(source)?.[1];
  const metadata: unknown = frontmatter ? Bun.YAML.parse(frontmatter) : undefined;
  if (!mapping(metadata, ["format", "name", "kind", "mission", "routines", "triggers", "skills", "escalation", "feedback_loop", "memory"], "bot frontmatter")) return;
  if (metadata.format !== 1) { fail("bot format must be integer 1; unsupported versions are not loaded"); return; }
  if (!nonempty(metadata.name) || metadata.name.length > 64 || !slug.test(metadata.name)) fail("bot name must be a lowercase slug of at most 64 characters");
  if (metadata.name !== name) fail("bot name must match directory");
  if (metadata.kind !== "recurring" && metadata.kind !== "project") fail("bot kind must be recurring or project");
  if (!nonempty(metadata.mission)) fail("bot mission must be a nonempty string");
  if ("routines" in metadata && (!Array.isArray(metadata.routines) || metadata.routines.some(value => !nonempty(value) || /[\r\n\v\f\u0085\u2028\u2029]/u.test(value)))) fail("bot routines must be an array of nonempty one-line strings");
  if (mapping(metadata.triggers, ["schedules", "events"], "bot triggers")) {
    const { schedules, events } = metadata.triggers;
    if (!Array.isArray(schedules)) fail("bot triggers.schedules must be an array");
    else for (const schedule of schedules) {
      if (!mapping(schedule, ["cron", "timezone"], "bot schedule")) continue;
      if (!validCron(schedule.cron)) fail("bot schedule.cron must be five-field numeric cron with valid ranges and positive steps");
      try {
        if (!nonempty(schedule.timezone)) throw new Error("missing timezone");
        new Intl.DateTimeFormat("en", { timeZone: schedule.timezone });
      } catch { fail("bot schedule.timezone must be an IANA timezone"); }
    }
    if (!Array.isArray(events)) fail("bot triggers.events must be an array");
    else for (const event of events) {
      if (!mapping(event, ["source", "filter"], "bot event")) continue;
      if (!nonempty(event.source)) fail("bot event.source must be a nonempty string");
      if (!record(event.filter) || !Object.keys(event.filter).length || Object.entries(event.filter).some(([key, value]) => !key.trim() || !nonempty(value))) fail("bot event.filter must be a nonempty map of nonempty strings");
    }
    if (metadata.kind === "recurring" && Array.isArray(schedules) && Array.isArray(events) && !schedules.length && !events.length) fail("bot triggers require at least one schedule or event");
  }
  if (!Array.isArray(metadata.skills) || !metadata.skills.length) fail("bot skills must be a nonempty array");
  else for (const skill of metadata.skills) {
    if (!mapping(skill, ["name", "external", "source"], "bot skill")) continue;
    if (!nonempty(skill.name) || skill.name.length > 64 || !slug.test(skill.name)) { fail("bot skill.name must be a lowercase slug of at most 64 characters"); continue; }
    if (skill.external === true) {
      try {
        if (!nonempty(skill.source) || new URL(skill.source).protocol !== "https:") throw new Error("invalid source");
      } catch { fail("external bot skill.source must be an HTTPS URL"); }
    } else {
      if ("external" in skill || "source" in skill) fail("local bot skill must have only a name; mark third-party skills external: true with an HTTPS source");
      if (!skills.includes(skill.name)) fail(`bot skill not found: ${skill.name}`);
    }
  }
  if (!Array.isArray(metadata.escalation) || !metadata.escalation.length || metadata.escalation.some(value => !nonempty(value))) fail("bot escalation must be a nonempty array of nonempty strings");
  if (mapping(metadata.feedback_loop, ["signal", "metric", "change", "rollback", "cadence"], "bot feedback_loop")) {
    for (const key of ["signal", "metric", "change", "rollback", "cadence"]) if (!nonempty(metadata.feedback_loop[key])) fail(`bot feedback_loop.${key} must be a nonempty string`);
  }
  if (mapping(metadata.memory, ["sections", "max_chars", "keyed", "writer", "storage"], "bot memory")) {
    const memory = metadata.memory;
    if (!Array.isArray(memory.sections) || memory.sections.length !== 2 || memory.sections[0] !== "Now" || memory.sections[1] !== "Remember") fail("bot memory.sections must be [Now, Remember]");
    if (typeof memory.max_chars !== "number" || !Number.isInteger(memory.max_chars) || memory.max_chars < 1 || memory.max_chars > 2200) fail("bot memory.max_chars must be an integer from 1 to 2200 Unicode characters");
    if (memory.keyed !== true) fail("bot memory.keyed must be true");
    if (memory.writer !== "single") fail("bot memory.writer must be single");
    if (memory.storage !== "local") fail("bot memory.storage must be local");
  }
  const body = prose(source).split("\n");
  for (const title of ["Mission", "Scope", "Routine", "Escalation", "Feedback loop", "Memory", "Harness wiring"]) {
    if (!body.some(line => line.trimEnd() === `## ${title}`)) fail(`bot requires section: ${title}`);
  }
}

export async function checkRepo(root: string, write = false): Promise<{ failures: string[]; skills: number; bots: number; files: number }> {
  root = resolve(root);
  const failures: string[] = [];
  const fail = (file: string, line: number, message: string) => failures.push(`${file}:${line}: ${message}`);
  const skills = (await readdir(join(root, "skills"), { withFileTypes: true })).filter(entry => entry.isDirectory()).map(entry => entry.name).sort();
  if (!skills.length) fail("skills", 1, "no skill directories");
  const dependencies = new Map<string, string[]>(), optionalLocal = new Set<string>();
  for (const name of skills) {
    const file = `skills/${name}/SKILL.md`;
    try {
      const source = await readFile(join(root, file), "utf8");
      const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(source)?.[1];
      const metadata: unknown = frontmatter ? Bun.YAML.parse(frontmatter) : undefined;
      if (!record(metadata)) { fail(file, 1, "frontmatter must be a mapping"); continue; }
      for (const key of Object.keys(metadata)) if (!Object.hasOwn(fields, key)) fail(file, 1, `unknown frontmatter key: ${key}`);
      if (typeof metadata.name !== "string" || metadata.name.length > 64 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(metadata.name)) fail(file, 1, "frontmatter name must be 1-64 lowercase letters, digits or single hyphens, without edge hyphens");
      if (metadata.name !== name) fail(file, 1, "frontmatter name must match directory");
      if (typeof metadata.description !== "string" || !metadata.description.trim() || metadata.description.length > 1024) fail(file, 1, "frontmatter description must be a nonempty string of at most 1024 characters");
      if (metadata.license !== "MIT") fail(file, 1, "frontmatter license must be MIT");
      if ("compatibility" in metadata && (typeof metadata.compatibility !== "string" || !metadata.compatibility.trim() || metadata.compatibility.length > 500)) fail(file, 1, "frontmatter compatibility must be a nonempty string of at most 500 characters");
      if ("allowed-tools" in metadata && typeof metadata["allowed-tools"] !== "string") fail(file, 1, "frontmatter allowed-tools must be a string");
      if ("metadata" in metadata && (!record(metadata.metadata) || Object.values(metadata.metadata).some(value => typeof value !== "string"))) fail(file, 1, "frontmatter metadata must map strings to strings");
      const required = record(metadata.metadata) ? metadata.metadata["requires-skills"] : undefined;
      const names = typeof required === "string" ? required.trim().split(/\s+/).filter(Boolean) : [];
      dependencies.set(name, names);
      for (const dependency of names) {
        if (!skills.includes(dependency)) fail(file, 1, `required skill does not exist: ${dependency}`);
      }
      if (source.includes("If local/instructions.md exists beside this file, read it before acting; it holds this installation's private rules.")) optionalLocal.add(name);
    } catch (error) { fail(file, 1, `cannot read skill: ${error instanceof Error ? error.message : error}`); }
    try { if (!(await stat(join(root, "skills", name, "LICENSE"))).isFile()) throw new Error("not a file"); }
    catch { fail(file, 1, "skill requires a LICENSE file"); }
    const definitionPath = join(root, "skills", name, "lifecycle.json");
    const checkerPath = join(root, "skills", name, "Tools/lifecycle.ts");
    const present = async (path: string) => { try { await stat(path); return true; } catch (error) { if (record(error) && error.code === "ENOENT") return false; throw error; } };
    if (await present(definitionPath) || await present(checkerPath)) {
      try {
        const definition = validateLifecycle(JSON.parse(await readFile(definitionPath, "utf8")));
        if (definition.name !== name) throw new Error("lifecycle name must match skill directory");
      } catch (error) { fail(`skills/${name}/lifecycle.json`, 1, `invalid lifecycle: ${error instanceof Error ? error.message : error}`); }
      try {
        const [source, vendored] = await Promise.all([readFile(join(root, "shared/lifecycle.ts")), readFile(checkerPath)]);
        if (!source.equals(vendored)) fail(`skills/${name}/Tools/lifecycle.ts`, 1, "lifecycle checker drift; run bun scripts/sync-lifecycle.ts");
      } catch (error) { fail(`skills/${name}/Tools/lifecycle.ts`, 1, `cannot compare lifecycle checker: ${error instanceof Error ? error.message : error}`); }
    }
  }
  let bots: string[] = [];
  try { bots = (await readdir(join(root, "bots"), { withFileTypes: true })).filter(entry => entry.isDirectory()).map(entry => entry.name).sort(); }
  catch (error) { if (!record(error) || error.code !== "ENOENT") throw error; }
  for (const name of bots) {
    const file = `bots/${name}/BOT.md`;
    try { checkBot(await readFile(join(root, file), "utf8"), name, skills, message => fail(file, 1, message)); }
    catch (error) { fail(file, 1, `cannot read bot: ${error instanceof Error ? error.message : error}`); }
  }
  const marketFile = ".claude-plugin/marketplace.json";
  try {
    const market = JSON.parse(await readFile(join(root, marketFile), "utf8"));
    if (market.name !== "harness") fail(marketFile, 1, "marketplace name must be harness");
    if (!Array.isArray(market.plugins)) throw new Error("plugins must be an array");
    const seen = new Set<string>();
    let changed = false;
    const closure = (name: string, found = new Set<string>()): Set<string> => {
      if (found.has(name)) return found;
      found.add(name);
      for (const dependency of [...dependencies.get(name) ?? []].sort()) if (skills.includes(dependency)) closure(dependency, found);
      return found;
    };
    for (const entry of market.plugins) {
      if (!entry || typeof entry.name !== "string" || ![...skills, "harness"].includes(entry.name) || seen.has(entry.name)) {
        fail(marketFile, 1, "entries must name each skill directory and harness exactly once"); continue;
      }
      seen.add(entry.name);
      const expected = entry.name === "harness" ? ["./skills"] : [...closure(entry.name)].map(name => `./skills/${name}`);
      if (write && JSON.stringify(entry.skills) !== JSON.stringify(expected)) { entry.skills = expected; changed = true; }
      if (entry.source !== "./" || entry.strict !== false || JSON.stringify(entry.skills) !== JSON.stringify(expected)) fail(marketFile, 1, `invalid root-source skill entry: ${entry.name}`);
    }
    for (const name of skills) if (!seen.has(name)) fail(marketFile, 1, `missing skill entry: ${name}`);
    if (!seen.has("harness")) fail(marketFile, 1, "missing harness bundle");
    if (changed) await writeFile(join(root, marketFile), JSON.stringify(market, null, 2) + "\n");
  } catch (error) { fail(marketFile, 1, `invalid marketplace: ${error instanceof Error ? error.message : error}`); }
  try {
    for (const path of await syncRules(root)) fail(path, 1, "drifted from rules/AGENTS.md; run bun scripts/check-rules.ts --write");
  } catch (error) { fail("rules/AGENTS.md", 1, `invalid rules: ${error instanceof Error ? error.message : error}`); }

  // Escape or split the patterns so the scanner's own source obeys its policy.
  const privateMarkers = [
    /\/Users\//i, /\/home\/[a-z]/i, /\.pai\//i,
    /acc_[0-9a-f]{8}/i, new RegExp("\\bno" + "am\\b", "i"), /main[s]tay/i, /tailf28[a]84/i,
    /mac[-]studio/i, /open[b]ao/i, /1pass[w]ord/i,
  ];
  const protocolMarkers = [/rule:\/\//i, /skill:\/\//i];
  const author = new RegExp("\\bno" + "am Siegel\\b", "gi");
  const tracked = Bun.spawnSync(["git", "-C", root, "ls-files", "-z"], { stdout: "pipe", stderr: "pipe" });
  if (tracked.exitCode !== 0) throw new Error(tracked.stderr.toString());
  const files = tracked.stdout.toString().split("\0").filter(Boolean);
  if (!files.length) fail(".", 1, "no tracked files; stage the intended files before checking");
  const anchors = new Map<string, Set<string>>();
  for (const file of files) {
    try {
      const bytes = await readFile(join(root, file));
      if (bytes.includes(0)) continue;
      let text: string;
      try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { continue; }
      const markers = file.startsWith("hooks/") ? privateMarkers : [...privateMarkers, ...protocolMarkers];
      for (const [index, line] of text.split(/\r?\n/).entries()) {
        const ownerLine = (file === "LICENSE" || /^skills\/[^/]+\/LICENSE$/.test(file)) && /^Copyright \(c\) \d{4} /.test(line)
          || file === marketFile && /^    "name": "/.test(line);
        const checked = ownerLine ? line.replace(author, "the author") : line;
        for (const marker of markers) if (marker.test(checked)) fail(file, index + 1, `private marker ${marker.source}`);
      }
      if (extname(file).toLowerCase() !== ".md") continue;
      const skill = /^(skills\/[^/]+)\//.exec(file)?.[1];
      for (const { target, line } of links(text)) {
        if (/^(?:https?:|mailto:)/i.test(target)) continue;
        try {
          const hash = target.indexOf("#"), path = decodeURIComponent((hash < 0 ? target : target.slice(0, hash)).split("?")[0]!);
          const anchor = hash < 0 ? "" : decodeURIComponent(target.slice(hash + 1));
          const destination = path.startsWith("/") ? resolve(root, `.${path}`) : resolve(root, dirname(file), path || ".");
          const resolved = !path ? join(root, file) : destination;
          const allowed = (candidate: string) => {
            if (!inside(root, candidate)) throw new Error(`link escapes repository: ${target}`);
            if (!skill || inside(join(root, skill), candidate)) return;
            const dependency = /^skills\/([^/]+)(?:\/|$)/.exec(relative(root, candidate))?.[1];
            if (!dependency) throw new Error(`link escapes ${skill}: ${target}`);
            if (!dependencies.get(skill.slice(7))?.includes(dependency)) throw new Error(`unlisted skill dependency: ${dependency}`);
          };
          // Keep the skill boundary even when a declared sibling is reached through a symlink.
          allowed(resolved);
          let actual: string;
          try { actual = await realpath(resolved); }
          catch (error) {
            if (record(error) && error.code === "ENOENT" && skill && !anchor && resolved === join(root, skill, "local/instructions.md") && optionalLocal.has(skill.slice(7))) continue;
            throw error;
          }
          const canonicalRoot = await realpath(root);
          allowed(resolve(root, relative(canonicalRoot, actual)));
          if (anchor && extname(resolved).toLowerCase() === ".md") {
            let slugs = anchors.get(actual);
            if (!slugs) { slugs = headings(await readFile(actual, "utf8")); anchors.set(actual, slugs); }
            if (!slugs.has(anchor)) throw new Error(`broken anchor: ${target}`);
          }
        } catch (error) { fail(file, line, error instanceof Error && /^(?:link escapes|broken anchor|unlisted skill dependency)/.test(error.message) ? error.message : `broken link: ${target}`); }
      }
    } catch (error) { fail(file, 1, `cannot scan tracked file: ${error instanceof Error ? error.message : error}`); }
  }
  return { failures, skills: skills.length, bots: bots.length, files: files.length };
}

if (import.meta.main) {
  if (process.argv.slice(2).some(arg => arg !== "--write")) throw new Error("Usage: bun scripts/check.ts [--write]");
  const result = await checkRepo(resolve(import.meta.dir, ".."), process.argv.includes("--write"));
  if (result.failures.length) { console.error(result.failures.join("\n")); process.exit(1); }
  console.log(`Checked ${result.skills} skill(s), ${result.bots} bot(s), marketplace and ${result.files} tracked files.`);
}
