import { expect, test } from "bun:test";
import { mkdtemp, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { byteRange, serveReview } from "./review-server.ts";
import { reviewBatch, type ReviewData } from "./review-page.ts";
import { runReviewCli } from "./review-outbox.ts";
import { parseArgs } from "./video-logic.ts";

const data: ReviewData = { title: "Demo", video: "demo.mp4", sha256: "b".repeat(64), total: 5, vtt: "WEBVTT\n", ref: "demo:" + "b".repeat(64),
  chapters: [{ id: "intro", title: "Intro", start: 0, end: 5 }], beats: [{ id: "point", chapter: "intro", start: 0, end: 5, storyboard: "One point", sentences: [{ text: "A point.", start: 0.2, end: 4 }] }] };

test("loopback Send persists once, restore retries delivery, dispositions account for exact targets", async () => {
  const root = await mkdtemp(join(tmpdir(), "video-review-"));
  const video = join(root, "demo.mp4"); await writeFile(video, "invented media");
  const review = serveReview(root, data, video);
  const origin = new URL(review.url).origin;
  const batch = reviewBatch(data, [{ id: "N1", t: 1, note: "Clarify" }, { id: "N2", t: 4.5, note: "Shorten hold" }], crypto.randomUUID(), new Date().toISOString());
  const send = (value: unknown = batch, headers = { Origin: origin }) => fetch(new URL("./batch", review.url), { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(value) });
  try {
    expect(review.server.hostname).toBe("127.0.0.1");
    expect((await fetch(review.url)).status).toBe(200);
    expect((await fetch(new URL("./../../video.json", review.url))).status).toBe(404);
    expect((await send(batch, { Origin: "https://example.invalid" })).status).toBe(403);
    expect((await send({ ...batch, items: [{ ...batch.items[0], target: { ...batch.items[0]!.target, beat: "invented" } }] })).status).toBe(400);
    expect((await send()).status).toBe(200);
    expect(await (await send()).json()).toMatchObject({ id: batch.id, deduplicated: true });
    expect(await readdir(join(root, ".review/outbox"))).toEqual([batch.id + ".json"]);
    expect((await runReviewCli(root, ["status"])).exitCode).toBe(1);
    const taken = await runReviewCli(root, ["take"]);
    expect(JSON.parse(taken.output).items[1].target).toEqual({ beat: "point", sentence: null, time: 4.5, exportSha256: data.sha256 });
    expect((await runReviewCli(root, ["restore", batch.id])).exitCode).toBe(0);
    expect((await runReviewCli(root, ["take"])).exitCode).toBe(0);
    // Incomplete dispositions must not let an item disappear from the completeness signal.
    await runReviewCli(root, ["done", batch.id, "--item", "N1=applied"]);
    expect((await runReviewCli(root, ["status"])).exitCode).toBe(1);
    const done = await runReviewCli(root, ["done", batch.id, "--item", "N1=applied", "--item", "N2=needs-evidence:Listen to the hold"]);
    expect(done.exitCode).toBe(0);
    expect((await runReviewCli(root, ["status"])).exitCode).toBe(0);
    expect(await (await send()).json()).toMatchObject({ deduplicated: true });
    expect(await readdir(join(root, ".review/outbox"))).toEqual([]);
    const receipt = JSON.parse(await readFile(join(root, ".review/done", batch.id + ".json"), "utf8"));
    expect(receipt.dispositions).toEqual({ N1: { status: "applied" }, N2: { status: "needs-evidence", reason: "Listen to the hold" } });
  } finally { await review.close(); await rm(root, { recursive: true, force: true }); }
});

test("review parser passes repeated dispositions without flattening notes or requiring video.json", () => {
  const parsed = parseArgs(["--project", "/tmp/invented", "review", "done", "abc", "--item", "N1=applied", "--item=N2=declined:Keep the original"]);
  expect(parsed.command).toBe("review");
  expect(parsed.args).toEqual(["done", "abc", "--item", "N1=applied", "--item", "N2=declined:Keep the original"]);
  expect(() => parseArgs(["watch", "--item", "N1=applied"])).toThrow();
});

test("an open review pins its export across replacement and refuses in-place mutation", async () => {
  const root = await mkdtemp(join(tmpdir(), "video-review-export-"));
  const video = join(root, "demo.mp4"); await writeFile(video, "previous cut");
  const review = serveReview(root, data, video), media = new URL("./demo.mp4", review.url);
  try {
    expect(await (await fetch(media)).text()).toBe("previous cut");
    await rename(video, join(root, "old.mp4"));
    await writeFile(video, "next cut");
    expect(await (await fetch(media)).text()).toBe("previous cut");
    const partial = await fetch(media, { headers: { Range: "bytes=0-3" } });
    expect(partial.status).toBe(206);
    expect(partial.headers.get("content-range")).toBe("bytes 0-3/12");
    expect(await partial.text()).toBe("prev");
    // Every request reads from its own offset: repeated and out-of-order ranges return the pinned bytes.
    const tail = await fetch(media, { headers: { Range: "bytes=-3" } });
    expect([tail.status, await tail.text()]).toEqual([206, "cut"]);
    expect(await (await fetch(media)).text()).toBe("previous cut");
    expect((await fetch(media, { headers: { Range: "bytes=50-" } })).status).toBe(416);
    await writeFile(join(root, "old.mp4"), "modified original cut");
    expect((await fetch(media)).status).toBe(409);
  } finally { await review.close(); await rm(root, { recursive: true, force: true }); }
});

test("byte ranges follow RFC 9110 single-range semantics", () => {
  expect(byteRange(null, 10)).toBeNull();
  expect(byteRange("bytes=2-4", 10)).toEqual({ start: 2, end: 4 });
  expect(byteRange("bytes=7-", 10)).toEqual({ start: 7, end: 9 });
  expect(byteRange("bytes=-4", 10)).toEqual({ start: 6, end: 9 });
  expect(byteRange("bytes=-40", 10)).toEqual({ start: 0, end: 9 });
  expect(byteRange("bytes=8-40", 10)).toEqual({ start: 8, end: 9 });
  expect(byteRange("bytes=10-", 10)).toBe("invalid");
  expect(byteRange("bytes=5-2", 10)).toBe("invalid");
  expect(byteRange("bytes=0-1,4-5", 10)).toBeNull();
});
