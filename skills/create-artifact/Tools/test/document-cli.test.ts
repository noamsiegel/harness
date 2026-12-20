import { expect, test } from "bun:test";
import { join } from "node:path";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";

const tools = join(import.meta.dir, "..");
test("document CLI stages its declared entry and exports comment JSONL with the mapped answers", async () => {
  const dir = mkdtempSync(join(tmpdir(), "artifacts-document-cli-"));
  const writes: string[] = [];
  const artifact = { id: "synthetic-document", kind: "document", title: "Fabricated", entry: "index.html", form: { fields: [] } };
  const comments = [{ id: 2, key: null, email: "verified@example.com", created_at: "server-time", round: 1,
    anchor: { type: "TextQuoteSelector", exact: "Fake", prefix: "", suffix: "", block: "notes" }, text: "Fabricated comment" }];
  let exportedArtifact: Record<string, unknown> = artifact;
  let exportedComments = comments;
  const server = Bun.serve({ hostname: "localhost", port: 0, fetch: async (request) => {
    const path = new URL(request.url).pathname;
    if (request.method !== "GET") writes.push(path);
    if (path === "/api/artifacts") return Response.json({ artifacts: [{ id: artifact.id }], retired: [] });
    if (path.endsWith("/inventory")) return Response.json({ base: "", items: [] });
    if (path.endsWith("/exports")) return Response.json({ artifact: exportedArtifact, items: [], answers: [], comments: exportedComments, current_round: 1, export: { id: 1 } });
    if (path.endsWith("/loads")) return Response.json({ load: "00000000-0000-4000-8000-000000000007" }, { status: 201 });
    return Response.json({ ok: true });
  } });
  try {
    const config = join(dir, "config.json"), out = join(dir, "answers.jsonl"), map = join(dir, "map.json");
    writeFileSync(config, JSON.stringify({ url: server.url.origin }));
    writeFileSync(map, JSON.stringify({ answer: "$answer.fields" }));
    const cli = async (...args: string[]) => {
      const child = Bun.spawn(["bun", join(tools, "artifacts.ts"), ...args, "--config", config], {
        stdout: "pipe", stderr: "pipe",
      });
      const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
      expect(code, stderr).toBe(0); return JSON.parse(stdout.trim());
    };
    const initial = join(dir, "initial");
    mkdirSync(join(initial, "files"), { recursive: true });
    writeFileSync(join(initial, "artifact.json"), JSON.stringify(artifact));
    writeFileSync(join(initial, "items.jsonl"), JSON.stringify({ key: "synthetic-key", label: "Synthetic question" }) + "\n");
    writeFileSync(join(initial, "files/index.html"), "<!doctype html><title>Fabricated</title>");
    await cli("load", initial);
    const prefix = "/api/admin/a/synthetic-document/loads/00000000-0000-4000-8000-000000000007";
    expect(writes).toEqual(["/api/admin/a/synthetic-document/loads", `${prefix}/files/index.html`, `${prefix}/items`, `${prefix}/publish`]);
    const bundle = join(dir, "bundle");
    mkdirSync(join(bundle, "files"), { recursive: true });
    writeFileSync(join(bundle, "artifact.json"), JSON.stringify({ ...artifact, files: { "data.json": {}, "private.txt": { private: true } } }));
    writeFileSync(join(bundle, "items.jsonl"), "");
    for (const name of ["index.html", "data.json", "private.txt"]) writeFileSync(join(bundle, "files", name), name === "data.json" ? '{"synthetic":true}' : "Synthetic file");
    writes.length = 0;
    await cli("load", bundle);
    expect(writes).toEqual(["/api/admin/a/synthetic-document/loads", `${prefix}/files/index.html`, `${prefix}/files/data.json`, `${prefix}/files/private.txt`, `${prefix}/publish`]);
    const exported = await cli("export", artifact.id, "--map", map, "--out", out);
    expect(exported.comments_out).toBe(`${out}.comments.jsonl`); expect(exported.comments).toBe(1);
    expect(readFileSync(exported.comments_out, "utf8")).toBe(JSON.stringify(comments[0]) + "\n");
    expect(statSync(exported.comments_out).mode & 0o777).toBe(0o600);
    exportedArtifact = { id: artifact.id, title: "Review after document", form: artifact.form };
    const retained = await cli("export", artifact.id, "--map", map, "--out", out);
    expect(retained.comments_out).toBe(`${out}.comments.jsonl`);
    expect(readFileSync(retained.comments_out, "utf8")).toBe(JSON.stringify(comments[0]) + "\n");
    exportedArtifact = artifact;
    exportedComments = [];
    const empty = await cli("export", artifact.id, "--map", map, "--out", out);
    expect(empty.comments_out).toBe(`${out}.comments.jsonl`);
    expect(readFileSync(empty.comments_out, "utf8")).toBe("");
  } finally { server.stop(true); rmSync(dir, { recursive: true, force: true }); }
});
