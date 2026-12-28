import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { ReadGate, version, type Action, type Scope } from "./engine";

/** Structural host types keep this engine usable without an SDK dependency. */
type Context = { cwd: string; agent: { id: string }; sessionManager: { getSessionId(): string }; skills?: Array<{ filePath: string; pluginRoot?: string }> };
type Part = { type: string; text?: string };
/** The host stamps both ids. `parentToolCallId` names the call this one was made from, such as a bash command or eval cell. */
type Event = { toolName: string; toolCallId?: string; parentToolCallId?: string; input: Record<string, unknown>; details?: { resolvedPath?: string; meta?: { source?: { type?: string; value?: string } }; truncation?: { truncated?: boolean }; truncated?: boolean; isDirectory?: boolean; kind?: string }; isError?: boolean; content?: Part[] };
type Message = { role: string; customType?: string; details?: { path?: string }; content: string | Part[] };
type API = {
  on(name: "tool_call" | "tool_result", handler: (event: Event, ctx: Context) => unknown): void;
  on(name: "message_end", handler: (event: { message: Message }, ctx: Context) => unknown): void;
  on(name: "session_compact" | "session_clear" | "session_branch" | "session_tree", handler: (event: unknown, ctx: Context) => unknown): void;
  sendMessage?(message: { customType: string; content: string; display: boolean }, options: { deliverAs: "aside" }): void;
};
export type Options = { roots?: string[]; stateDir?: string; home?: string; placeholderKeyPath?: string;
  /** Read-only database actions a running job may finish using complete reads from its owner, before or after launch. Unset: none. */
  runningReads?: (action: Action) => boolean };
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
  // Permitted calls that others may be nested in. One that has returned but still makes calls is a background job.
  // ponytail: bash and eval entries stay until restart because the host reports no job exit; evict on one if it ever does.
  const launches = new Map<string, { owner: string; parent?: string; label: string; returned: boolean; receipts: Record<string, string>; later: Record<string, string> }>();
  const announced = new Set<string>();
  /** The background job a call belongs to; undefined while every enclosing call is still waiting and will show the block itself. */
  function backgroundJob(event: Event) {
    // The host's own mark on a tool command whose shell call has already returned.
    if (event.toolCallId?.includes(":job:")) return event.parentToolCallId;
    for (let id = event.parentToolCallId; id !== undefined; id = launches.get(id)?.parent) if (launches.get(id)?.returned !== false) return id;
  }
  /** Blocks the call. A background job cannot read for the agent and nobody may be watching its output, so also wake the session, once per job and file version. */
  function refuse(event: Event, reason: string, missing: string[] = []) {
    const job = backgroundJob(event);
    if (job !== undefined && pi.sendMessage) {
      const keys = missing.length ? missing.map(path => JSON.stringify([job, path, version(path)])) : [JSON.stringify([job, reason])];
      if (keys.some(key => !announced.has(key))) {
        const content = `The read gate blocked a background job, which may have stopped.\nJob: ${launches.get(job)?.label ?? job}\nBlocked call: ${event.toolName}\nIts required reading changed since you read it, or is no longer in your context.\n\n${reason}\n\nRead it now, then check the job and relaunch it if it stopped and is still wanted.`;
        try {
          // "aside" starts a turn in an idle session and joins a busy one at its next step.
          pi.sendMessage({ customType: "read-gate", content, display: true }, { deliverAs: "aside" });
          for (const key of keys) announced.add(key);
        } catch { /* The block stands; the job's next blocked call retries the message. */ }
      }
    }
    return { block: true, reason };
  }
  /** The job goes on without a block to name the changed file, so tell the session, once per job and file version. */
  function announce(job: string, launched: Record<string, string>, carried: Record<string, string>): void {
    const changed = Object.entries(carried).filter(([path, digest]) => launched[path] !== digest && !announced.has(JSON.stringify([job, path, digest])));
    if (!changed.length || !pi.sendMessage) return;
    const content = `Required reading changed after a running job started.\nJob: ${launches.get(job)?.label ?? job}\n${changed.map(([path]) => `- ${path}\n`).join("")}\nThe job keeps making its read-only calls under the version its owner read. Read the current file now, and stop the job if the change rules out what it does. Everything else stays blocked until you have read it. Reading does not grant approval.`;
    try {
      pi.sendMessage({ customType: "read-gate", content, display: true }, { deliverAs: "aside" });
      for (const [path, digest] of changed) announced.add(JSON.stringify([job, path, digest]));
    } catch { /* The job's next call retries the message. */ }
  }
  function current(ctx: Context): { engine: ReadGate; scope: Scope; id: string } {
    const scope = { session: ctx.sessionManager.getSessionId(), agent: ctx.agent.id };
    const id = JSON.stringify(scope);
    const roots = [...new Set([...(options.roots ?? []), join(root, "skills"), join(root, "rules"), ...["skills", "rules"].flatMap(kind => [join(home, ".agents", kind), join(home, ".claude", kind), join(home, ".codex", kind), join(home, ".omp/agent", kind), join(ctx.cwd, ".agents", kind), join(ctx.cwd, ".claude", kind), join(ctx.cwd, ".codex", kind), join(ctx.cwd, ".omp", kind)]), ...(ctx.skills ?? []).map(s => dirname(s.filePath))])].filter(existsSync);
    if (!engines.has(id)) {
      const engine = new ReadGate(roots, stateDir, placeholderKeyPath);
      const file = join(stateDir, "receipts", encodeURIComponent(scope.session), encodeURIComponent(scope.agent) + ".json");
      if (existsSync(file)) {
        engine.restore(scope, JSON.parse(readFileSync(file, "utf8")));
        // A restored context must earn fresh receipts and reopen the skills it still uses.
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
  function remember(engine: ReadGate, scope: Scope, id: string): void {
    persist(engine, scope);
    if (!options.runningReads || !launches.size) return;
    const receipts = engine.current(scope);
    for (const launch of launches.values()) if (launch.owner === id) Object.assign(launch.later, receipts);
  }
  pi.on("tool_call", (event: Event, ctx) => {
    try {
      const { engine, scope, id } = current(ctx);
      const failure = poisoned.get(id);
      if (failure !== undefined) return refuse(event, failure);
      const action = { tool: event.toolName, input: event.input, cwd: ctx.cwd };
      const parent = event.parentToolCallId;
      const enclosing = parent === undefined ? undefined : launches.get(parent);
      const launch = enclosing?.owner === id ? enclosing : undefined;
      const launched = launch?.receipts;
      const running = launched && options.runningReads?.(action) ? backgroundJob(event) === undefined ? launched : { ...launched, ...launch.later } : undefined;
      const result = engine.check(scope, action, running);
      if (!result.allowed) {
        const cut = result.missing.filter(path => unread.get(id)?.has(path));
        return refuse(event, cut.length ? `${result.reason}\nYour last read of ${cut.join(", ")} did not match the whole file on disk: normal reads elide long lines, and rule:// can serve the copy loaded at session start. Read ${cut.map(path => `${path}:raw`).join(", ")} instead.` : result.reason!, result.missing);
      }
      if (event.toolCallId !== undefined) launches.set(event.toolCallId, { owner: id, parent: event.parentToolCallId, label: `${event.toolName} ${String(event.input.command ?? event.input.code ?? "").replace(/\s+/g, " ").slice(0, 160)}`.trim(), returned: false, receipts: ["bash", "eval"].includes(event.toolName) ? engine.current(scope, launched) : {}, later: ["bash", "eval"].includes(event.toolName) ? { ...launch?.later } : {} });
      if (result.carried) announce(parent!, running!, result.carried);
    } catch (error) { return refuse(event, `Read gate failed closed: ${String(error)}`); }
  });
  pi.on("tool_result", (event: Event, ctx) => {
    const launch = event.toolCallId === undefined ? undefined : launches.get(event.toolCallId);
    if (launch) {
      launch.returned = true;
      // Only shells and eval cells leave work running after they return.
      if (event.toolName !== "bash" && event.toolName !== "eval") launches.delete(event.toolCallId!);
    }
    if (event.toolName !== "read" || event.isError) return;
    try {
      const { engine, scope, id } = current(ctx);
      const details = event.details ?? {};
      const path = details.resolvedPath ?? (details.meta?.source?.type === "path" ? details.meta.source.value : undefined);
      if (typeof path !== "string") return;
      const partial = details.truncation?.truncated || details.truncated || details.isDirectory || details.kind === "url";
      const pluginRoot = typeof event.input.path === "string" && event.input.path.startsWith("skill://") ? ctx.skills?.find(s => s.filePath === path)?.pluginRoot : undefined;
      // rule:// serves the rule without its frontmatter, as a native skill load does; the whole body must still match.
      const kind = typeof event.input.path === "string" && event.input.path.startsWith("rule://") ? "skill" : "read";
      const recorded = engine.observe(scope, { path, text: (event.content ?? []).filter(p => p.type === "text").map(p => p.text ?? "").join("\n"), successful: true, complete: !partial, kind, pluginRoot });
      if (recorded) remember(engine, scope, id);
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
      const { engine, scope, id } = current(ctx);
      if (engine.observe(scope, { path, text, successful: true, complete: true, kind: "skill", pluginRoot: ctx.skills?.find(s => s.filePath === path)?.pluginRoot })) remember(engine, scope, id);
    } catch (error) { poisoned.set(current(ctx).id, `Read gate failed closed: ${String(error)}`); }
  });
  for (const name of ["session_compact", "session_clear", "session_branch", "session_tree"] as const) pi.on(name, (_event, ctx) => {
    const { engine, scope, id } = current(ctx);
    engine.compact(scope);
    persist(engine, scope);
    poisoned.delete(id);
    // The rebuilt context lost any earlier wake, so a job blocked again must be named again (oncall's watches, 2026-12-27).
    announced.clear();
  });
}
