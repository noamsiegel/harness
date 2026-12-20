import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";

export type Scope = { session: string; agent: string; coverage?: "agent" | "session" };
export type Action = { tool: string; input: Record<string, unknown>; cwd: string };
type Trigger = { tool: string; path?: string; command?: string };
type Gate = { id: string; requires: string[]; before: Trigger[]; error?: string };
export type Snapshot = { receipts: Record<string, string>; active: string[] };
export type Decision = { allowed: boolean; reason?: string; gates: string[]; requirements: string[]; missing: string[] };
const hash = (text: string) => createHash("sha256").update(text).digest("hex");
const key = (scope: Scope) => JSON.stringify([scope.session, scope.agent]);
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const ompPlaceholder = /\$\$(?:[A-Z0-9]{1,32}_)?[A-Z0-9]{12}(?::[ULCM])?\$\$/;
function deliveredLine(line: string, delivered: string | undefined): boolean {
  if (delivered === line) return true;
  if (!delivered?.includes("$$")) return false;
  const parts = delivered.split(ompPlaceholder);
  return parts.length > 1 && new RegExp("^" + parts.map(part => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".+") + "$").test(line);
}
export const sideEffect = (action: Action) => !/^(read|grep|glob|find|web_search|Read|Glob|Grep|WebSearch)$/i.test(action.tool);
function glob(pattern: string, value: string): boolean {
  return new RegExp("^" + pattern.split("*").map(part => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".*") + "$", "i").test(value);
}
function matches(trigger: Trigger, action: Action): boolean {
  if (!glob(trigger.tool, action.tool)) return false;
  const path = action.input.path ?? action.input.file_path;
  if (trigger.path && (typeof path !== "string" || ![resolve(action.cwd, path), relative(action.cwd, resolve(action.cwd, path))].some(path => glob(trigger.path!, path)))) return false;
  return !trigger.command || new RegExp(trigger.command, "i").test(typeof action.input.command === "string" ? action.input.command : JSON.stringify(action.input));
}
function triggers(value: unknown): value is Trigger[] {
  return Array.isArray(value) && value.length > 0 && value.every(t => record(t) && typeof t.tool === "string" && !!t.tool && Object.keys(t).every(k => ["tool", "path", "command"].includes(k)) && ["path", "command"].every(k => t[k] === undefined || typeof t[k] === "string") && (() => { try { if (t.command) new RegExp(t.command as string); return true; } catch { return false; } })());
}
function inside(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel !== ".." && !rel.startsWith("../") && !isAbsolute(rel);
}
function declarations(root: string): string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  const walk = (dir: string) => {
    const real = realpathSync(dir);
    if (seen.has(real)) return;
    seen.add(real);
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (["node_modules", ".git"].includes(entry.name)) continue;
      const path = join(dir, entry.name);
      if (entry.isDirectory() || entry.isSymbolicLink() && statSync(path).isDirectory()) walk(path);
      else if (entry.name === "gates.json" || dirname(path).endsWith("/gates") && entry.name.endsWith(".json")) found.push(path);
    }
  };
  if (existsSync(root)) walk(root);
  return found;
}

/** Full source lines must be delivered, not merely mentioned or fetched by a script. */
export function completeBody(source: string, output: string): boolean {
  const expected = source.replace(/\r\n/g, "\n").replace(/\n$/, "").split("\n");
  const actual = output.replace(/\r\n/g, "\n").split("\n");
  for (let start = 0; start < actual.length; start++) {
    if (expected.every((line, index) => {
      const delivered = actual[start + index];
      const unnumbered = delivered?.replace(/^\s*\d+[:|\t→]/, "");
      return deliveredLine(line, delivered) || deliveredLine(line, unnumbered) || deliveredLine(line, unnumbered?.replace(/^ /, ""));
    })) return true;
  }
  return false;
}

export class ReadGate {
  private scopes = new Map<string, Snapshot>();
  constructor(readonly roots: string[], readonly stateDir: string) {}
  private state(scope: Scope): Snapshot {
    if (!scope.session || !scope.agent) throw new Error("read-gate needs trusted session and agent identity");
    const id = key(scope);
    if (!this.scopes.has(id)) this.scopes.set(id, { receipts: {}, active: [] });
    return this.scopes.get(id)!;
  }
  restore(scope: Scope, state: unknown) {
    if (!record(state) || !record(state.receipts) || Object.values(state.receipts).some(v => typeof v !== "string") || !Array.isArray(state.active) || state.active.some(v => typeof v !== "string")) throw new Error("invalid read-gate state");
    // Every field and collection element was validated above.
    this.scopes.set(key(scope), state as Snapshot);
  }
  snapshot(scope: Scope): Snapshot { return structuredClone(this.state(scope)); }
  compact(scope: Scope) { this.state(scope).receipts = {}; }
  private log(scope: Scope, action: Action, decision: Decision): void {
    mkdirSync(this.stateDir, { recursive: true, mode: 0o700 });
    appendFileSync(join(this.stateDir, "decisions.jsonl"), JSON.stringify({ time: new Date().toISOString(), session: scope.session, agent: scope.agent, scope: scope.coverage ?? "agent", proof: "body-match", action: action.tool, attempt: hash(JSON.stringify(action)), ...decision }) + "\n", { mode: 0o600 });
  }
  private rejectDelivery(scope: Scope, reason: string): false {
    // Rejected content grants no access; diagnostic-storage failures must not prevent another read.
    try { this.log(scope, { tool: "read", input: {}, cwd: "" }, { allowed: false, reason: `Read gate ignored delivery: ${reason}`, gates: [], requirements: [], missing: [] }); } catch {}
    return false;
  }
  observe(scope: Scope, delivery: { path: string; text: string; successful: boolean; complete: boolean; kind: "read" | "skill" | "search"; pluginRoot?: string }): boolean {
    if (!delivery.successful || !delivery.complete || delivery.kind === "search") return false;
    const state = this.state(scope);
    const redacted = ompPlaceholder.test(delivery.path);
    let path: string, source: string;
    try {
      if (redacted) {
        const prefix = delivery.path.slice(0, ompPlaceholder.exec(delivery.path)!.index);
        const directory = dirname(prefix + "_");
        const deliveredPath = directory === "." ? delivery.path : join(realpathSync(directory), delivery.path.slice(directory.length));
        const candidates = new Set(this.load().flatMap(gate => gate.requires));
        for (const skill of state.active) {
          const local = join(dirname(skill), "local/instructions.md");
          if (existsSync(local)) candidates.add(realpathSync(local));
        }
        const matches = [...candidates].filter(candidate => deliveredLine(candidate, deliveredPath));
        if (matches.length !== 1) return this.rejectDelivery(scope, matches.length ? "ambiguous redacted source path" : "no requirement matches redacted source path");
        path = matches[0]!;
      } else path = realpathSync(delivery.path);
      source = readFileSync(path, "utf8");
    } catch {
      return this.rejectDelivery(scope, "source file could not be resolved or read");
    }
    // A native skill loader strips frontmatter; ordinary reads do not.
    const rendered = delivery.pluginRoot === undefined ? source : source.replace(/\$\{(?:CLAUDE|OMP)_PLUGIN_ROOT\}/g, () => delivery.pluginRoot!);
    const body = delivery.kind === "skill" ? rendered.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, "").trim() : rendered;
    if (!completeBody(body, delivery.text)) return redacted ? this.rejectDelivery(scope, "redacted source body is incomplete or changed") : false;
    state.receipts[path] = hash(source);
    if (path.endsWith("/SKILL.md")) {
      const candidates = new Set([delivery.path]);
      for (const root of this.roots.filter(existsSync)) {
        candidates.add(join(root, "SKILL.md"));
        for (const entry of readdirSync(root)) candidates.add(join(root, entry, "SKILL.md"));
      }
      for (const candidate of candidates) {
        if (existsSync(candidate) && realpathSync(candidate) === path && !state.active.includes(candidate)) state.active.push(candidate);
      }
    }
    return true;
  }
  private load(): Gate[] {
    return [...new Set(this.roots.flatMap(declarations))].map(file => {
      let value: unknown;
      let before: Trigger[] = [];
      try {
        const text = readFileSync(file, "utf8");
        try { value = JSON.parse(text); } catch (error) {
          // Recover intact selectors when only another part of the JSON is damaged.
          const tail = text.match(/"before"\s*:\s*(\[[\s\S]*\])\s*[,}]?\s*$/)?.[1];
          if (tail) { try { const recovered = JSON.parse(tail); if (triggers(recovered)) before = recovered; } catch {} }
          throw error;
        }
        if (record(value) && triggers(value.before)) before = value.before;
        if (!record(value) || !before.length || Object.keys(value).some(k => !["requires", "before"].includes(k)) || !Array.isArray(value.requires) || !value.requires.length || value.requires.some(p => typeof p !== "string" || !p || isAbsolute(p))) throw new Error("requires must be a nonempty relative-path list and before must contain valid triggers");
        const root = this.roots.filter(existsSync).map(p => realpathSync(p)).find(root => inside(root, realpathSync(file)))!;
        const requires = value.requires.map(p => realpathSync(resolve(dirname(file), p)));
        if (!root || requires.some(path => !inside(root, path) || !statSync(path).isFile())) throw new Error("requirement escapes its trusted root or is not a file");
        return { id: realpathSync(file), requires, before };
      } catch (error) {
        return { id: file, requires: [], before, error: error instanceof SyntaxError ? "invalid JSON" : String(error) };
      }
    });
  }
  check(scope: Scope, action: Action): Decision {
    try {
      const state = this.state(scope);
      const gates = this.load().filter(g => g.before.length ? g.before.some(t => matches(t, action)) : sideEffect(action));
      if (sideEffect(action)) for (const skill of state.active) {
        const local = join(dirname(skill), "local/instructions.md");
        if (existsSync(local)) gates.push({ id: local, requires: [realpathSync(local)], before: [] });
      }
      const requirements = [...new Set(gates.flatMap(g => g.requires))];
      const missing = requirements.filter(path => {
        try { return state.receipts[path] !== hash(readFileSync(path, "utf8")); } catch { return true; }
      });
      const errors = gates.filter(g => g.error).map(g => `${g.id}: ${g.error}`);
      const allowed = missing.length === 0 && errors.length === 0;
      const reason = allowed ? undefined : `Read gate blocked ${action.tool}. Read completely before retrying:\n${missing.map(p => `- ${p}`).join("\n")}${errors.length ? `\nInvalid gate declaration:\n${errors.join("\n")}` : ""}\nReading does not grant approval.`;
      const decision = { allowed, reason, gates: gates.map(g => g.id), requirements, missing };
      if (gates.length) this.log(scope, action, decision);
      return decision;
    } catch (error) {
      return { allowed: false, reason: `Read gate failed closed: ${String(error)}`, gates: [], requirements: [], missing: [] };
    }
  }
}
