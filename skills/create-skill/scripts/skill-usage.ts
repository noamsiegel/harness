#!/usr/bin/env bun
import { createReadStream } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";

type Harness = "omp" | "codex" | "claude";
type Row = {
  type?: string; id?: string; uuid?: string; sessionId?: string; role?: string; name?: string;
  toolCallId?: string; call_id?: string; recipient_name?: string; skill?: string;
  path?: string; file_path?: string; cmd?: string; text?: string;
  timestamp?: string | number; exit_code?: number; isError?: boolean; is_error?: boolean; isMeta?: boolean;
  command?: string | string[]; content?: string | Row[]; output?: string | Row[]; aggregated_output?: string;
  arguments?: Row; parameters?: Row; input?: Row; message?: Row; payload?: Row; item?: Row; tool_uses?: Row[];
};
type Counts = { correction: number; repeat: number; approval: number; total: number };
type Cell = { loads: number; lastUsed: string | null; sessions: Set<string>; interventions: Counts; frictionReports: number };
type Coverage = { firstLog: string | null; lastLog: string | null; files: number; errors: number; undatedRows: number; complete: boolean };
type Attestation = Partial<Record<Harness, { from: string; through: string; complete: boolean }>>;
export type Options = {
  roots: Partial<Record<Harness, string[]>>;
  skills: string[];
  safety?: string[];
  coverage?: Attestation;
  retentionDays?: number;
  now?: Date;
};
const harnesses: Harness[] = ["omp", "codex", "claude"];
const day = 86_400_000;
const uri = "skill" + "://";
const slug = /^[a-z0-9]+(?:-[a-z0-9]+)*(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)?$/;
const counts = (): Counts => ({ correction: 0, repeat: 0, approval: 0, total: 0 });
const cell = (): Cell => ({ loads: 0, lastUsed: null, sessions: new Set(), interventions: counts(), frictionReports: 0 });
const text = (value: unknown): string => typeof value === "string" ? value : Array.isArray(value) ? value.map(part => typeof part === "string" ? part : part && typeof part === "object" && "text" in part && typeof part.text === "string" ? part.text : "").join("\n") : "";
const millis = (value: unknown): number => typeof value === "number" ? value : typeof value === "string" ? Date.parse(value) : NaN;
const cleanText = (value: string) => value.replace(/<(skills_instructions|system-reminder|environment_context|turn_aborted)\b[^>]*>[\s\S]*?<\/\1>/gi, "").trim();
const normalized = (value: string) => value.toLowerCase().replace(/\s+/g, " ").trim();

// Validate every field consumed below. Unknown producer fields remain untouched.
function parseRow(value: unknown): Row {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("expected log object");
  for (const [key, item] of Object.entries(value)) {
    if (item === undefined || item === null) continue;
    if (["type", "id", "uuid", "sessionId", "role", "name", "toolCallId", "call_id", "recipient_name", "skill", "path", "file_path", "cmd", "text", "aggregated_output"].includes(key)) {
      if (typeof item !== "string") throw new Error("invalid log string");
    } else if (["isError", "is_error", "isMeta"].includes(key)) {
      if (typeof item !== "boolean") throw new Error("invalid log boolean");
    } else if (key === "timestamp") {
      if (typeof item !== "string" && typeof item !== "number") throw new Error("invalid log date");
    } else if (key === "exit_code") {
      if (typeof item !== "number") throw new Error("invalid exit code");
    } else if (key === "command") {
      if (typeof item !== "string" && !(Array.isArray(item) && item.every(word => typeof word === "string"))) throw new Error("invalid command");
    } else if (["content", "output"].includes(key)) {
      if (typeof item !== "string") {
        if (!Array.isArray(item)) throw new Error("invalid content");
        for (const part of item) parseRow(part);
      }
    } else if (key === "tool_uses") {
      if (!Array.isArray(item)) throw new Error("invalid parallel calls");
      for (const part of item) parseRow(part);
    } else if (["arguments", "parameters", "input", "message", "payload", "item"].includes(key)) {
      const owner = "name" in value ? value.name : undefined;
      if (key === "input" && owner !== "Skill") continue;
      if (key === "arguments" && !["read", "parallel", "multi_tool_use.parallel", "exec_command", "shell", "shell_command", "read_file", "functions.read", "functions.read_file", "functions.exec_command", "functions.shell", "functions.shell_command"].includes(String(owner))) continue;
      if (key === "parameters" && (!("recipient_name" in value) || value.recipient_name !== "functions.read")) continue;
      if (key === "arguments" && typeof item === "string") {
        Object.assign(value, { arguments: parseRow(JSON.parse(item)) });
      } else if (key !== "message" || typeof item !== "string") parseRow(item);
    }
  }
  // The recursive checks above validate every consumed property in Row.
  return value as Row;
}

/** Lexical hints, not a judgment of correctness or causal attribution. */
export function intervention(value: string, previous = ""): Counts {
  const source = cleanText(value), lower = normalized(source);
  const correction = /^(?:no\b|wrong\b|incorrect\b|that(?:'s| is) (?:wrong|not)|you (?:missed|forgot|didn['’]t)|i (?:meant|said)\b)/i.test(source);
  const repeat = /\b(?:try again|once again|i already (?:asked|said)|as i (?:said|asked)|repeat that)\b/i.test(source) || lower.length >= 20 && lower === previous;
  const approval = /^(?:yes\b|approved\b|approve\b|go ahead\b|proceed\b|looks good\b|lgtm\b)/i.test(source);
  return { correction: +correction, repeat: +repeat, approval: +approval, total: +(correction || repeat || approval) };
}

async function* files(root: string): AsyncGenerator<string> {
  const info = await stat(root);
  if (info.isFile()) { if (root.endsWith(".jsonl")) yield resolve(root); else throw new Error("expected JSONL file"); return; }
  for (const entry of (await readdir(root, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.isDirectory()) yield* files(join(root, entry.name));
    else if (entry.isFile() && entry.name.endsWith(".jsonl")) yield resolve(root, entry.name);
  }
}

async function inventory(roots: string[], safety: Set<string>): Promise<Set<string>> {
  const names = new Set<string>();
  for (const root of roots) {
    for (const entry of await readdir(root, { withFileTypes: true })) {
      if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
      let source: string;
      try { source = await readFile(join(root, entry.name, "SKILL.md"), "utf8"); }
      catch (error) { if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") continue; throw new Error("cannot read skill inventory"); }
      const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(source)?.[1];
      const meta: unknown = front ? Bun.YAML.parse(front) : undefined;
      if (!meta || typeof meta !== "object" || !("name" in meta) || typeof meta.name !== "string" || !slug.test(meta.name)) throw new Error("invalid skill inventory frontmatter");
      names.add(meta.name);
      if ("metadata" in meta && meta.metadata && typeof meta.metadata === "object" && "safety" in meta.metadata && meta.metadata.safety === "true") safety.add(meta.name);
    }
  }
  return names;
}

function uriSkill(path: unknown, known: Set<string>): string[] {
  if (typeof path !== "string" || !path.startsWith(uri)) return [];
  const name = path.slice(uri.length).replace(/:\d.*$/, "").replace(/\/$/, "");
  return slug.test(name) && (!name.includes("/") || known.has(name)) ? [name] : [];
}

function fileSkill(path: unknown): string[] {
  if (typeof path !== "string") return [];
  const match = /(?:^|\/)([a-z0-9]+(?:-[a-z0-9]+)*)\/SKILL\.md(?::[\d,+-]+)?$/.exec(path);
  return match ? [match[1]!] : [];
}

// Do not execute shell text. Only count file arguments of literal read commands.
function commandSkills(command: unknown): string[] {
  const readers = ["cat", "head", "tail", "sed", "bat"];
  if (Array.isArray(command)) {
    if (readers.includes(command[0])) return [...new Set(command.slice(1).flatMap(fileSkill))];
    command = command.at(-1);
  }
  if (typeof command !== "string" || /[`$<>]/.test(command)) return [];
  const segments: string[][] = [[]];
  let token = "", quote = "";
  for (let index = 0; index < command.length; index++) {
    const char = command[index]!;
    if (quote) { if (char === quote) quote = ""; else token += char; continue; }
    if (char === "'" || char === "\"") { quote = char; continue; }
    if (char === "\\") { token += command[++index] ?? ""; continue; }
    if (/\s|[;&|]/.test(char)) {
      if (token) { segments.at(-1)!.push(token); token = ""; }
      if (/[;&|\n]/.test(char)) segments.push([]);
    } else token += char;
  }
  if (quote) return [];
  if (token) segments.at(-1)!.push(token);
  const found = new Set<string>();
  for (const [reader, ...args] of segments) if (readers.includes(reader!)) for (const arg of args) for (const name of fileSkill(arg)) found.add(name);
  return [...found];
}


function successful(output: string, error: unknown): boolean {
  return error !== true && !!output.trim() && !/^\s*(?:Error:|ENOENT\b|\[?tool (?:error|failed))/i.test(output);
}

export async function summarize(options: Options) {
  const now = options.now ?? new Date(), end = now.getTime(), retentionDays = options.retentionDays ?? 180;
  if (!Number.isFinite(end) || !Number.isInteger(retentionDays) || retentionDays < 1) throw new Error("invalid date or retention days");
  const since = end - retentionDays * day, retirementSince = end - 90 * day;
  const safety = new Set(options.safety ?? []), known = await inventory(options.skills, safety);
  const data = new Map<string, Map<Harness, Cell>>();
  const get = (name: string, harness: Harness) => {
    let skill = data.get(name); if (!skill) data.set(name, skill = new Map());
    let value = skill.get(harness); if (!value) skill.set(harness, value = cell());
    return value;
  };
  for (const name of known) data.set(name, new Map());
  const coverage = {} as Record<Harness, Coverage>;
  const seenFiles = new Set<string>();
  for (const harness of harnesses) {
    const cover: Coverage = coverage[harness] = { firstLog: null, lastLog: null, files: 0, errors: 0, undatedRows: 0, complete: false };
    const sessions = new Map<string, { active: Set<string>; pending: Map<string, { names: string[]; command: boolean }>; loaded: Set<string>; seenRows: Set<string> }>();
    for (const root of options.roots[harness] ?? []) {
      try {
        for await (const file of files(root)) {
          if (seenFiles.has(harness + file)) continue;
          seenFiles.add(harness + file); cover.files++;
          let session = file, sessionStart = -Infinity, previous = "";
          let previousEvent: { source: string; text: string; time: number } | undefined;
          let active = new Set<string>(), pending = new Map<string, { names: string[]; command: boolean }>(), loaded = new Set<string>(), seenRows = new Set<string>();
          const identify = (id: string) => {
            session = id;
            const existing = sessions.get(id);
            if (existing) ({ active, pending, loaded, seenRows } = existing);
            else {
              active = new Set(); pending = new Map(); loaded = new Set(); seenRows = new Set();
              sessions.set(id, { active, pending, loaded, seenRows });
            }
          };
          const load = (id: string, names: string[], time: number) => {
            if (loaded.has(id)) return; loaded.add(id);
            for (const name of names) {
              const value = get(name, harness), date = new Date(time).toISOString();
              value.loads++; value.sessions.add(session); active.add(name);
              if (!value.lastUsed || date > value.lastUsed) value.lastUsed = date;
            }
          };
          const user = (source: string, origin = harness as string, time = 0) => {
            source = cleanText(source);
            if (!source || /^\s*(?:\[peer:|<hc\b|<system\b)/i.test(source)) return;
            const current = normalized(source);
            if (previousEvent?.source !== origin && previousEvent?.text === current && Math.abs(time - previousEvent.time) < 1000) return;
            previousEvent = { source: origin, text: current, time };
            const signal = intervention(source, previous); previous = current;
            for (const name of active) {
              const target = get(name, harness).interventions;
              for (const key of Object.keys(signal) as (keyof Counts)[]) target[key] += signal[key];
            }
          };
          const assistant = (source: string) => {
            for (const line of source.split("\n").filter(line => /^\s*Friction:/i.test(line) && !/^\s*Friction:\s*none\.?\s*$/i.test(line))) {
              const tokens = new Set(line.match(/[a-z0-9]+(?:-[a-z0-9]+)*(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)?/gi));
              for (const name of new Set([...known, ...active])) if (tokens.has(name)) get(name, harness).frictionReports++;
            }
          };
          try {
            const stream = createReadStream(file);
            const lines = createInterface({ input: stream, crlfDelay: Infinity });
            // A file can disappear or become unreadable after directory enumeration.
            stream.on("error", () => lines.close());
            let streamError = false; stream.on("error", () => { streamError = true; });
            for await (const line of lines) {
              if (!line.trim()) continue;
              let row: Row;
              try { row = parseRow(JSON.parse(line)); }
              catch { cover.errors++; continue; }
              const time = millis(row.timestamp ?? row.message?.timestamp);
              if (Number.isFinite(time) && time <= end) {
                const date = new Date(time).toISOString();
                if (!cover.firstLog || date < cover.firstLog) cover.firstLog = date;
                if (!cover.lastLog || date > cover.lastLog) cover.lastLog = date;
              }
              if (row.type === "session" || row.type === "session_meta") {
                identify(String(row.id ?? row.payload?.id ?? file));
                if (harness === "omp" && Number.isFinite(time)) sessionStart = time;
                continue;
              }
              if (!Number.isFinite(time)) { if (harness === "claude" ? ["assistant", "user"].includes(row.type ?? "") : row.type === "message" || row.type === "response_item") cover.undatedRows++; continue; }
              if (time < since || time > end || time < sessionStart) continue;
              if (harness === "claude" && row.sessionId) identify(row.sessionId);
              const rowId = row.uuid ?? row.id ?? row.payload?.id ?? row.payload?.item?.id;
              if (rowId && seenRows.has(rowId)) continue;
              if (rowId) seenRows.add(rowId);
              const message = row.message ?? {}, payload = row.payload ?? {};
              if (harness === "omp") {
                if (row.type !== "message") continue;
                if (message.role === "assistant") {
                  assistant(text(message.content));
                  for (const call of Array.isArray(message.content) ? message.content : []) {
                    if (call.type !== "toolCall") continue;
                    if (["parallel", "multi_tool_use.parallel"].includes(call.name ?? "")) {
                      if (call.arguments?.tool_uses?.some(child => child.recipient_name === "functions.read" && uriSkill(child.parameters?.path, known).length)) cover.errors++;
                      continue; // Wrapper success cannot prove each nested read succeeded.
                    }
                    if (call.name !== "read") continue;
                    const names = uriSkill(call.arguments?.path, known);
                    if (names.length && call.id) {
                      const old = pending.get(call.id)?.names ?? [];
                      pending.set(call.id, { names: [...old, ...names], command: false });
                    }
                  }
                } else if (message.role === "toolResult") {
                  const call = pending.get(message.toolCallId);
                  if (call && successful(text(message.content), message.isError)) load(message.toolCallId, call.names, time);
                  pending.delete(message.toolCallId);
                } else if (message.role === "user" && !message.isMeta) user(text(message.content));
              } else if (harness === "claude") {
                if (!["assistant", "user"].includes(row.type ?? "")) continue;
                if (message.role === "assistant") {
                  assistant(text(message.content));
                  for (const part of Array.isArray(message.content) ? message.content : []) if (part.type === "tool_use" && part.name === "Skill" && part.id && slug.test(part.input?.skill ?? "")) load(part.id, [part.input!.skill!], time);
                } else if (message.role === "user" && !row.isMeta) user(text(message.content));
              } else {
                if (row.type === "response_item" && payload.type === "function_call") {
                  const args = payload.arguments;
                  const name = String(payload.name ?? "").replace(/^functions\./, "");
                  const command = ["exec_command", "shell", "shell_command"].includes(name);
                  const names = command ? commandSkills(args?.cmd ?? args?.command) : ["read", "read_file"].includes(name) ? fileSkill(args?.path ?? args?.file_path) : [];
                  if (names.length) pending.set(payload.call_id, { names, command });
                } else if (row.type === "response_item" && payload.type === "function_call_output") {
                  const call = pending.get(payload.call_id), output = text(payload.output);
                  if (call && successful(output, payload.is_error)) {
                    const names = call.command ? call.names.filter(name => /(?:Process exited with code 0|["']?exit_code["']?\s*:\s*0)/.test(output) && new RegExp(`(?:^|\\n)name:\\s*["']?${name}["']?\\s*(?:\\n|$)`).test(output)) : call.names;
                    if (names.length) load(payload.call_id, names, time);
                  }
                  pending.delete(payload.call_id);
                } else if (row.type === "event_msg" && payload.type === "item_completed") {
                  const item = payload.item ?? {};
                  if (item.type === "CommandExecution" && item.exit_code === 0) {
                    const output = text(item.aggregated_output);
                    const names = commandSkills(item.command).filter(name => new RegExp(`(?:^|\\n)name:\\s*["']?${name}["']?\\s*(?:\\n|$)`).test(output));
                    if (names.length) load(item.id, names, time);
                  } else if (item.type === "UserMessage") user(text(item.content), "item_completed", time);
                  else if (item.type === "AgentMessage") assistant(text(item.text ?? item.content));
                } else if (row.type === "response_item" && payload.type === "message") {
                  if (payload.role === "user") user(text(payload.content), "response_item", time);
                  else if (payload.role === "assistant") assistant(text(payload.content));
                } else if (row.type === "event_msg" && payload.type === "user_message") user(text(payload.message), "user_message", time);
              }
            }
            if (streamError) cover.errors++;
          } catch { cover.errors++; }
        }
      } catch { cover.errors++; }
    }
    const attested = options.coverage?.[harness];
    cover.complete = !!options.roots[harness]?.length && cover.errors === 0 && cover.undatedRows === 0 && attested?.complete === true && millis(attested.from) <= retirementSince && millis(attested.through) >= end;
  }
  const fullCoverage = retentionDays >= 90 && harnesses.filter(h => options.roots[h]?.length).length > 0 && harnesses.filter(h => options.roots[h]?.length).every(h => coverage[h].complete);
  const skills = [...data].map(([name, byHarness]) => {
    const perHarness = Object.fromEntries([...byHarness].sort(([a], [b]) => a.localeCompare(b)).map(([harness, value]) => [harness, { ...value, sessions: value.sessions.size }]));
    const values = [...byHarness.values()], loads = values.reduce((sum, value) => sum + value.loads, 0);
    const lastUsed = values.map(value => value.lastUsed).filter((date): date is string => date !== null).sort().at(-1) ?? null;
    const recentlyUsed = lastUsed !== null && Date.parse(lastUsed) >= retirementSince;
    return { name, loads, lastUsed, sessions: values.reduce((sum, value) => sum + value.sessions.size, 0), safety: safety.has(name), retirementReview: known.has(name) && !safety.has(name) && !recentlyUsed && fullCoverage, perHarness };
  }).sort((a, b) => b.loads - a.loads || a.name.localeCompare(b.name));
  return {
    generatedAt: now.toISOString(), retentionDays, since: new Date(since).toISOString(), coverage,
    detectors: { omp: "successful matched read/result", codex: "successful read or literal command with matching skill frontmatter", claude: "Skill tool_use; not verified against a real invocation log" },
    attribution: "Interventions after a load are session co-occurrence, not causal skill outcomes. Claude loads are invocations, not verified successful results.",
    skills,
  };
}

const help = `Usage: bun skill-usage.ts [options]
Read-only local JSON tally. Requires Bun; no dependencies or network. Relative paths use cwd.
  --omp-root PATH       Repeatable JSONL file/directory (env SKILL_USAGE_OMP_ROOT)
  --codex-root PATH     Repeatable JSONL file/directory (env SKILL_USAGE_CODEX_ROOT)
  --claude-root PATH    Repeatable JSONL file/directory (env SKILL_USAGE_CLAUDE_ROOT)
  --skills PATH         Repeatable parent of skill folders (default: bundled skills)
  --safety-file PATH    JSON array of safety-exempt skill names
  --coverage PATH       Owner-attested complete intervals by harness; see maintenance policy
  --retention-days N    Derived observation window (default 180); no state is written
  --now ISO_DATE        Fixed report end for reproducible reviews (default current time)
  --help                Print help without reading logs
Defaults: ~/.omp/agent/sessions, ~/.codex/sessions, ~/.claude/projects.
Flags override environment. Errors are counted in coverage; incomplete coverage blocks retirement.
Exit 0: complete scan; 1: scan gaps (JSON still emitted); 2: invalid arguments/configuration.
Example: bun skill-usage.ts --omp-root ./fixtures/omp --retention-days 180
`;

if (import.meta.main) {
  try {
    const { values } = parseArgs({ args: Bun.argv.slice(2), strict: true, options: {
      "omp-root": { type: "string", multiple: true }, "codex-root": { type: "string", multiple: true }, "claude-root": { type: "string", multiple: true },
      skills: { type: "string", multiple: true }, "safety-file": { type: "string" }, coverage: { type: "string" },
      "retention-days": { type: "string" }, now: { type: "string" }, help: { type: "boolean" },
    } });
    if (values.help) { console.log(help); process.exit(0); }
    const roots = Object.fromEntries(harnesses.map(h => [h, values[`${h}-root`] ?? [process.env[`SKILL_USAGE_${h.toUpperCase()}_ROOT`] ?? join(homedir(), h === "omp" ? ".omp/agent/sessions" : h === "codex" ? ".codex/sessions" : ".claude/projects")]]));
    const safety = values["safety-file"] ? JSON.parse(await readFile(values["safety-file"], "utf8")) : [];
    if (!Array.isArray(safety) || safety.some(name => typeof name !== "string" || !slug.test(name))) throw new Error("safety file must be an array of skill names");
    const coverage = values.coverage ? JSON.parse(await readFile(values.coverage, "utf8")) : {};
    const validCoverage: Attestation = {};
    if (!coverage || typeof coverage !== "object" || Array.isArray(coverage)) throw new Error("invalid coverage attestations");
    for (const [h, value] of Object.entries(coverage)) {
      if (!harnesses.includes(h as Harness) || !value || typeof value !== "object" || !("complete" in value) || value.complete !== true || !("from" in value) || typeof value.from !== "string" || !("through" in value) || typeof value.through !== "string" || !Number.isFinite(millis(value.from)) || !Number.isFinite(millis(value.through)) || millis(value.from) > millis(value.through)) throw new Error("invalid coverage attestations");
      validCoverage[h as Harness] = { from: value.from, through: value.through, complete: true };
    }
    const report = await summarize({ roots, skills: values.skills ?? [resolve(import.meta.dir, "../..")], safety, coverage: validCoverage, retentionDays: values["retention-days"] === undefined ? 180 : Number(values["retention-days"]), now: values.now ? new Date(values.now) : undefined });
    console.log(JSON.stringify(report, null, 2));
    if (Object.values(report.coverage).some(value => value.errors || value.undatedRows)) process.exitCode = 1;
  } catch {
    console.error("Invalid arguments or unreadable configuration. Use --help; no transcript content is printed."); process.exitCode = 2;
  }
}
