// In-memory stand-ins for the D1 and R2 bindings, running the real schema on bun:sqlite.
import { Database, type SQLQueryBindings } from "bun:sqlite";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { D1, D1Result, D1Statement, R2, R2Object } from "../app/worker/store";

export type FakeD1 = D1 & { sqlite: Database };
export type FakeR2 = R2 & { objects: Map<string, { data: Uint8Array<ArrayBuffer>; type?: string }> };

export function fakeD1(): FakeD1 {
  const sqlite = new Database(":memory:");
  sqlite.exec(readFileSync(join(import.meta.dir, "../app/worker/schema.sql"), "utf8"));
  const stmt = (sql: string, params: unknown[] = []): D1Statement => ({
    bind: (...values) => stmt(sql, values),
    all: async <T>() => ({ results: sqlite.query(sql).all(...(params as SQLQueryBindings[])) as T[], meta: { changes: 0, last_row_id: 0 } }),
    first: async <T>() => (sqlite.query(sql).get(...(params as SQLQueryBindings[])) as T) ?? null,
    run: async () => {
      const r = sqlite.query(sql).run(...(params as SQLQueryBindings[]));
      return { results: [], meta: { changes: r.changes, last_row_id: Number(r.lastInsertRowid) } };
    },
  });
  return {
    sqlite,
    prepare: (sql) => stmt(sql),
    // D1 batches run as one transaction.
    batch: async (statements) => {
      sqlite.exec("BEGIN");
      try {
        const out: D1Result<unknown>[] = [];
        for (const s of statements) out.push(await s.run());
        sqlite.exec("COMMIT");
        return out;
      } catch (e) {
        sqlite.exec("ROLLBACK");
        throw e;
      }
    },
  };
}

export function fakeR2(): FakeR2 {
  const objects = new Map<string, { data: Uint8Array<ArrayBuffer>; type?: string }>();
  return {
    objects,
    put: async (key, value, opts) => {
      const data = typeof value === "string" ? new TextEncoder().encode(value) : new Uint8Array(await new Response(value).arrayBuffer());
      objects.set(key, { data, type: opts?.httpMetadata?.contentType });
    },
    get: async (key): Promise<R2Object | null> => {
      const o = objects.get(key);
      return o ? { body: new Response(o.data).body!, httpMetadata: { contentType: o.type }, size: o.data.byteLength } : null;
    },
    list: async ({ prefix, cursor, limit = 1000 }) => {
      const keys = [...objects.keys()].filter((k) => k.startsWith(prefix) && (!cursor || k > cursor)).sort();
      const page = keys.slice(0, limit);
      const truncated = keys.length > limit;
      return { objects: page.map((key) => ({ key })), truncated, cursor: truncated ? page.at(-1) : undefined };
    },
    delete: async (keys) => {
      for (const k of Array.isArray(keys) ? keys : [keys]) objects.delete(k);
    },
  };
}
