import type { IncomingMessage, ServerResponse } from "node:http";
import type { Plugin } from "vite";
import { enqueueReview } from "../../review-outbox.ts";
import { validReviewSubmission } from "../sdk/protocol.ts";
import { DEV_URL } from "./port.ts";

// A local-only integration point. No hosted Worker receives filesystem authority.
export async function handleReviewRequest(req: IncomingMessage, res: ServerResponse, project: string | undefined, origin = DEV_URL) {
  const respond = (status: number, value: unknown) => { res.statusCode = status; res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify(value)); };
  if (req.method !== "POST" || req.headers.origin !== origin || req.headers.host !== new URL(origin).host ||
    !["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress ?? "") || req.headers["content-type"] !== "application/json") {
    respond(403, { error: "Local same-origin JSON POST required" }); return;
  }
  const match = /^\/__review\/([A-Za-z0-9._:-]{1,200})$/.exec(req.url ?? "");
  if (!match) { respond(400, { error: "Invalid artifact id" }); return; }
  if (!project) { respond(503, { error: "Set ARTIFACTS_REVIEW_PROJECT before starting the local stack" }); return; }
  try {
    let size = 0;
    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += bytes.length;
      if (size > 262144) { respond(413, { error: "Review batch exceeds 256 KiB" }); return; }
      chunks.push(bytes);
    }
    const submission: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (!validReviewSubmission(submission)) { respond(400, { error: "Invalid review submission" }); return; }
    const result = await enqueueReview(project, { schema: "review-batch/1", id: submission.id, createdAt: submission.createdAt, final: submission.final,
      source: { skill: "create-artifact", ref: match[1] }, items: submission.items.map(({ id, anchor, text }) => ({ id, target: anchor, text })) });
    respond(200, result);
  } catch { respond(500, { error: "Review outbox write failed; retain the draft and retry the same batch" }); }
}
export function reviewOutbox(): Plugin {
  return { name: "artifacts-review-outbox", apply: "serve", configureServer(server) {
    if (!["127.0.0.1", "localhost", "::1"].includes(String(server.config.server.host))) throw new Error("Artifact dev server must bind loopback only");
    const project = process.env.ARTIFACTS_REVIEW_PROJECT;
    server.middlewares.use((req, res, next) => {
      if (!req.url?.startsWith("/__review/")) { next(); return; }
      void handleReviewRequest(req, res, project);
    });
  } };
}
