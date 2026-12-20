import { readFile } from "node:fs/promises";
import { closeSync, fstatSync, openSync, readSync } from "node:fs";
import { basename } from "node:path";
import { enqueueReview, validReviewBatch } from "./review-outbox.ts";
import { locate, reviewPage, type ReviewData } from "./review-page.ts";

/** Stream bytes [start, end] of an open descriptor with positional reads, so every response
 * starts at its own offset. Reusing one descriptor-backed Bun.file across responses hangs on
 * the second request in Bun 1.4.5: the shared file offset is already at EOF. */
function readRange(descriptor: number, start: number, end: number) {
  let position = start;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (position > end) return controller.close();
      const chunk = new Uint8Array(Math.min(1 << 20, end - position + 1));
      const read = readSync(descriptor, chunk, 0, chunk.length, position);
      if (read === 0) return controller.close();
      position += read;
      controller.enqueue(read === chunk.length ? chunk : chunk.subarray(0, read));
    },
  });
}

/** One satisfiable `bytes=` range of a file of `size` bytes: null for no or unsupported Range, "invalid" for 416. */
export function byteRange(header: string | null, size: number): { start: number; end: number } | null | "invalid" {
  if (!header) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match || (!match[1] && !match[2])) return null;
  let start: number, end: number;
  if (!match[1]) { const suffix = Number(match[2]); if (!suffix) return "invalid"; start = Math.max(0, size - suffix); end = size - 1; }
  else { start = Number(match[1]); end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1; }
  return start > end || start >= size ? "invalid" : { start, end };
}

/** Dedicated review transport. lint.ts's temporary render server has no review/write lifecycle. */
export function serveReview(project: string, data: ReviewData, videoPath: string, idleMs = 30 * 60 * 1000) {
  // Pin the opened export without copying a large MP4. A later export replaces its pathname,
  // but an existing review must keep playing these bytes, never silently switch cuts.
  const descriptor = openSync(videoPath, "r"), initial = fstatSync(descriptor);
  let released = false;
  function release() { if (!released) { released = true; closeSync(descriptor); } }
  const prefix = "/" + crypto.randomUUID() + "/";
  let touched = Date.now();
  const server = Bun.serve({
    hostname: "127.0.0.1", port: 0, maxRequestBodySize: 256 * 1024,
    async fetch(request) {
      const url = new URL(request.url);
      const origin = `http://127.0.0.1:${server.port}`;
      if (url.origin !== origin || request.headers.get("host") !== `127.0.0.1:${server.port}`) return new Response("Invalid host", { status: 403 });
      if (!url.pathname.startsWith(prefix)) return new Response("Not found", { status: 404 });
      const route = url.pathname.slice(prefix.length);
      const headers = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" };
      if (request.method === "GET" && route === "review.html") {
        touched = Date.now();
        return new Response(reviewPage(data), { headers: { ...headers, "Content-Type": "text/html; charset=utf-8" } });
      }
      if ((request.method === "GET" || request.method === "HEAD") && route === basename(data.video)) {
        touched = Date.now();
        const current = fstatSync(descriptor);
        if (current.mtimeMs !== initial.mtimeMs || current.size !== initial.size) return new Response("Export modified in place; rerun watch", { status: 409, headers });
        const size = initial.size, range = byteRange(request.headers.get("range"), size);
        const mediaHeaders = { ...headers, "Content-Type": "video/mp4", "Accept-Ranges": "bytes" };
        if (range === "invalid") return new Response(null, { status: 416, headers: { ...mediaHeaders, "Content-Range": `bytes */${size}` } });
        const { start, end } = range ?? { start: 0, end: size - 1 };
        const length = Math.max(0, end - start + 1);
        const body = request.method === "HEAD" || length === 0 ? null : readRange(descriptor, start, end);
        return range
          ? new Response(body, { status: 206, headers: { ...mediaHeaders, "Content-Length": String(length), "Content-Range": `bytes ${start}-${end}/${size}` } })
          : new Response(body, { headers: { ...mediaHeaders, "Content-Length": String(length) } });
      }
      if (request.method === "POST" && route === "heartbeat" && request.headers.get("origin") === origin) {
        touched = Date.now(); return new Response(null, { status: 204, headers });
      }
      if (request.method === "POST" && route === "close" && request.headers.get("origin") === origin) {
        clearInterval(timer); void server.stop().then(release); return new Response(null, { status: 204, headers });
      }
      if (request.method !== "POST" || route !== "batch") return new Response("Not found", { status: 404, headers });
      if (request.headers.get("origin") !== origin || request.headers.get("content-type") !== "application/json") return new Response("Same-origin JSON required", { status: 403, headers });
      try {
        const batch: unknown = await request.json();
        if (!validReviewBatch(batch) || batch.source.skill !== "create-video" || batch.source.ref !== (data.ref ?? data.video + ":" + data.sha256)) throw new Error("Wrong export");
        // The verified export, not browser-supplied labels, owns beat/sentence/time provenance.
        for (const item of batch.items) {
          const target = item.target as { time?: unknown; beat?: unknown; sentence?: unknown; exportSha256?: unknown };
          if (!target || typeof target.time !== "number" || !Number.isFinite(target.time) || target.time < 0 || target.time > data.total) throw new Error("Invalid time");
          const at = locate(data.beats, target.time);
          if (target.exportSha256 !== data.sha256 || target.beat !== (at.beat?.id ?? null) || target.sentence !== at.sentence) throw new Error("Target does not match export timeline");
        }
        const result = await enqueueReview(project, batch);
        touched = Date.now();
        return Response.json(result, { headers });
      } catch {
        return new Response("Invalid review batch or queue write failed; retain and retry the same batch", { status: 400, headers });
      }
    },
  });
  const timer = setInterval(() => { if (Date.now() - touched > idleMs) { clearInterval(timer); void server.stop(true).then(release); } }, Math.min(idleMs, 60_000));
  timer.unref();
  return { server, url: `http://127.0.0.1:${server.port}${prefix}review.html`, async close() { clearInterval(timer); await server.stop(true); release(); } };
}

if (import.meta.main) {
  const [project, snapshot, video] = process.argv.slice(2);
  if (!project || !snapshot || !video) throw new Error("Internal usage: review-server.ts PROJECT SNAPSHOT VIDEO");
  const data = JSON.parse(await readFile(snapshot, "utf8")) as ReviewData;
  const review = serveReview(project, data, video);
  process.stdout.end(review.url + "\n");
}
