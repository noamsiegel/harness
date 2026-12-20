#!/usr/bin/env bun
import { readFile, readdir, realpath, stat } from "node:fs/promises";
import { dirname, extname, isAbsolute, join, relative, resolve } from "node:path";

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

export async function checkRepo(root: string): Promise<{ failures: string[]; skills: number; files: number }> {
  root = resolve(root);
  const failures: string[] = [];
  const fail = (file: string, line: number, message: string) => failures.push(`${file}:${line}: ${message}`);
  const skills = (await readdir(join(root, "skills"), { withFileTypes: true })).filter(entry => entry.isDirectory()).map(entry => entry.name).sort();
  if (!skills.length) fail("skills", 1, "no skill directories");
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
    } catch (error) { fail(file, 1, `cannot read skill: ${error instanceof Error ? error.message : error}`); }
    try { if (!(await stat(join(root, "skills", name, "LICENSE"))).isFile()) throw new Error("not a file"); }
    catch { fail(file, 1, "skill requires a LICENSE file"); }
  }
  const marketFile = ".claude-plugin/marketplace.json";
  try {
    const market = JSON.parse(await readFile(join(root, marketFile), "utf8"));
    if (!Array.isArray(market.plugins)) throw new Error("plugins must be an array");
    const seen = new Set<string>();
    for (const entry of market.plugins) {
      if (!entry || typeof entry.name !== "string" || !skills.includes(entry.name) || seen.has(entry.name)) {
        fail(marketFile, 1, "entries must name each skill directory exactly once"); continue;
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
  const anchors = new Map<string, Set<string>>();
  for (const file of files) {
    try {
      const bytes = await readFile(join(root, file));
      if (bytes.includes(0)) continue;
      let text: string;
      try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { continue; }
      for (const [index, line] of text.split(/\r?\n/).entries()) {
        const ownerLine = (file === "LICENSE" || /^skills\/[^/]+\/LICENSE$/.test(file)) && /^Copyright \(c\) \d{4} /.test(line)
          || file === "README.md" && /^Reusable agent skills by /.test(line)
          || file === marketFile && /^    "name": "/.test(line);
        const checked = ownerLine ? line.replace(author, "the author") : line;
        for (const marker of privateMarkers) if (marker.test(checked)) fail(file, index + 1, `private marker ${marker.source}`);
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
          if (!inside(root, resolved) || skill && !inside(join(root, skill), resolved)) throw new Error(`link escapes ${skill ?? "repository"}: ${target}`);
          const actual = await realpath(resolved);
          if (!inside(await realpath(root), actual) || skill && !inside(await realpath(join(root, skill)), actual)) throw new Error(`link escapes ${skill ?? "repository"}: ${target}`);
          if (anchor && extname(resolved).toLowerCase() === ".md") {
            let slugs = anchors.get(actual);
            if (!slugs) { slugs = headings(await readFile(actual, "utf8")); anchors.set(actual, slugs); }
            if (!slugs.has(anchor)) throw new Error(`broken anchor: ${target}`);
          }
        } catch (error) { fail(file, line, error instanceof Error && /^(?:link escapes|broken anchor)/.test(error.message) ? error.message : `broken link: ${target}`); }
      }
    } catch (error) { fail(file, 1, `cannot scan tracked file: ${error instanceof Error ? error.message : error}`); }
  }
  return { failures, skills: skills.length, files: files.length };
}

if (import.meta.main) {
  const result = await checkRepo(resolve(import.meta.dir, ".."));
  if (result.failures.length) { console.error(result.failures.join("\n")); process.exit(1); }
  console.log(`Checked ${result.skills} skill(s), marketplace and ${result.files} tracked files.`);
}
