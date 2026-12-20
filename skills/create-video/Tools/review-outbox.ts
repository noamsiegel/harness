import { mkdir, readFile, readdir, rename, rmdir, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";

export type ReviewItem = { id: string; target: Record<string, unknown>; text: string };
export type ReviewBatch = { schema: "review-batch/1"; id: string; source: { skill: "create-artifact" | "create-video" | "create-presentation"; ref: string }; createdAt: string; final: boolean; items: ReviewItem[] };
export type Disposition = { status: "applied" | "declined" | "needs-evidence"; reason?: string };
type Receipt = ReviewBatch & { dispositions: Record<string, Disposition> };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const itemId = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === "ENOENT";
export function validReviewBatch(value: unknown): value is ReviewBatch {
  if (!value || typeof value !== "object") return false;
  const b = value as ReviewBatch;
  return Object.keys(b).every(k => ["schema", "id", "source", "createdAt", "final", "items"].includes(k)) &&
    b.schema === "review-batch/1" && uuid.test(b.id) && !!b.source &&
    Object.keys(b.source).every(k => ["skill", "ref"].includes(k)) && ["create-artifact", "create-video", "create-presentation"].includes(b.source.skill) && typeof b.source.ref === "string" && b.source.ref.length > 0 && b.source.ref.length <= 500 &&
    typeof b.createdAt === "string" && Number.isFinite(Date.parse(b.createdAt)) && typeof b.final === "boolean" &&
    Array.isArray(b.items) && b.items.length > 0 && b.items.length <= 100 && new Set(b.items.map(i => i?.id)).size === b.items.length &&
    b.items.every(i => i && Object.keys(i).every(k => ["id", "target", "text"].includes(k)) && itemId.test(i.id) && typeof i.text === "string" && !!i.text.trim() && i.text.length <= 20000 && i.target && typeof i.target === "object" && !Array.isArray(i.target)) &&
    Buffer.byteLength(JSON.stringify(b)) <= 262144;
}
async function locked<T>(project: string, action: (root: string) => Promise<T>): Promise<T> {
  const root = join(project, ".review");
  await mkdir(root, { recursive: true, mode: 0o700 });
  for (const dir of ["outbox", "taken", "done"]) await mkdir(join(root, dir), { recursive: true, mode: 0o700 });
  const lock = join(root, ".lock");
  let acquired = false;
  for (let n = 0; n < 100; n++) {
    try { await mkdir(lock, { mode: 0o700 }); acquired = true; break; }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; await delay(10); }
  }
  if (!acquired) throw new Error("Review store locked. If its process crashed, remove .review/.lock before retrying.");
  try { return await action(root); }
  finally { await rmdir(lock); }
}
async function read(root: string, state: string, id: string): Promise<Receipt | null> {
  try {
    const receipt = JSON.parse(await readFile(join(root, state, `${id}.json`), "utf8")) as Receipt;
    const { dispositions, ...batch } = receipt;
    if (!validReviewBatch(batch) || batch.id !== id) throw new Error("Invalid stored review batch");
    if (dispositions !== undefined && (!dispositions || typeof dispositions !== "object" || Array.isArray(dispositions) ||
      Object.entries(dispositions).some(([key, value]) => !batch.items.some(i => i.id === key) || !value ||
        !["applied", "declined", "needs-evidence"].includes(value.status) || value.reason !== undefined && (typeof value.reason !== "string" || value.reason.length > 2000)))) throw new Error("Invalid stored review dispositions");
    return receipt;
  }
  catch (error) { if (missing(error)) return null; throw error; }
}
async function atomic(path: string, value: unknown) {
  const temp = `${path}.${randomUUID()}.tmp`;
  try { await writeFile(temp, JSON.stringify(value, null, 2) + "\n", { mode: 0o600, flag: "wx" }); await rename(temp, path); }
  finally { await unlink(temp).catch(error => { if (!missing(error)) throw error; }); }
}
export async function enqueueReview(project: string, batch: ReviewBatch): Promise<{ id: string; deduplicated: boolean }> {
  if (!validReviewBatch(batch)) throw new Error("Invalid review batch (100 items, 256 KiB maximum)");
  return locked(project, async root => {
    for (const state of ["outbox", "taken", "done"]) if (await read(root, state, batch.id)) return { id: batch.id, deduplicated: true };
    await atomic(join(root, "outbox", `${batch.id}.json`), batch);
    return { id: batch.id, deduplicated: false };
  });
}
export async function runReviewCli(project: string, args: string[]): Promise<{ output: string; exitCode: number }> {
  try { return await locked(project, async root => {
    const [command, id, ...rest] = args;
    if (command === "take" && args.length === 1) {
      const names = (await readdir(join(root, "outbox"))).filter(n => n.endsWith(".json"));
      const batches = await Promise.all(names.map(async name => JSON.parse(await readFile(join(root, "outbox", name), "utf8")) as ReviewBatch));
      batches.sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt) || a.id.localeCompare(b.id));
      const batch = batches[0];
      if (!batch) return { output: "No pending review batches.\n", exitCode: 0 };
      if (!validReviewBatch(batch)) throw new Error("Invalid stored review batch");
      await rename(join(root, "outbox", `${batch.id}.json`), join(root, "taken", `${batch.id}.json`));
      return { output: JSON.stringify(batch, null, 2) + "\n", exitCode: 0 };
    }
    if (command === "status" && args.length === 1) {
      const states: Record<string, { id: string; missing: string[] }[]> = {};
      let incomplete = false;
      for (const state of ["outbox", "taken", "done"]) {
        states[state] = [];
        for (const name of (await readdir(join(root, state))).filter(n => n.endsWith(".json")).sort()) {
          const b = await read(root, state, name.slice(0, -5));
          if (!b) throw new Error("Review batch disappeared");
          const absent = b.items.filter(i => !["applied", "declined", "needs-evidence"].includes(b.dispositions?.[i.id]?.status)).map(i => i.id);
          if (state !== "done" || absent.length) incomplete = true;
          states[state].push({ id: b.id, missing: absent });
        }
      }
      return { output: JSON.stringify(states, null, 2) + "\n", exitCode: incomplete ? 1 : 0 };
    }
    if (!id || !uuid.test(id)) throw new Error("Expected review take|status|restore <uuid>|done <uuid> --item N1=applied|declined|needs-evidence[:reason]");
    if (command === "restore" && args.length === 2) {
      if (!await read(root, "taken", id)) throw new Error("Batch is not taken");
      await rename(join(root, "taken", `${id}.json`), join(root, "outbox", `${id}.json`));
      return { output: `Restored ${id}\n`, exitCode: 0 };
    }
    if (command === "done") {
      const taken = await read(root, "taken", id);
      const batch = taken ?? await read(root, "done", id);
      if (!batch) throw new Error("Take the batch before recording dispositions");
      const dispositions = { ...batch.dispositions };
      if (!rest.length || rest.length % 2) throw new Error("Provide --item ID=status[:reason] for each disposition");
      for (let n = 0; n < rest.length; n += 2) {
        const match = /^([A-Za-z][A-Za-z0-9_-]{0,63})=(applied|declined|needs-evidence)(?::([\s\S]+))?$/.exec(rest[n + 1]);
        if (rest[n] !== "--item" || !match || !batch.items.some(i => i.id === match[1]) || (match[3]?.length ?? 0) > 2000) throw new Error("Invalid or unknown item disposition (reason maximum: 2000 characters)");
        dispositions[match[1]] = { status: match[2] as Disposition["status"], ...(match[3] ? { reason: match[3] } : {}) };
      }
      if (taken) await rename(join(root, "taken", `${id}.json`), join(root, "done", `${id}.json`));
      await atomic(join(root, "done", `${id}.json`), { ...batch, dispositions });
      const absent = batch.items.filter(i => !dispositions[i.id]).map(i => i.id);
      return { output: absent.length ? `Missing dispositions: ${absent.join(", ")}\n` : `Complete ${id}\n`, exitCode: absent.length ? 1 : 0 };
    }
    throw new Error("Unknown review command");
  }); } catch (error) { return { output: `${error instanceof Error ? error.message : error}\n`, exitCode: 2 }; }
}
