import { mkdir, readFile, rename, lstat, readdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve, relative } from "node:path";
import { homedir } from "node:os";
import { createTransport } from "./gws.ts";
import { pathToFileURL } from "node:url";
export class PublishError extends Error {
  constructor(public code: string, message: string, public exit = 2, public details: Record<string, unknown> = {}) { super(message); }
}
export class ApprovalPause extends PublishError {
  constructor(public requestId: string, public approvalRequired: boolean, public approvalUrl?: string) {
    super("APPROVAL_PENDING", approvalRequired ? "Resume the confirmed request through the transport without repeating the write. For upload.start, rerun with --continue UPLOAD_ID; for metadata or revisions, rerun normally." : "Complete the saved input form through its transport; never auto-accept it or repeat its pending write.", 3, { request_id: requestId, approval_url: approvalUrl ?? "", approval_required: approvalRequired });
  }
}
export function object(v: unknown): Record<string, unknown> { if (!v || typeof v !== "object" || Array.isArray(v)) throw new PublishError("INVALID_RECORD", "expected an object"); return v as Record<string, unknown>; }
export async function json(path: string) { return JSON.parse(await readFile(path, "utf8")); }
export async function optionalJson(path: string) { try { return await json(path); } catch (e) { if (e && typeof e === "object" && "code" in e && e.code === "ENOENT") return undefined; throw e; } }
export async function save(path: string, value: unknown) {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const temp = `${path}.${process.pid}.tmp`;
  await writeFile(temp, JSON.stringify(value, null, 2) + "\n", { mode: 0o600 }); await rename(temp, path);
}
export const hash = (value: string | Uint8Array, algorithm: "sha256" | "md5" = "sha256") => new Bun.CryptoHasher(algorithm).update(value).digest("hex");
export async function fileHash(path: string, algorithm: "sha256" | "md5" = "md5") { const h = new Bun.CryptoHasher(algorithm); for await (const part of Bun.file(path).stream()) h.update(part); return h.digest("hex"); }
export function canonical(v: unknown): string { return JSON.stringify(v && typeof v === "object" ? Array.isArray(v) ? v.map(x => JSON.parse(canonical(x))) : Object.fromEntries(Object.keys(v).sort().map(k => [k, JSON.parse(canonical(object(v)[k]))])) : v); }
export const digest = (plan: unknown) => hash(canonical(plan)).slice(0, 20);
export function authorize(kind: string, isPrivate: boolean, standing: boolean, approval: string | undefined, plan: unknown) {
  if ((kind === "drive" || kind === "pages") && isPrivate || kind === "drive" && standing) return;
  if (approval !== digest(plan)) throw new PublishError("APPROVAL_REQUIRED", "Run --dry-run, obtain approval of the exact target and complete plan through the host's approval prompt or an explicit chat reply, then pass --approve DIGEST.");
}
export function scalar(label: string, value: unknown, details: Record<string, unknown> = {}) { console.log([`${label}: ${typeof value === "object" ? JSON.stringify(value) : value}`, ...Object.entries(details).map(([k,v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v) : v}`)].join("\n")); }
export async function run(argv: string[], options: { cwd?: string; input?: unknown; env?: Record<string, string | undefined> } = {}) {
  const p = Bun.spawn(argv, { cwd: options.cwd, env: options.env ?? process.env, stdin: "pipe", stdout: "pipe", stderr: "pipe" });
  if (options.input !== undefined) p.stdin.write(JSON.stringify(options.input)); p.stdin.end();
  const [out, , code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  // Child diagnostics may contain credentials or source bytes. Do not relay them.
  if (code !== 0) throw new PublishError("CHILD_FAILED", `${argv[0]} ${argv[1] ?? ""} failed (exit ${code}); inspect the command privately`, 1);
  return out;
}
export async function filesAt(input: string): Promise<{ path: string; name: string; bytes: number; sha256: string }[]> {
  const root = resolve(input), rows: { path: string; name: string; bytes: number; sha256: string }[] = [];
  async function visit(path: string) { const s = await lstat(path); if (s.isSymbolicLink()) throw new PublishError("SYMLINK_REFUSED", "publish inputs cannot contain symlinks");
    if (s.isDirectory()) { for (const n of (await readdir(path)).sort()) await visit(join(path,n)); }
    else if (s.isFile()) rows.push({ path, name: relative(root,path) || path.split("/").pop()!, bytes: s.size, sha256: await fileHash(path,"sha256") });
    else throw new PublishError("INVALID_FILE", "publish requires regular files"); }
  await visit(root); if (!rows.length) throw new PublishError("EMPTY_INPUT", "no files to publish"); return rows;
}
export const configRoot = () => join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"));
export async function config() {
  const old = object(await optionalJson(join(configRoot(),"create-video/config.json")) ?? {});
  const c = object(await optionalJson(join(configRoot(),"publish/config.json")) ?? {});
  if (c.destinations !== undefined) for (const value of Object.values(object(c.destinations))) {
    const record = object(value), domain = record.allowed_domain;
    if (domain !== undefined && (record.target !== "drive" || typeof domain !== "string" || !/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(domain))) throw new PublishError("INVALID_CONFIG", "allowed_domain requires a Drive destination and one exact lowercase domain");
  }
  const restricted = c.restrictedFolders ?? old.restrictedDrive ?? [];
  if (!Array.isArray(restricted) || restricted.some((x: unknown) => typeof x !== "string" || !x)) throw new PublishError("INVALID_CONFIG", "restrictedFolders must be nonempty strings");
  return { ...c, drive: c.drive ?? old.drive, legacyDrive: c.drive == null && old.drive !== undefined, restrictedFolders: restricted as string[] };
}
export function destination(c: Record<string, unknown>, target: string, name?: string) {
  const key = name ?? c[target]; if (typeof key !== "string" || !key) throw new PublishError("DESTINATION_REQUIRED", "select a configured destination or pass --destination");
  const raw = c.destinations ? object(c.destinations)[key] : undefined;
  if (raw) { const record = object(raw); if (record.target !== target || typeof record.destination !== "string" || typeof record.private !== "boolean") throw new PublishError("INVALID_CONFIG", "destination requires matching target, destination and private boolean"); return { ...record, key, destination: record.destination, private: record.private, target }; }
  return { key, destination: key, private: false, target };
}
export type DriveTransport = { call(operation: string, input: Record<string, unknown>): Promise<Record<string, unknown>>; resume?(requestId: string): Promise<Record<string, unknown>> };
export async function transport(path?: string): Promise<DriveTransport> {
  if (!path) return createTransport();
  // Private transports are explicitly selected executable plugins.
  const m = await import(pathToFileURL(resolve(path)).href);
  if (typeof m.createTransport !== "function") throw new PublishError("INVALID_TRANSPORT", "transport must export createTransport");
  return await m.createTransport();
}
