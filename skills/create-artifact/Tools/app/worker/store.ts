// D1 + R2 data layer. Answers are append-only; teardown needs an export covering the last answer.
import { answerFlags, itemFlags, type AnswerBody, type Definition, type Item, pathGet, validateItem } from "./definition";
import type { Anchor, DocumentComment } from "../sdk/protocol";

export type D1Result<T> = { results: T[]; meta: { changes: number; last_row_id: number } };
export interface D1Statement {
  bind(...values: unknown[]): D1Statement;
  all<T = Record<string, unknown>>(): Promise<D1Result<T>>;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  run(): Promise<D1Result<unknown>>;
}
export interface D1 {
  prepare(sql: string): D1Statement;
  batch(statements: D1Statement[]): Promise<D1Result<unknown>[]>;
}
export interface R2Object {
  body: ReadableStream;
  httpMetadata?: { contentType?: string };
  size: number;
}
export interface R2 {
  put(key: string, value: ReadableStream | ArrayBuffer | string, opts?: { httpMetadata?: { contentType?: string } }): Promise<unknown>;
  get(key: string): Promise<R2Object | null>;
  list(opts: { prefix: string; cursor?: string; limit?: number }): Promise<{ objects: { key: string }[]; truncated: boolean; cursor?: string }>;
  delete(keys: string | string[]): Promise<void>;
}

export class Conflict extends Error {}

export type AnswerRow = { id: number; item_key: string; email: string; created_at: string; body: AnswerBody };
type RawAnswer = Omit<AnswerRow, "body"> & { body: string };

export const filesPrefix = (artifactId: string, incarnation = 0, load = "") =>
  `a/${artifactId}/${incarnation ? `g${incarnation}/` : ""}${load ? `l${load}/` : ""}files/`;

// The append-only history count is the incarnation: zero preserves existing file URLs.
export async function incarnation(db: D1, artifactId: string): Promise<number> {
  const row = await db.prepare("SELECT COUNT(*) AS generation FROM teardown_history WHERE artifact_id = ?")
    .bind(artifactId).first<{ generation: number }>();
  return row!.generation;
}

// ponytail: position -1 is off-page; use an explicit on_page column when a D1 migration path exists.
const ON_PAGE = "position >= 0";

type LoadRow = {
  rowid: number; load: string; incarnation: number; definition: string; revive: number;
  email: string; created_at: string; published_at: string | null;
};

async function loadTarget(db: D1, id: string, revive: boolean): Promise<number> {
  const gone = await db.prepare("SELECT 1 AS x FROM teardowns WHERE artifact_id = ?").bind(id).first();
  if (gone && !revive) throw new Conflict(`artifact ${id} was torn down; load with --revive to restore its link`);
  if (gone && await getArtifact(db, id)) throw new Conflict("teardown is incomplete; retry teardown before --revive");
  return await incarnation(db, id) + (gone ? 1 : 0);
}

export async function startLoad(db: D1, def: Definition, email: string, now: string, revive = false): Promise<string> {
  const target = await loadTarget(db, def.id, revive);
  // Random ids cannot be reused after teardown deletes the load rows.
  const load = crypto.randomUUID();
  await db.prepare(
    `INSERT INTO loads (artifact_id, load, incarnation, definition, revive, email, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).bind(def.id, load, target, JSON.stringify(def), Number(revive), email, now).run();
  return load;
}

export async function stagedLoad(db: D1, id: string, load: string): Promise<LoadRow> {
  const row = await db.prepare("SELECT rowid, * FROM loads WHERE artifact_id = ? AND load = ?").bind(id, load).first<LoadRow>();
  if (!row) throw new Conflict("unknown load");
  if (row.published_at) throw new Conflict("load is already published");
  if (row.incarnation !== await loadTarget(db, id, !!row.revive)) throw new Conflict("stale load incarnation");
  return row;
}

export async function activeFilesPrefix(db: D1, id: string): Promise<string> {
  const generation = await incarnation(db, id);
  const row = await db.prepare(
    `SELECT load FROM loads WHERE artifact_id = ? AND incarnation = ? AND published_at IS NOT NULL
     ORDER BY published_at DESC, rowid DESC LIMIT 1`,
  ).bind(id, generation).first<{ load: string }>();
  return filesPrefix(id, generation, row?.load ?? "");
}

async function deleteFiles(r2: R2, prefix: string): Promise<number> {
  let deleted = 0;
  for (;;) {
    const page = await r2.list({ prefix, limit: 1000 });
    if (!page.objects.length) return deleted;
    await r2.delete(page.objects.map((object) => object.key));
    deleted += page.objects.length;
  }
}

const PUBLICATION = "COALESCE((SELECT load FROM loads WHERE artifact_id = ? AND published_at IS NOT NULL ORDER BY published_at DESC, rowid DESC LIMIT 1), '')";

export async function itemInventory(db: D1, id: string) {
  const version = async () => (await db.prepare(`SELECT ${PUBLICATION} AS base`).bind(id).first<{ base: string }>())!.base;
  const base = await version();
  const { results } = await db.prepare("SELECT key, body FROM items WHERE artifact_id = ? AND position >= 0")
    .bind(id).all<{ key: string; body: string }>();
  const items: { key: string; hash: string }[] = [];
  for (const row of results) items.push({ key: row.key, hash: await sha256Hex(row.body) });
  if (base !== await version()) throw new Conflict("publication changed during inventory; retry the load");
  return { base, items };
}

export async function publishLoad(db: D1, r2: R2, id: string, load: string, expected: number, now: string,
  delta?: { keys: string[]; base: string }) {
  const staged = await stagedLoad(db, id, load);
  const count = await db.prepare("SELECT COUNT(*) AS n FROM staged_items WHERE artifact_id = ? AND load = ?")
    .bind(id, load).first<{ n: number }>();
  if (!delta && count!.n !== expected) throw new Conflict("staged item count does not match expected items");
  const membership = delta ? JSON.stringify(delta.keys) : null;
  if (delta) {
    const complete = await db.prepare(`SELECT COUNT(*) AS n FROM json_each(?) member
      WHERE EXISTS(SELECT 1 FROM staged_items WHERE artifact_id = ? AND load = ? AND key = member.value)
         OR EXISTS(SELECT 1 FROM items WHERE artifact_id = ? AND key = member.value AND position >= 0)`)
      .bind(membership, id, load, id).first<{ n: number }>();
    const extra = await db.prepare(`SELECT 1 AS x FROM staged_items WHERE artifact_id = ? AND load = ?
      AND key NOT IN (SELECT value FROM json_each(?))`).bind(id, load, membership).first();
    if (complete!.n !== expected || extra) throw new Conflict("load membership is incomplete");
  }
  const newer = await db.prepare("SELECT 1 AS x FROM loads WHERE artifact_id = ? AND rowid > ? AND published_at IS NOT NULL")
    .bind(id, staged.rowid).first();
  if (newer) throw new Conflict("a newer load is already published");
  const { results: sources } = await db.prepare(
    `SELECT DISTINCT json_extract(source.value, '$.file') AS file
     FROM (
       SELECT body FROM staged_items WHERE artifact_id = ? AND load = ?
       UNION ALL SELECT body FROM items WHERE artifact_id = ? AND ? IS NOT NULL
         AND key IN (SELECT value FROM json_each(?))
         AND key NOT IN (SELECT key FROM staged_items WHERE artifact_id = ? AND load = ?)
     ) effective, json_each(effective.body, '$.sources') AS source ORDER BY file`,
  ).bind(id, load, id, membership, membership, id, load).all<{ file: string }>();
  const missing = new Set(sources.map((source) => source.file));
  const definition = JSON.parse(staged.definition) as Definition;
  if (definition.kind === "document") {
    missing.add(definition.entry!);
    for (const name of Object.keys(definition.files ?? {})) missing.add(name);
  }
  // Reused bodies were validated under the published definition, not necessarily this new one.
  if (delta && JSON.stringify(await getArtifact(db, id)) !== staged.definition) {
    const unchanged = await db.prepare(`SELECT body FROM items WHERE artifact_id = ?
      AND key IN (SELECT value FROM json_each(?))
      AND key NOT IN (SELECT key FROM staged_items WHERE artifact_id = ? AND load = ?)`)
      .bind(id, membership, id, load).all<{ body: string }>();
    for (const row of unchanged.results) validateItem(JSON.parse(row.body), definition);
  }
  if (missing.size) {
    const prefix = filesPrefix(id, staged.incarnation, load);
    let cursor: string | undefined;
    do {
      const page = await r2.list({ prefix, cursor, limit: 1000 });
      for (const object of page.objects) missing.delete(object.key.slice(prefix.length));
      if (!missing.size) break;
      if (page.truncated && !page.cursor) throw new Error("R2 source listing omitted its continuation cursor");
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);
    if (missing.size) throw new Conflict(`missing sources: ${[...missing].join(", ")} (nothing published; rerun the load)`);
  }
  const def = JSON.parse(staged.definition) as Definition;
  const statements: D1Statement[] = [
    // The NOT NULL definition constraint aborts the entire batch on a concurrent teardown,
    // publish or item-count change, including a load deleted after the checks above.
    db.prepare(`INSERT INTO loads (artifact_id, load, incarnation, definition, revive, email, created_at)
      VALUES (?, ?, ?, (SELECT definition FROM loads WHERE artifact_id = ? AND load = ? AND published_at IS NULL
        AND incarnation = (SELECT COUNT(*) FROM teardown_history WHERE artifact_id = ?)
          + EXISTS(SELECT 1 FROM teardowns WHERE artifact_id = ?)
        AND (NOT EXISTS(SELECT 1 FROM teardowns WHERE artifact_id = ?)
          OR (revive = 1 AND NOT EXISTS(SELECT 1 FROM artifacts WHERE id = ?)))
        AND (SELECT COUNT(*) FROM staged_items WHERE artifact_id = ? AND load = ?) = ?
        AND NOT EXISTS(SELECT 1 FROM loads newer WHERE newer.artifact_id = ? AND newer.rowid > loads.rowid AND newer.published_at IS NOT NULL)
        AND (? IS NULL OR ${PUBLICATION} = ?)),
        ?, ?, ?)
      ON CONFLICT(artifact_id, load) DO UPDATE SET definition = excluded.definition`)
      .bind(id, load, staged.incarnation, id, load, id, id, id, id, id, load, count!.n, id,
        membership, id, delta?.base ?? "", staged.revive, staged.email, staged.created_at),
  ];
  if (staged.revive) statements.push(
    db.prepare(`INSERT INTO teardown_history (artifact_id, email, created_at, export_id, export_sha256)
      SELECT artifact_id, email, created_at, export_id, export_sha256 FROM teardowns WHERE artifact_id = ?`).bind(id),
    db.prepare("DELETE FROM teardowns WHERE artifact_id = ?").bind(id),
  );
  statements.push(
    db.prepare(`INSERT INTO artifacts (id, title, definition, expires_at, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET title = excluded.title, definition = excluded.definition, expires_at = excluded.expires_at`)
      .bind(id, def.title, staged.definition, def.expires_at ?? null, staged.email, staged.created_at),
    ...(!delta ? [db.prepare("UPDATE items SET position = -1 WHERE artifact_id = ? AND position >= 0 AND key NOT IN (SELECT key FROM staged_items WHERE artifact_id = ? AND load = ?)").bind(id, id, load)] : []),
    db.prepare(`INSERT INTO items (artifact_id, key, position, body)
      SELECT artifact_id, key, position, body FROM staged_items WHERE artifact_id = ? AND load = ?
      ON CONFLICT(artifact_id, key) DO UPDATE SET position = excluded.position, body = excluded.body
      WHERE items.position != excluded.position OR items.body != excluded.body`).bind(id, load),
    ...(delta ? [
      db.prepare(`UPDATE items SET position = CAST(member.key AS INTEGER) FROM json_each(?) member
        WHERE artifact_id = ? AND items.key = member.value AND position != CAST(member.key AS INTEGER)`)
        .bind(membership, id),
      db.prepare(`UPDATE items SET position = -1 WHERE artifact_id = ? AND position >= 0
        AND key NOT IN (SELECT value FROM json_each(?))`).bind(id, membership),
    ] : []),
    // Keep publication order stable even if two publishes share a clock tick.
    db.prepare(`UPDATE loads SET published_at = MAX(?, COALESCE((SELECT MAX(published_at) FROM loads
      WHERE artifact_id = ? AND incarnation = ?), ?)) WHERE artifact_id = ? AND load = ?`)
      .bind(now, id, staged.incarnation, now, id, load),
    db.prepare("DELETE FROM staged_items WHERE artifact_id = ? AND load = ?").bind(id, load),
  );
  try { await db.batch(statements); }
  catch (error) {
    if (String(error).includes("NOT NULL constraint failed: loads.definition")) throw new Conflict("load changed before publish; retry the load");
    throw error;
  }
  const cleaned = { files: 0, staged_items: 0, failed: false };
  try {
    const older = await db.prepare("SELECT load FROM loads WHERE artifact_id = ? AND incarnation = ? AND rowid < ?")
      .bind(id, staged.incarnation, staged.rowid).all<{ load: string }>();
    cleaned.files += await deleteFiles(r2, filesPrefix(id, staged.incarnation));
    // Keep newer in-flight stages: deleting their bytes would make their later publish incomplete.
    for (const row of older.results) cleaned.files += await deleteFiles(r2, filesPrefix(id, staged.incarnation, row.load));
    cleaned.staged_items = (await db.prepare(`DELETE FROM staged_items WHERE artifact_id = ?
      AND load IN (SELECT load FROM loads WHERE artifact_id = ? AND incarnation = ? AND rowid < ? AND published_at IS NULL)`)
      .bind(id, id, staged.incarnation, staged.rowid).run()).meta.changes;
  } catch { cleaned.failed = true; }
  return { ok: true, load, items: expected, cleaned };
}

export async function getArtifact(db: D1, id: string): Promise<Definition | null> {
  const row = await db.prepare("SELECT definition FROM artifacts WHERE id = ?").bind(id).first<{ definition: string }>();
  return row ? (JSON.parse(row.definition) as Definition) : null;
}

export async function listArtifacts(db: D1) {
  const { results } = await db
    .prepare(
      `SELECT a.id, a.title, a.expires_at, a.created_by, a.created_at,
              (SELECT COUNT(*) FROM items i WHERE i.artifact_id = a.id AND i.${ON_PAGE}) AS items,
              (SELECT COUNT(*) FROM answers x WHERE x.artifact_id = a.id) AS answers,
              (SELECT MAX(id) FROM answers x WHERE x.artifact_id = a.id) AS last_answer_id,
              (SELECT MAX(max_answer_id) FROM exports e WHERE e.artifact_id = a.id) AS exported_through
       FROM artifacts a ORDER BY a.created_at DESC`,
    )
    .all();
  return results;
}

export async function retiredArtifacts(db: D1): Promise<string[]> {
  const { results } = await db.prepare("SELECT artifact_id FROM teardowns ORDER BY artifact_id").all<{ artifact_id: string }>();
  return results.map((row) => row.artifact_id);
}

export async function stageItems(db: D1, artifactId: string, load: string, items: Item[], startPosition = 0): Promise<number> {
  const stmt = db.prepare("INSERT OR REPLACE INTO staged_items (artifact_id, load, key, position, body) VALUES (?, ?, ?, ?, ?)");
  for (let i = 0; i < items.length; i += 50) {
    const chunk = items.slice(i, i + 50);
    await db.batch(chunk.map((it, j) => stmt.bind(artifactId, load, it.key, startPosition + i + j, JSON.stringify(it))));
  }
  return items.length;
}

// `withData: false` leaves item.data (the bulk of each row: ledger, case context, evidence) in D1. The page
// summary never reads it, and parsing it for every item exceeded the Worker CPU limit (2026-11-26, HTTP 1102).
export async function listItems(db: D1, artifactId: string, includeRemoved = false, withData = true): Promise<Item[]> {
  const body = withData ? "body" : "json_remove(body, '$.data') AS body";
  const { results } = await db
    .prepare(`SELECT ${body}, position FROM items WHERE artifact_id = ?${includeRemoved ? "" : ` AND ${ON_PAGE}`} ORDER BY position, key`)
    .bind(artifactId)
    .all<{ body: string; position: number }>();
  return results.map((r) => ({ ...JSON.parse(r.body), ...(r.position < 0 ? { on_page: false as const } : {}) }));
}

export async function getItem(db: D1, artifactId: string, key: string): Promise<Item | null> {
  const row = await db
    .prepare("SELECT body, position FROM items WHERE artifact_id = ? AND key = ?")
    .bind(artifactId, key)
    .first<{ body: string; position: number }>();
  return row ? { ...JSON.parse(row.body), ...(row.position < 0 ? { on_page: false as const } : {}) } : null;
}

// `email` and `now` come from the verified identity and the server clock, never the request body.
export async function addAnswer(
  db: D1,
  artifactId: string,
  itemKey: string,
  email: string,
  now: string,
  body: AnswerBody,
): Promise<number> {
  const res = await db
    .prepare(
      `INSERT INTO answers (artifact_id, item_key, email, created_at, body)
       SELECT ?, ?, ?, ?, ?
       WHERE NOT EXISTS (SELECT 1 FROM teardowns WHERE artifact_id = ?)
         AND EXISTS (SELECT 1 FROM items WHERE artifact_id = ? AND key = ?)`,
    )
    .bind(artifactId, itemKey, email, now, JSON.stringify(body), artifactId, artifactId, itemKey)
    .run();
  if (res.meta.changes !== 1) throw new Conflict("artifact closed or item unknown");
  return res.meta.last_row_id;
}


export type RoundAnswerRow = AnswerRow & { round: number };

export async function currentRound(db: D1, artifactId: string, answerId = Number.MAX_SAFE_INTEGER): Promise<number> {
  const row = await db.prepare("SELECT COALESCE(MAX(round), 1) AS round FROM rounds WHERE artifact_id = ? AND start_after_answer_id < ?")
    .bind(artifactId, answerId).first<{ round: number }>();
  return row!.round;
}

export async function newRound(db: D1, artifactId: string, email: string, now: string, exportId?: number): Promise<number> {
  const res = await db.prepare(
    `INSERT INTO rounds (artifact_id, round, start_after_answer_id, email, created_at)
     SELECT ?, (SELECT COALESCE(MAX(round), 1) + 1 FROM rounds WHERE artifact_id = ?),
            (SELECT COALESCE(MAX(id), 0) FROM answers WHERE artifact_id = ?), ?, ?
     WHERE NOT EXISTS (SELECT 1 FROM teardowns WHERE artifact_id = ?)
       AND EXISTS (SELECT 1 FROM exports e WHERE e.artifact_id = ?
         AND (? IS NULL OR e.id = ?)
         AND e.max_answer_id >= (SELECT COALESCE(MAX(id), 0) FROM answers WHERE artifact_id = ?)
         AND NOT EXISTS (SELECT 1 FROM comments c WHERE c.artifact_id = e.artifact_id
           AND c.id > COALESCE((SELECT max_comment_id FROM comment_exports WHERE export_id = e.id), 0)))`,
  ).bind(artifactId, artifactId, artifactId, email, now, artifactId, artifactId, exportId ?? null, exportId ?? null, artifactId).run();
  if (res.meta.changes !== 1) throw new TeardownRefused("artifact closed or no export covers the latest answer; run export first");
  return currentRound(db, artifactId);
}

export async function allAnswers(db: D1, artifactId: string, currentOnly = false): Promise<RoundAnswerRow[]> {
  const { results } = await db
    .prepare(`SELECT a.id, a.item_key, a.email, a.created_at, a.body,
              COALESCE((SELECT MAX(r.round) FROM rounds r
                WHERE r.artifact_id = a.artifact_id AND a.id > r.start_after_answer_id), 1) AS round
              FROM answers a WHERE a.artifact_id = ?
              ${currentOnly ? "AND a.id > (SELECT COALESCE(MAX(start_after_answer_id), 0) FROM rounds WHERE artifact_id = ?)" : ""}
              ORDER BY a.id`)
    .bind(...(currentOnly ? [artifactId, artifactId] : [artifactId]))
    .all<RawAnswer & { round: number }>();
  return results.map((row) => ({ ...row, body: JSON.parse(row.body) }));
}

export async function allComments(db: D1, artifactId: string, currentOnly = false): Promise<DocumentComment[]> {
  const { results } = await db.prepare(`SELECT id, item_key AS key, email, created_at, round, anchor, text
    FROM comments WHERE artifact_id = ?
    ${currentOnly ? "AND round = (SELECT COALESCE(MAX(round), 1) FROM rounds WHERE artifact_id = ?)" : ""} ORDER BY id`)
    .bind(...(currentOnly ? [artifactId, artifactId] : [artifactId])).all<Omit<DocumentComment, "anchor"> & { anchor: string }>();
  return results.map((row) => ({ ...row, anchor: JSON.parse(row.anchor) }));
}

export async function addComment(db: D1, artifactId: string, email: string, now: string, anchor: Anchor, text: string, key: string | null): Promise<number> {
  const res = await db.prepare(`INSERT INTO comments (artifact_id, item_key, email, created_at, round, anchor, text)
    SELECT ?, ?, ?, ?, (SELECT COALESCE(MAX(round), 1) FROM rounds WHERE artifact_id = ?), ?, ?
    WHERE NOT EXISTS (SELECT 1 FROM teardowns WHERE artifact_id = ?)
      AND EXISTS (SELECT 1 FROM artifacts WHERE id = ?)
      AND (? IS NULL OR EXISTS (SELECT 1 FROM items WHERE artifact_id = ? AND key = ?))`)
    .bind(artifactId, key, email, now, artifactId, JSON.stringify(anchor), text, artifactId, artifactId, key, artifactId, key).run();
  if (res.meta.changes !== 1) throw new Conflict("artifact closed or item unknown");
  return res.meta.last_row_id;
}

// The newest answer per (item, email): later rows supersede earlier ones.
export function latest<T extends AnswerRow>(rows: T[]): T[] {
  const byKey = new Map<string, T>();
  for (const r of rows) {
    const k = JSON.stringify([r.item_key, r.email]);
    const prev = byKey.get(k);
    if (!prev || r.id > prev.id) byKey.set(k, r);
  }
  return [...byKey.values()].sort((a, b) => a.id - b.id);
}

export type ItemStatus = { key: string; mine: boolean; reviewers: number; agree: boolean | null; flags: string[] };

export function itemStatus(def: Definition, items: Item[], rows: AnswerRow[], email: string): ItemStatus[] {
  const paths = def.layout?.agreement ?? ["choice"];
  const current = latest(rows);
  return items.map((it) => {
    const answers = current.filter((r) => r.item_key === it.key);
    const sigs = new Set(answers.map((r) => JSON.stringify(paths.map((p) => pathGet(r.body, p) ?? null))));
    const locked = def.kind === "document" && !answers.some((r) => r.email === email);
    return {
      key: it.key,
      mine: answers.some((r) => r.email === email),
      reviewers: locked ? 0 : answers.length,
      agree: locked || answers.length < 2 ? null : sigs.size === 1,
      flags: [...itemFlags(it), ...answerFlags(def, answers.find((r) => r.email === email)?.body)],
    };
  });
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export type ExportRecord = { id: number; max_answer_id: number; answers: number; sha256: string; created_at: string };

// Records that every answer up to max_answer_id left Cloudflare. The teardown guard reads this.
export async function recordExport(db: D1, artifactId: string, email: string, now: string, rows: AnswerRow[], comments: DocumentComment[] = []): Promise<ExportRecord> {
  const maxId = rows.reduce((m, r) => Math.max(m, r.id), 0);
  const maxComment = comments.at(-1)?.id ?? 0;
  const sha256 = await sha256Hex(JSON.stringify(comments.length ? { answers: rows, comments } : rows));
  const [res] = await db.batch([
    db.prepare("INSERT INTO exports (artifact_id, email, created_at, max_answer_id, answers, sha256) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(artifactId, email, now, maxId, rows.length, sha256),
    db.prepare(`INSERT INTO comment_exports (export_id, artifact_id, max_comment_id)
      VALUES (last_insert_rowid(), ?, ?)`).bind(artifactId, maxComment),
  ]);
  return { id: res.meta.last_row_id, max_answer_id: maxId, answers: rows.length, sha256, created_at: now };
}

export class TeardownRefused extends Error {}

export type TeardownResult = {
  artifact_id: string;
  by: string;
  at: string;
  export_id: number;
  export_sha256: string;
  deleted: { answers: number; items: number; exports: number; artifacts: number; files: number };
};

export async function teardown(db: D1, r2: R2, artifactId: string, email: string, now: string, exportId?: number): Promise<TeardownResult> {
  const generation = await incarnation(db, artifactId);
  let grant = await db
    .prepare(`SELECT email, created_at, export_id, export_sha256 FROM teardowns WHERE artifact_id = ?
              AND (SELECT COUNT(*) FROM teardown_history WHERE artifact_id = ?) = ?`)
    .bind(artifactId, artifactId, generation)
    .first<{ email: string; created_at: string; export_id: number; export_sha256: string }>();
  if (!grant) {
    const res = await db
      .prepare(
        `INSERT INTO teardowns (artifact_id, email, created_at, export_id, export_sha256)
         SELECT ?, ?, ?, e.id, e.sha256 FROM exports e
         WHERE e.artifact_id = ?
           AND e.max_answer_id >= (SELECT COALESCE(MAX(id), 0) FROM answers WHERE artifact_id = ?)
           AND NOT EXISTS (SELECT 1 FROM comments c WHERE c.artifact_id = e.artifact_id
             AND c.id > COALESCE((SELECT max_comment_id FROM comment_exports WHERE export_id = e.id), 0))
           AND (? IS NULL OR e.id = ?)
           AND (SELECT COUNT(*) FROM teardown_history WHERE artifact_id = ?) = ?
         ORDER BY e.id DESC LIMIT 1`,
      )
      .bind(artifactId, email, now, artifactId, artifactId, exportId ?? null, exportId ?? null, artifactId, generation)
      .run();
    if (res.meta.changes !== 1) throw new TeardownRefused("no export covers the latest answer; run export first");
    grant = await db
      .prepare(`SELECT email, created_at, export_id, export_sha256 FROM teardowns WHERE artifact_id = ?
                AND (SELECT COUNT(*) FROM teardown_history WHERE artifact_id = ?) = ?`)
      .bind(artifactId, artifactId, generation)
      .first();
  }
  if (!grant) throw new Conflict("artifact was revived; stale teardown refused");
  if (exportId !== undefined && grant.export_id !== exportId) throw new Conflict("teardown grant differs from the backed-up export");

  const root = `a/${artifactId}/${generation ? `g${generation}/` : ""}`;
  const files = await deleteFiles(r2, `${root}files/`) + await deleteFiles(r2, `${root}l`);

  const [answers, items, exports, artifacts] = await db.batch([
    db.prepare("DELETE FROM answers WHERE artifact_id = ? AND (SELECT COUNT(*) FROM teardown_history WHERE artifact_id = ?) = ?").bind(artifactId, artifactId, generation),
    db.prepare("DELETE FROM items WHERE artifact_id = ? AND (SELECT COUNT(*) FROM teardown_history WHERE artifact_id = ?) = ?").bind(artifactId, artifactId, generation),
    db.prepare("DELETE FROM exports WHERE artifact_id = ? AND (SELECT COUNT(*) FROM teardown_history WHERE artifact_id = ?) = ?").bind(artifactId, artifactId, generation),
    db.prepare("DELETE FROM artifacts WHERE id = ? AND (SELECT COUNT(*) FROM teardown_history WHERE artifact_id = ?) = ?").bind(artifactId, artifactId, generation),
    db.prepare("DELETE FROM rounds WHERE artifact_id = ? AND (SELECT COUNT(*) FROM teardown_history WHERE artifact_id = ?) = ?").bind(artifactId, artifactId, generation),
    db.prepare("DELETE FROM loads WHERE artifact_id = ? AND (SELECT COUNT(*) FROM teardown_history WHERE artifact_id = ?) = ?").bind(artifactId, artifactId, generation),
    db.prepare("DELETE FROM staged_items WHERE artifact_id = ? AND (SELECT COUNT(*) FROM teardown_history WHERE artifact_id = ?) = ?").bind(artifactId, artifactId, generation),
    db.prepare("DELETE FROM comments WHERE artifact_id = ? AND (SELECT COUNT(*) FROM teardown_history WHERE artifact_id = ?) = ?").bind(artifactId, artifactId, generation),
    db.prepare("DELETE FROM comment_exports WHERE artifact_id = ? AND (SELECT COUNT(*) FROM teardown_history WHERE artifact_id = ?) = ?").bind(artifactId, artifactId, generation),
  ]);
  return {
    artifact_id: artifactId,
    by: grant!.email,
    at: grant!.created_at,
    export_id: grant!.export_id,
    export_sha256: grant!.export_sha256,
    deleted: {
      answers: answers.meta.changes,
      items: items.meta.changes,
      exports: exports.meta.changes,
      artifacts: artifacts.meta.changes,
      files,
    },
  };
}
