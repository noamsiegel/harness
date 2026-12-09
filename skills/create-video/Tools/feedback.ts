import { randomBytes } from "node:crypto";
import { constants } from "node:fs";
import { mkdir, open, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { renderAxiScalar, renderAxiTable, truncateAxiText } from "./axi-output.ts";
import { VideoError } from "./video-logic.ts";

type Environment = Record<string, string | undefined>;
type Kind = "friction" | "missing" | "bug" | "none" | "error" | "usage";
type RecordEntry = { id: string; ts: string; kind: Kind; text: string; harness: string; cwd: string; project?: string; skill_rev: string; command?: string; exit_code?: number; error_code?: string; message?: string };
type Resolution = { resolves: string; note: string; ts: string };
type Delivery = { delivery_for: string; ts: string; delivered: "queued" | "group-log" | "owner-self" | "logged-only"; message_id?: string; reason?: string; presence?: string; warning?: string };
const kinds = ["friction", "missing", "bug", "none", "error", "usage"] as const;
const secretPattern = /\bsk-|ghp_|github_pat_|AKIA|-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----/;
const skillDirectory = dirname(import.meta.dir);

export function detectHarness(env: Environment): string {
  // OMP shells can inherit CLAUDECODE=1; Codex's installed launcher stamps its package root.
  if (env.OMPCODE && env.OMPCODE !== "0") return "omp";
  if (env.CODEX_THREAD_ID || env.CODEX_CI === "1" || env.CODEX_SANDBOX || env.CODEX_MANAGED_PACKAGE_ROOT) return "codex";
  if (env.CLAUDECODE && env.CLAUDECODE !== "0") return "claude-code";
  return "unknown";
}

function validateText(text: string, label = "feedback", max = 1000) {
  if (!text.trim() || text.length > max || /[\r\n\u2028\u2029\0]/.test(text)) throw new VideoError("INVALID_FEEDBACK", `${label} must be nonempty, single-line and at most ${max} characters`);
  if (secretPattern.test(text)) throw new VideoError("FEEDBACK_SECRET", `${label} contains an obvious secret pattern; remove credentials before recording`);
}

function logPath(env: Environment) {
  return join(env.XDG_STATE_HOME || join(homedir(), ".local/state"), "create-video/feedback.jsonl");
}

async function append(entry: RecordEntry | Resolution | Delivery, env: Environment) {
  const path = logPath(env);
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const file = await open(path, constants.O_WRONLY | constants.O_CREAT | constants.O_APPEND, 0o600);
  try {
    const bytes = Buffer.from(JSON.stringify(entry) + "\n");
    const { bytesWritten } = await file.write(bytes);
    if (bytesWritten !== bytes.length) throw new Error("feedback append was incomplete; inspect feedback.jsonl before retrying");
  } finally { await file.close(); }
}

async function entries(env: Environment): Promise<(RecordEntry | Resolution | Delivery)[]> {
  let source: string;
  try { source = await readFile(logPath(env), "utf8"); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return []; throw error; }
  return source.split("\n").filter(Boolean).map((line, index) => {
    try {
      const value = JSON.parse(line);
      if (!value || typeof value !== "object" || typeof value.ts !== "string" || !Number.isFinite(Date.parse(value.ts))) throw new Error("invalid record");
      if (typeof value.delivery_for === "string") {
        if (!["owner", "queued", "group-log", "owner-self", "logged-only"].includes(value.delivered) || ["message_id", "reason", "presence", "warning"].some(key => value[key] !== undefined && typeof value[key] !== "string")) throw new Error("invalid delivery");
        // Historical "owner" receipts proved enqueueing, never acknowledgment.
        if (value.delivered === "owner") value.delivered = "queued";
      } else if (typeof value.resolves !== "string" && (typeof value.id !== "string" || !kinds.includes(value.kind) || typeof value.text !== "string")) throw new Error("invalid record");
      return value;
    } catch { throw new VideoError("FEEDBACK_LOG_INVALID", `invalid feedback record at line ${index + 1}; preserve the log for inspection`, 1); }
  });
}

async function record(kind: Kind, text: string, root: string, env: Environment): Promise<RecordEntry> {
  let project = basename(process.cwd()) || process.cwd();
  try {
    const value = JSON.parse(await readFile(join(root, "video.json"), "utf8"));
    if (value && typeof value.id === "string" && value.id.trim()) project = value.id;
  } catch { /* Missing, invalid or unreadable project metadata must not prevent error capture. */ }
  let skill_rev = "unknown";
  try {
    const git = Bun.spawn(["git", "-C", skillDirectory, "rev-parse", "--short", "HEAD"], { stdout: "pipe", stderr: "ignore", timeout: 3000 });
    const [output, exit] = await Promise.all([new Response(git.stdout).text(), git.exited]);
    if (exit === 0 && output.trim()) skill_rev = output.trim();
  } catch { /* A distributed skill need not have Git available. */ }
  return { id: randomBytes(6).toString("hex"), ts: new Date().toISOString(), kind, text, harness: detectHarness(env), cwd: process.cwd(), project, skill_rev };
}

export async function feedback(args: string[], flags: Record<string, string>, root: string, env: Environment = process.env) {
  if (flags.list) {
    if (args.length || flags.resolve || flags.note || flags.kind) throw new VideoError("INVALID_FEEDBACK", "--list accepts only --all and --since");
    let since = 0;
    if (flags.since) {
      const match = /^(\d+)([dhm])$/.exec(flags.since);
      if (!match || !Number.isSafeInteger(Number(match[1]))) throw new VideoError("INVALID_FEEDBACK", "--since must be a duration such as 7d, 24h or 30m");
      since = Date.now() - Number(match[1]) * ({ d: 86_400_000, h: 3_600_000, m: 60_000 }[match[2]!]!);
    }
    const log = await entries(env), resolved = new Set(log.filter((entry): entry is Resolution => "resolves" in entry).map(entry => entry.resolves));
    const deliveries = new Map(log.filter((entry): entry is Delivery => "delivery_for" in entry).map(entry => [entry.delivery_for, entry]));
    const rows = log.filter((entry): entry is RecordEntry => "id" in entry && (Boolean(flags.all) || !resolved.has(entry.id)) && Date.parse(entry.ts) >= since).reverse().sort((a, b) => b.ts.localeCompare(a.ts)).map(entry => ({ ...entry, delivered: deliveries.get(entry.id)?.delivered ?? "not-recorded", message_id: deliveries.get(entry.id)?.message_id, presence: deliveries.get(entry.id)?.presence, warning: deliveries.get(entry.id)?.warning }));
    console.log(renderAxiScalar({ label: "feedback", value: flags.all ? "all" : "open", details: Object.fromEntries(kinds.map(kind => [kind, rows.filter(row => row.kind === kind).length])) }));
    const visible = flags.all ? rows : rows.slice(0, 20).map(row => ({ ...row, text: truncateAxiText(row.text, { maxChars: 120 }) }));
    console.log(renderAxiTable({ label: "feedback", fields: ["id", ...(flags.all ? ["ts", "kind", "harness"] : ["kind"]), "project", "delivered", ...(flags.all ? ["message_id"] : []), ...(["presence", "warning"] as const).filter(field => rows.some(row => row[field])), "text"], rows: visible, total: rows.length, empty: "no matching feedback" }));
    return;
  }
  if (flags.resolve) {
    if (args.length || flags.all || flags.since || flags.kind || !flags.note) throw new VideoError("INVALID_FEEDBACK", "--resolve ID requires --note TEXT and no other options");
    validateText(flags.note, "resolution note");
    const log = await entries(env);
    if (!log.some(entry => "id" in entry && entry.id === flags.resolve)) throw new VideoError("FEEDBACK_NOT_FOUND", `no feedback with id ${flags.resolve}`);
    if (log.some(entry => "resolves" in entry && entry.resolves === flags.resolve)) throw new VideoError("FEEDBACK_RESOLVED", `feedback ${flags.resolve} is already resolved`);
    await append({ resolves: flags.resolve, note: flags.note, ts: new Date().toISOString() }, env);
    console.log(renderAxiScalar({ label: "resolved", value: flags.resolve }));
    return;
  }
  if (flags.all || flags.since || flags.note || args.length !== 1 || !["friction", "missing", "bug", "none"].includes(flags.kind ?? "friction")) throw new VideoError("INVALID_FEEDBACK", 'feedback expects TEXT [--kind friction|missing|bug|none], --list [--all] [--since 7d], or --resolve ID --note TEXT');
  const text = args[0]!, kind = (flags.kind ?? "friction") as Kind;
  validateText(text);
  if (kind === "none" && text !== "none") throw new VideoError("INVALID_FEEDBACK", '--kind none requires text "none"');
  const entry = await record(kind, text, root, env);
  await append(entry, env);
  console.log(renderAxiScalar({ label: "feedback", value: entry.id, details: { path: logPath(env) } }));
}

export async function captureFailure(command: string, root: string, exit: number, code: string, message: string, env: Environment = process.env) {
  if (command === "feedback" || code === "PRONUNCIATION_APPROVAL_REQUIRED") return;
  // Never persist credentials from an echoed argument or subprocess message.
  if (secretPattern.test(command) || secretPattern.test(message)) throw new VideoError("FEEDBACK_SECRET", "automatic feedback contains an obvious secret pattern; capture refused", 1);
  const shortened = message.replace(/[\r\n\u2028\u2029\0]+/g, " ").slice(0, 300);
  const entry = await record(exit === 2 ? "usage" : "error", shortened || code, root, env);
  await append({ ...entry, command, exit_code: exit, error_code: code, message: shortened }, env);
}
