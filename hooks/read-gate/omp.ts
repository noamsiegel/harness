import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { ReadGate, type Scope, type Snapshot } from "./engine";

/** Structural host types keep this engine usable without an SDK dependency. */
type Context = { cwd: string; agent: { id: string }; sessionManager: { getSessionId(): string }; skills?: Array<{ filePath: string; pluginRoot?: string }>; isIdle?(): boolean };
type Part = { type: string; text?: string };
/** The host stamps both ids; `parentToolCallId` names the bash or eval call whose running command made this one. */
type Event = { toolName: string; toolCallId?: string; parentToolCallId?: string; input: Record<string, unknown>; details?: { resolvedPath?: string; meta?: { source?: { type?: string; value?: string } }; truncation?: { truncated?: boolean }; truncated?: boolean; isDirectory?: boolean; kind?: string }; isError?: boolean; content?: Part[] };
type Message = { role: string; customType?: string; details?: { path?: string }; content: string | Part[] };
type API = {
  on(name: "tool_call" | "tool_result", handler: (event: Event, ctx: Context) => unknown): void;
  on(name: "message_end", handler: (event: { message: Message }, ctx: Context) => unknown): void;
  on(name: "session_compact" | "session_clear" | "session_branch" | "session_tree", handler: (event: unknown, ctx: Context) => unknown): void;
  sendMessage?(message: { customType: string; content: string; display: boolean }, options: { triggerTurn: false; deliverAs?: "aside" }): void;
};
export type Options = { roots?: string[]; stateDir?: string; home?: string; placeholderKeyPath?: string };
export default async function readGate(pi: API, options: Options = {}): Promise<void> {
  let placeholderKeyPath: string | (() => string) | undefined = options.placeholderKeyPath;
  if (placeholderKeyPath === undefined) {
    try {
      // Host-only module: absent in standalone Bun/offline adapters, so a static import cannot work.
      const host = await import("@oh-my-pi/pi-utils");
      placeholderKeyPath = () => host.getSecretPlaceholderKeyPath();
    } catch {
      // Exact reads still work; substitutions fail closed without the host's key-location contract.
    }
  }
  const home = options.home ?? homedir();
  const root = resolve(import.meta.dir, "../..");
  const stateDir = options.stateDir ?? join(process.env.XDG_STATE_HOME ?? join(home, ".local/state"), "omp/read-gate");
  const engines = new Map<string, ReadGate>();
  const poisoned = new Map<string, string>();
  // Paths whose last read arrived cut, ranged or changed. OMP elides long lines unless the read uses `:raw`.
  const unread = new Map<string, Set<string>>();
  // Launch state of every permitted bash and eval call. Its commands can outlive the call as background jobs,
  // which cannot read a changed rule themselves. The host kills them on restart, so memory is the right lifetime.
  // ponytail: entries stay until restart because the host reports no job exit; evict on one if it ever does.
  const launches = new Map<string, Snapshot>();
  const announced = new Set<string>();
  function current(ctx: Context): { engine: ReadGate; scope: Scope; id: string } {
    const scope = { session: ctx.sessionManager.getSessionId(), agent: ctx.agent.id };
    const id = JSON.stringify(scope);
    const roots = [...new Set([...(options.roots ?? []), join(root, "skills"), join(root, "rules"), ...["skills", "rules"].flatMap(kind => [join(home, ".agents", kind), join(home, ".claude", kind), join(home, ".codex", kind), join(home, ".omp/agent", kind), join(ctx.cwd, ".agents", kind), join(ctx.cwd, ".claude", kind), join(ctx.cwd, ".codex", kind), join(ctx.cwd, ".omp", kind)]), ...(ctx.skills ?? []).map(s => dirname(s.filePath))])].filter(existsSync);
    if (!engines.has(id)) {
      const engine = new ReadGate(roots, stateDir, placeholderKeyPath);
      const file = join(stateDir, "receipts", encodeURIComponent(scope.session), encodeURIComponent(scope.agent) + ".json");
      if (existsSync(file)) {
        engine.restore(scope, JSON.parse(readFileSync(file, "utf8")));
        // A restored context must earn fresh receipts; keep its active private requirements.
        engine.compact(scope);
      }
      engines.set(id, engine);
    }
    return { engine: engines.get(id)!, scope, id };
  }
  function persist(engine: ReadGate, scope: Scope): void {
    const file = join(stateDir, "receipts", encodeURIComponent(scope.session), encodeURIComponent(scope.agent) + ".json");
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    writeFileSync(file + ".tmp", JSON.stringify(engine.snapshot(scope)), { mode: 0o600 });
    renameSync(file + ".tmp", file);
  }
  /** A carried job hides the block that would name the changed file, so tell the session once per version. */
  function announce(ctx: Context, id: string, launch: Snapshot, carried: Record<string, string>): void {
    const changed = Object.entries(carried).filter(([path, digest]) => launch.receipts[path] !== digest && !announced.has(JSON.stringify([id, path, digest])));
    if (!changed.length || !pi.sendMessage) return;
    const content = `Required reading changed after a running background command started:\n${changed.map(([path]) => `- ${path}\n`).join("")}That command keeps running under the version it started with. Read the current file completely, and stop the command if the change forbids what it does. New gated actions stay blocked until then. Reading does not grant approval.`;
    // "aside" wakes an idle session; the default delivery only shows the notice there, but would steer a busy one.
    try { pi.sendMessage({ customType: "read-gate", content, display: true }, { triggerTurn: false, ...(ctx.isIdle?.() === false ? { deliverAs: "aside" as const } : {}) }); }
    catch { return; } // Undelivered: the next call from the command retries.
    for (const [path, digest] of changed) announced.add(JSON.stringify([id, path, digest]));
  }
  pi.on("tool_call", (event: Event, ctx) => {
    try {
      const { engine, scope, id } = current(ctx);
      if (poisoned.has(id)) return { block: true, reason: poisoned.get(id) };
      const launch = event.parentToolCallId === undefined ? undefined : launches.get(event.parentToolCallId);
      const result = engine.check(scope, { tool: event.toolName, input: event.input, cwd: ctx.cwd }, launch);
      if (!result.allowed) {
        const cut = result.missing.filter(path => unread.get(id)?.has(path));
        return { block: true, reason: cut.length ? `${result.reason}\nYour last read of ${cut.join(", ")} did not arrive whole; normal reads elide long lines. Read ${cut.map(path => `${path}:raw`).join(", ")} instead.` : result.reason };
      }
      if (event.toolCallId !== undefined && (event.toolName === "bash" || event.toolName === "eval")) launches.set(event.toolCallId, engine.launch(scope, launch));
      if (launch && result.carried) announce(ctx, id, launch, result.carried);
    } catch (error) { return { block: true, reason: `Read gate failed closed: ${String(error)}` }; }
  });
  pi.on("tool_result", (event: Event, ctx) => {
    if (event.toolName !== "read" || event.isError) return;
    try {
      const { engine, scope, id } = current(ctx);
      const details = event.details ?? {};
      const path = details.resolvedPath ?? (details.meta?.source?.type === "path" ? details.meta.source.value : undefined);
      if (typeof path !== "string") return;
      const partial = details.truncation?.truncated || details.truncated || details.isDirectory || details.kind === "url";
      const pluginRoot = typeof event.input.path === "string" && event.input.path.startsWith("skill://") ? ctx.skills?.find(s => s.filePath === path)?.pluginRoot : undefined;
      const recorded = engine.observe(scope, { path, text: (event.content ?? []).filter(p => p.type === "text").map(p => p.text ?? "").join("\n"), successful: true, complete: !partial, kind: "read", pluginRoot });
      if (recorded) persist(engine, scope);
      let real = path;
      try { real = realpathSync(path); } catch {}
      const paths = unread.get(id) ?? new Set<string>();
      if (recorded) paths.delete(real); else paths.add(real);
      unread.set(id, paths);
    } catch (error) {
      const { id } = current(ctx);
      poisoned.set(id, `Read gate failed closed while recording delivery: ${String(error)}`);
    }
  });
  pi.on("message_end", (event, ctx) => {
    const message = event.message;
    // Only the host's custom skill message is eligible, never user text or a marker in a tool result.
    if (message?.role !== "custom" || message.customType !== "skill-prompt") return;
    try {
      const path = message.details?.path;
      if (typeof path !== "string" || !(ctx.skills ?? []).some(s => s.filePath === path)) return;
      const text = typeof message.content === "string" ? message.content : message.content.filter(p => p.type === "text").map(p => p.text ?? "").join("\n");
      const { engine, scope } = current(ctx);
      if (engine.observe(scope, { path, text, successful: true, complete: true, kind: "skill", pluginRoot: ctx.skills?.find(s => s.filePath === path)?.pluginRoot })) persist(engine, scope);
    } catch (error) { poisoned.set(current(ctx).id, `Read gate failed closed: ${String(error)}`); }
  });
  for (const name of ["session_compact", "session_clear", "session_branch", "session_tree"] as const) pi.on(name, (_event, ctx) => {
    const { engine, scope, id } = current(ctx);
    engine.compact(scope);
    persist(engine, scope);
    poisoned.delete(id);
  });
}
