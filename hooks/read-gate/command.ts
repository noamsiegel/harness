import { existsSync, mkdirSync, readFileSync, renameSync, rmdirSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { ReadGate, type Scope, type Snapshot } from "./engine";

const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
function text(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(text).join("\n");
  if (!object(value)) return "";
  // Known host output containers only. Never use tool input or opaque metadata as delivered content.
  return [value.text, value.content, value.stdout, value.output, value.file].map(text).filter(Boolean).join("\n");
}
function denial(reason: string) {
  return { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason } };
}

/** Claude and Codex use the same documented deny shape, never permissionDecision: allow. */
export function handleHook(payload: unknown, config: { roots: string[]; stateDir: string; harness: "claude" | "codex" }): Record<string, unknown> {
  let lock: string | undefined;
  try {
    if (!object(payload) || typeof payload.session_id !== "string" || !payload.session_id || typeof payload.hook_event_name !== "string") throw new Error("missing host session/event identity");
    const event = payload.hook_event_name;
    const scope: Scope = { session: payload.session_id, agent: config.harness === "codex" ? "shared-session" : typeof payload.agent_id === "string" ? payload.agent_id : "main", coverage: config.harness === "codex" ? "session" : "agent" };
    const id = createHash("sha256").update(scope.session).digest("hex");
    const directory = join(config.stateDir, "sessions", id);
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    lock = join(directory, "lock");
    try { mkdirSync(lock, { mode: 0o700 }); } catch (error) { lock = undefined; throw new Error(`read-gate session state busy or inaccessible: ${String(error)}`); }
    const path = join(directory, "state.json");
    let states: Record<string, Snapshot> = {};
    if (existsSync(path)) {
      const stored: unknown = JSON.parse(readFileSync(path, "utf8"));
      if (!object(stored)) throw new Error("invalid read-gate state map");
      states = stored as Record<string, Snapshot>;
    }
    const engine = new ReadGate(config.roots, config.stateDir);
    if (states[scope.agent]) engine.restore(scope, states[scope.agent]);
    let result: Record<string, unknown> = {};
    if (["PreCompact", "PostCompact", "SessionStart"].includes(event)) states = Object.fromEntries(Object.entries(states).map(([agent, state]) => [agent, { receipts: {}, active: state.active }]));
    else if (event === "PreToolUse") {
      if (typeof payload.tool_name !== "string" || !object(payload.tool_input) || typeof payload.cwd !== "string") throw new Error("invalid host action payload");
      const decision = engine.check(scope, { tool: payload.tool_name, input: payload.tool_input, cwd: payload.cwd });
      if (!decision.allowed) result = denial(decision.reason!);
    } else if (event === "PostToolUse") {
      const input = object(payload.tool_input) ? payload.tool_input : {};
      const output = payload.tool_response;
      const response = object(output) ? output : {};
      let file: string | undefined;
      if (payload.tool_name === "Read" && typeof input.file_path === "string") file = input.file_path;
      // Codex has no native Read tool. Only an exact cat command can earn a shell receipt.
      // Pipelines, redirections, substitutions, options and multi-command shells cannot qualify.
      if (payload.tool_name === "Bash" && typeof input.command === "string") {
        const match = /^cat (?:-- )?(?:'([^'\n]+)'|"([^"$`\\\n]+)"|([^\s;&|<>$`\\]+))\s*$/.exec(input.command);
        if (match) file = resolve(typeof payload.cwd === "string" ? payload.cwd : ".", match[1] ?? match[2] ?? match[3]);
      }
      if (file) engine.observe(scope, { path: file, text: text(output), kind: "read", successful: response.isError !== true && response.is_error !== true && (response.exit_code === undefined || response.exit_code === 0) && (response.exitCode === undefined || response.exitCode === 0), complete: response.truncated !== true && response.is_truncated !== true });
      states[scope.agent] = engine.snapshot(scope);
    }
    const temporary = path + `.${process.pid}.tmp`;
    writeFileSync(temporary, JSON.stringify(states), { mode: 0o600 });
    renameSync(temporary, path);
    return result;
  } catch (error) { return denial(`Read gate failed closed: ${String(error)}`); }
  finally { if (lock) rmdirSync(lock); }
}

if (import.meta.main) {
  try {
    const home = homedir();
    const root = resolve(import.meta.dir, "../..");
    const harness = process.env.PLUGIN_ROOT || process.argv.includes("--codex") ? "codex" : "claude";
    const configured = process.env.HARNESS_READ_GATE_ROOTS?.split(":").filter(Boolean);
    const roots = configured ?? [join(root, "skills"), join(root, "rules"), ...[".agents", ".claude", ".codex", ".omp/agent"].flatMap(name => [join(home, name, "skills"), join(process.cwd(), name, "skills")])];
    const stateDir = join(process.env.PLUGIN_DATA ?? process.env.CLAUDE_PLUGIN_DATA ?? join(process.env.XDG_STATE_HOME ?? join(home, ".local/state"), harness), "read-gate");
    const result = handleHook(JSON.parse(await Bun.stdin.text()), { roots: roots.filter(existsSync), stateDir, harness });
    process.stdout.write(JSON.stringify(result));
  } catch (error) {
    process.stdout.write(JSON.stringify(denial(`Read gate failed closed: ${String(error)}`)));
    process.exitCode = 2;
  }
}
