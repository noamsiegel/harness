import { expect, test } from "bun:test";
import { join } from "node:path";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";

// A missing config path makes "reached config loading" observable without any network call.
const missingConfig = join(import.meta.dir, "no-such-artifacts-config.json");
const stagedLoad = "00000000-0000-4000-8000-000000000007";
const teardown = (...args: string[]) => {
  const result = Bun.spawnSync(["bun", join(import.meta.dir, "../artifacts.ts"), "teardown", "synthetic-page", ...args, "--config", missingConfig], { stdout: "pipe", stderr: "pipe" });
  return { code: result.exitCode, stderr: result.stderr.toString() };
};

test("teardown without --retire-id refuses before loading config", () => {
  const { code, stderr } = teardown();
  expect(code).toBe(1);
  expect(stderr).toContain("breaks its link until load --revive");
  expect(stderr).not.toContain("no app config");
});

test("teardown with a different --retire-id refuses before loading config", () => {
  const { code, stderr } = teardown("--retire-id", "synthetic-other");
  expect(code).toBe(1);
  expect(stderr).toContain("--retire-id synthetic-page");
  expect(stderr).not.toContain("no app config");
});

test("teardown with the matching --retire-id proceeds to config loading", () => {
  const { code, stderr } = teardown("--retire-id", "synthetic-page");
  expect(code).toBe(1);
  expect(stderr).toContain("no app config");
  expect(stderr).not.toContain("breaks its link until load --revive");
});

test("load checks admin status before suffix rejection and forwards explicit revival", async () => {
  const root = mkdtempSync(join(tmpdir(), "artifacts-stable-id-"));
  let active: string[] = [], retired: string[] = [];
  let writes: string[] = [];
  const server = Bun.serve({
    hostname: "localhost", port: 0,
    fetch(request) {
      const url = new URL(request.url);
      if (request.method === "GET" && url.pathname === "/api/artifacts")
        return Response.json({ artifacts: active.map((id) => ({ id })), retired });
      if (request.method === "GET" && url.pathname.endsWith("/inventory")) return Response.json({ base: "", items: [] });
      writes.push(url.pathname + url.search);
      return url.pathname.endsWith("/loads") ? Response.json({ load: stagedLoad }, { status: 201 }) : Response.json({ ok: true });
    },
  });
  try {
    const config = join(root, "config.json");
    writeFileSync(config, JSON.stringify({ url: `http://localhost:${server.port}` }));
    writeFileSync(join(root, "items.jsonl"), "");
    for (const [id, known, revive, expected, devAnyId] of [
      ["review-20261126", "new", false, 1, false],
      ["review-20261126", "active", false, 0, false],
      ["review-20261125c", "retired", true, 0, false],
      ["reload-check-20261126", "new", false, 0, false],
      ["record-review", "new", false, 0, false],
      // shots loads fixtures with dated ids into its localhost dev server.
      ["review-20261126", "new", false, 0, true],
    ] as const) {
      active = known === "active" ? [id] : [];
      retired = known === "retired" ? [id] : [];
      writes = [];
      writeFileSync(join(root, "artifact.json"), JSON.stringify({ id, title: "Synthetic", form: { fields: [] } }));
      const child = Bun.spawn(["bun", join(import.meta.dir, "../artifacts.ts"), "load", root, "--config", config, ...(revive ? ["--revive"] : []), ...(devAnyId ? ["--dev-any-id"] : [])], { stdout: "pipe", stderr: "pipe" });
      const [code, stderr] = await Promise.all([child.exited, new Response(child.stderr).text(), new Response(child.stdout).text()]);
      expect(code).toBe(expected);
      if (expected) {
        expect(stderr).toContain("name pages by purpose");
        expect(writes).toEqual([]);
      } else {
        expect(writes[0]).toBe(`/api/admin/a/${id}/loads${revive ? "?revive=1" : ""}`);
      }
    }
  } finally {
    server.stop(true);
    rmSync(root, { recursive: true, force: true });
  }
});

test("load stages files and 200-item chunks before publishing, and a failed upload never publishes", async () => {
  const root = mkdtempSync(join(tmpdir(), "artifacts-load-order-"));
  const base = "/api/admin/a/synthetic-review";
  const prefix = `${base}/loads/${stagedLoad}`;
  let active: string[] = [], writes: string[] = [], failSecondFile = false;
  let chunks: { start: number; items: number }[] = [];
  let publishedItems: number | undefined;
  const server = Bun.serve({
    hostname: "localhost", port: 0,
    async fetch(request) {
      const url = new URL(request.url);
      if (request.method === "GET" && url.pathname === "/api/artifacts")
        return Response.json({ artifacts: active.map((id) => ({ id })), retired: [] });
      if (request.method === "GET" && url.pathname.endsWith("/inventory")) return Response.json({ base: "", items: [] });
      writes.push(`${request.method} ${url.pathname}`);
      if (request.method === "POST" && url.pathname === `${base}/loads`)
        return Response.json({ load: stagedLoad }, { status: 201 });
      if (request.method === "PUT" && url.pathname.startsWith(`${prefix}/files/`))
        return failSecondFile && url.pathname.endsWith("synthetic-2.pdf")
          ? Response.json({ error: "internal error" }, { status: 500 })
          : Response.json({ ok: true });
      if (request.method === "PUT" && url.pathname === `${prefix}/items`) {
        const body = await request.json() as { items: unknown[]; start: number };
        chunks.push({ start: body.start, items: body.items.length });
        return Response.json({ ok: true });
      }
      if (request.method === "POST" && url.pathname === `${prefix}/publish`) {
        publishedItems = (await request.json() as { items: number }).items;
        return Response.json({ ok: true });
      }
      return Response.json({ error: "unexpected route" }, { status: 404 });
    },
  });
  const load = async () => {
    writes = [];
    chunks = [];
    publishedItems = undefined;
    const child = Bun.spawn(["bun", join(import.meta.dir, "../artifacts.ts"), "load", root, "--config", join(root, "config.json")], { stdout: "pipe", stderr: "pipe" });
    const [code, stderr, stdout] = await Promise.all([child.exited, new Response(child.stderr).text(), new Response(child.stdout).text()]);
    return { code, stderr, stdout };
  };
  try {
    writeFileSync(join(root, "config.json"), JSON.stringify({ url: `http://localhost:${server.port}` }));
    writeFileSync(join(root, "artifact.json"), JSON.stringify({ id: "synthetic-review", title: "Synthetic", form: { fields: [] } }));
    writeFileSync(join(root, "items.jsonl"), Array.from({ length: 201 }, (_, i) => JSON.stringify({
      key: `synthetic-${i + 1}`, title: `Synthetic ${i + 1}`, sources: [{ file: `synthetic-${i % 2 + 1}.pdf` }],
    })).join("\n"));
    mkdirSync(join(root, "files"));
    for (const n of [1, 2]) writeFileSync(join(root, "files", `synthetic-${n}.pdf`), "%PDF synthetic");
    const fileWrites = [`POST ${base}/loads`, `PUT ${prefix}/files/synthetic-1.pdf`, `PUT ${prefix}/files/synthetic-2.pdf`];

    active = ["synthetic-review"];
    failSecondFile = true;
    const failed = await load();
    expect(failed.code).toBe(1);
    expect(failed.stderr).toContain("nothing was published; rerun the same load");
    expect(failed.stdout).toBe("");
    expect(writes).toEqual(fileWrites);
    expect(chunks).toEqual([]);
    expect(publishedItems).toBeUndefined();

    failSecondFile = false;
    for (const ids of [["synthetic-review"], []]) {
      active = ids;
      const loaded = await load();
      expect(loaded.code).toBe(0);
      expect(writes).toEqual([...fileWrites, `PUT ${prefix}/items`, `PUT ${prefix}/items`, `POST ${prefix}/publish`]);
      expect(chunks).toEqual([{ start: 0, items: 200 }, { start: 200, items: 1 }]);
      expect(publishedItems).toBe(201);
      expect(JSON.parse(loaded.stdout)).toEqual({
        artifact: "synthetic-review", load: stagedLoad, items: 201, staged_items: 201, files: 2,
        bytes: 2 * Buffer.byteLength("%PDF synthetic"), url: `http://localhost:${server.port}/a/synthetic-review`,
      });
    }
  } finally {
    server.stop(true);
    rmSync(root, { recursive: true, force: true });
  }
});
