import { expect, test } from "bun:test";
import { createServer } from "node:http";
import { mkdtemp, mkdir, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { handleReviewRequest, reviewOutbox } from "../app/dev/review-plugin";
import { runReviewCli } from "../review-outbox";

test("local outbox boundary rejects cross-origin, host spoofing, unconfigured projects and page-supplied source identity", async () => {
  const project = await mkdtemp(join(tmpdir(), "artifact-review-local-"));
  let origin = "", configured = true;
  const server = createServer((req, res) => { void handleReviewRequest(req, res, configured ? project : undefined, origin); });
  const listening = Promise.withResolvers<void>(); server.listen(0, "127.0.0.1", listening.resolve); await listening.promise;
  const address = server.address(); if (!address || typeof address === "string") throw new Error("Expected loopback port");
  origin = `http://127.0.0.1:${address.port}`;
  const batch = { id: crypto.randomUUID(), createdAt: new Date().toISOString(), final: false, items: [{ id: "N1", anchor: { type: "ElementSelector", tag: "div", elementKey: "summary" }, text: "Clarify the source" }] };
  const post = (value: unknown = batch, headers: Record<string, string> = {}) => fetch(`${origin}/__review/sample`, { method: "POST", headers: { "Content-Type": "application/json", Origin: origin, ...headers }, body: JSON.stringify(value) });
  try {
    expect((await post(batch, { Origin: "https://foreign.example" })).status).toBe(403);
    expect((await post(batch, { Host: "foreign.example" })).status).toBe(403);
    expect((await post(batch, { "Content-Type": "text/plain" })).status).toBe(403);
    expect((await post({ ...batch, source: { skill: "create-video", ref: "forged" } })).status).toBe(400);
    expect((await post({ ...batch, items: [{ ...batch.items[0], text: "x".repeat(262144) }] })).status).toBe(413);
    configured = false; expect((await post()).status).toBe(503); configured = true;
    const first = await post(); expect(first.status).toBe(200); expect(await first.json()).toEqual({ id: batch.id, deduplicated: false });
    const retry = await post(); expect(await retry.json()).toEqual({ id: batch.id, deduplicated: true });
    const stored = JSON.parse((await runReviewCli(project, ["take"])).output);
    expect(stored.source).toEqual({ skill: "create-artifact", ref: "sample" });
    expect(stored.items[0]).toEqual({ id: "N1", target: batch.items[0].anchor, text: batch.items[0].text });
  } finally {
    server.closeAllConnections(); const closed = Promise.withResolvers<void>(); server.close(() => closed.resolve()); await closed.promise;
    await rm(project, { recursive: true, force: true });
  }
});

test("the local plugin refuses a non-loopback bind even if Vite flags override its config", () => {
  const plugin = reviewOutbox();
  const configure = plugin.configureServer;
  if (typeof configure !== "function") throw new Error("Expected Vite configureServer callback");
  expect(() => Reflect.apply(configure, {}, [{ config: { server: { host: "0.0.0.0" } } }])).toThrow("loopback");
});

test("starter bundle validates the author's registry before writes and declares its exact bytes", async () => {
  const project = await mkdtemp(join(tmpdir(), "artifact-revision-bundle-"));
  const script = join(import.meta.dir, "../document-starter/scripts/bundle.ts");
  const registry = { schema: "artifact-revisions/1", revision: "Draft two", changes: [{ key: "summary", kind: "updated", summary: "Clarified the source" }] };
  const run = () => Bun.spawn(["bun", script], { cwd: project, stdout: "pipe", stderr: "pipe" });
  try {
    await mkdir(join(project, "dist")); await Bun.write(join(project, "dist/index.html"), "<!doctype html><title>Invented bundle</title>");
    await Bun.write(join(project, "revisions.json"), JSON.stringify({ ...registry, changes: [{ ...registry.changes[0], kind: "computed" }] }));
    expect(await run().exited).not.toBe(0);
    expect(await readdir(project)).not.toContain("bundle");
    const bytes = JSON.stringify(registry, null, 2) + "\n"; await Bun.write(join(project, "revisions.json"), bytes);
    expect(await run().exited).toBe(0);
    expect(await Bun.file(join(project, "bundle/files/revisions.json")).text()).toBe(bytes);
    expect((await Bun.file(join(project, "bundle/artifact.json")).json()).files).toEqual({ "revisions.json": {} });
  } finally { await rm(project, { recursive: true, force: true }); }
});
