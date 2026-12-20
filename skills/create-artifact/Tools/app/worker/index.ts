// artifacts Worker: invite-only review pages behind Cloudflare Access.
import { type AccessConfig, AccessError, type Identity, identify } from "./access";
import {
  agentAgreement,
  answerFlags,
  itemFlags,
  ARTIFACT_ID,
  type Definition,
  FILE_NAME,
  documentFileAllowed,
  ITEM_KEY,
  InvalidInput,
  validateAnswer,
  validateDefinition,
  validateItem,
} from "./definition";
import { BRIDGE_VERSION, DOCUMENT_CSP, MAX_DOCUMENT_FILE_BYTES, validFileName, validRequest } from "../sdk/protocol";
import {
  addAnswer,
  allAnswers,
  addComment,
  allComments,
  Conflict,
  currentRound,
  activeFilesPrefix,
  type D1,
  filesPrefix,
  getArtifact,
  getItem,
  itemStatus,
  itemInventory,
  latest,
  listArtifacts,
  listItems,
  newRound,
  startLoad,
  stagedLoad,
  stageItems,
  publishLoad,
  type R2,
  recordExport,
  retiredArtifacts,
  teardown,
  TeardownRefused,
} from "./store";

export type Env = {
  DB: D1;
  FILES: R2;
  TEAM_DOMAIN: string;
  ACCESS_AUD: string;
  ADMINS: string; // comma-separated emails allowed to load, export and tear down
  ALLOWED_DOMAINS: string; // comma-separated email domains
  SERVICE_TOKEN_ADMINS?: string; // optional CSV of explicitly approved Access service client IDs
};

const FILE_TYPES = [
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "application/json",
  "text/html",
  "text/plain",
];
const MAX_FILE_BYTES = 50 * 1024 * 1024;

// Untrusted HTML sources: no scripts, no network, opaque origin.
const HTML_SOURCE_CSP = "sandbox; default-src 'none'; img-src data:; style-src 'unsafe-inline'; frame-ancestors 'self'";

const baseHeaders = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Cache-Control": "private, no-store",
};

class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...baseHeaders, "Content-Type": "application/json" } });

const csv = (s: string) => s.split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);

function accessConfig(env: Env): AccessConfig {
  return { teamDomain: env.TEAM_DOMAIN, aud: env.ACCESS_AUD, allowedDomains: csv(env.ALLOWED_DOMAINS),
    serviceTokens: csv(env.SERVICE_TOKEN_ADMINS ?? "") };
}

const isAdmin = (env: Env, id: Identity) => id.serviceToken
  ? csv(env.SERVICE_TOKEN_ADMINS ?? "").includes(id.serviceToken) : csv(env.ADMINS).includes(id.email);
const expired = (def: Definition, now: number) => !!def.expires_at && Date.parse(def.expires_at) <= now;

async function readJson(req: Request): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    throw new HttpError(400, "body must be JSON");
  }
}

async function requestedExport(req: Request): Promise<number | undefined> {
  if (!req.body) return;
  const body = await readJson(req) as { export_id?: unknown };
  if (!body || typeof body.export_id !== "number" || !Number.isSafeInteger(body.export_id) || body.export_id < 1)
    throw new HttpError(400, "positive export_id required");
  return body.export_id;
}

async function viewable(env: Env, who: Identity, id: string, now: number): Promise<Definition> {
  if (!ARTIFACT_ID.test(id)) throw new HttpError(404, "not found");
  const def = await getArtifact(env.DB, id);
  if (!def) throw new HttpError(404, "not found");
  if (isAdmin(env, who)) return def;
  if (def.allow?.length && !def.allow.includes(who.email)) throw new HttpError(404, "not found");
  if (expired(def, now)) throw new HttpError(410, "this artifact has expired");
  return def;
}

function publicDefinition(def: Definition, admin: boolean): Definition {
  if (admin) return def;
  const { allow: _allow, ...rest } = def;
  return rest;
}

async function route(req: Request, env: Env, who: Identity): Promise<Response> {
  const url = new URL(req.url);
  const documentFile = req.headers.get("X-Artifacts-Document-File") === "1";
  if (documentFile && (url.search || !/^\/api\/a\/[a-z0-9-]+\/files\/[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(url.pathname) ||
      url.pathname.split("/").at(-1)!.includes(".."))) return json({ error: "File request refused", code: "file_refused" }, 403);
  const parts = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
  const method = req.method;
  const nowMs = Date.now();
  const now = new Date(nowMs).toISOString();
  const admin = isAdmin(env, who);

  if (method !== "GET" && method !== "HEAD") {
    // Cross-site writes: a custom header forces a CORS preflight that this Worker never approves.
    if (req.headers.get("X-Artifacts") !== "1") throw new HttpError(403, "missing X-Artifacts header");
    const site = req.headers.get("Sec-Fetch-Site");
    if (site && site !== "same-origin") throw new HttpError(403, "cross-site request");
  }

  if (parts[0] !== "api") throw new HttpError(404, "not found");
  const [, p1, p2, p3, p4, p5, p6, p7] = parts;
  if (who.serviceToken && !["admin", "artifacts", "me"].includes(p1))
    throw new HttpError(403, "service identities may use administration routes only");

  if (method === "GET" && p1 === "me" && parts.length === 2)
    return json({ email: who.email, admin, capabilities: admin ? ["export-binding-v1"] : [] });

  if (method === "GET" && p1 === "artifacts" && parts.length === 2) {
    const rows = await listArtifacts(env.DB);
    const visible = [];
    for (const r of rows) {
      const def = await getArtifact(env.DB, r.id as string);
      if (!def) continue;
      if (admin) visible.push(r);
      else if ((!def.allow?.length || def.allow.includes(who.email)) && !expired(def, nowMs))
        visible.push({ id: r.id, title: r.title, expires_at: r.expires_at, items: r.items });
    }
    return json({ artifacts: visible, ...(admin ? { retired: await retiredArtifacts(env.DB) } : {}) });
  }

  if (p1 === "a" && p2) {
    const def = await viewable(env, who, p2, nowMs);
    if (method === "GET" && parts.length === 3) {
      const items = await listItems(env.DB, def.id, false, false);
      const status = itemStatus(def, items, await allAnswers(env.DB, def.id, true), who.email);
      return json({
        artifact: publicDefinition(def, admin),
        me: { email: who.email, admin },
        items: items.map((it) => ({ key: it.key, title: it.title, subtitle: it.subtitle, flags: it.flags, agents: agentAgreement(def, it) })),
        status,
      });
    }
    if (def.kind === "document" && p3 === "document") {
      const answers = latest(await allAnswers(env.DB, def.id, true));
      const mine = answers.filter((row) => row.email === who.email);
      const unlocked = new Set(mine.map((row) => row.item_key));
      const visibleComments = (await allComments(env.DB, def.id, true))
        .filter((comment) => comment.email === who.email || comment.key === null || unlocked.has(comment.key));
      if (method === "GET" && parts.length === 4) return json({
        me: { email: who.email }, round: await currentRound(env.DB, def.id),
        answers: Object.fromEntries(mine.map((row) => [row.item_key, row.body.fields])),
        keys: (await listItems(env.DB, def.id)).map((item) => ({ key: item.key, label: item.label })),
      });
      if (method === "GET" && p4 === "comments" && parts.length === 5) return json(visibleComments);
      if (method === "GET" && p4 === "tally" && p5 && parts.length === 6) {
        if (!await getItem(env.DB, def.id, p5)) throw new HttpError(404, "item not found");
        if (!unlocked.has(p5)) return json({ locked: "answer first" });
        const rows = answers.filter((row) => row.item_key === p5);
        const counts: Record<string, number> = Object.create(null);
        for (const row of rows) {
          const choice = row.body.choice ?? "(answer)";
          counts[choice] = (counts[choice] ?? 0) + 1;
        }
        return json({ counts, answers: rows.map((row) => ({ id: row.id, email: row.email, created_at: row.created_at, body: row.body.fields })),
          comments: visibleComments.filter((comment) => comment.key === p5) });
      }
      if (method === "POST" && p4 === "comments" && parts.length === 5) {
        const raw = await readJson(req);
        const message = typeof raw === "object" && raw !== null ? { ...raw, version: BRIDGE_VERSION, id: "http", type: "comment" } : null;
        if (!validRequest(message) || message.type !== "comment") throw new HttpError(400, "invalid comment");
        const block = message.anchor.block;
        const item = block ? await getItem(env.DB, def.id, block) : null;
        if (message.key !== undefined && message.key !== item?.key) throw new HttpError(400, "comment key must match its anchor block");
        const id = await addComment(env.DB, def.id, who.email, now, message.anchor, message.text, item?.key ?? null);
        return json({ id, created_at: now }, 201);
      }
      throw new HttpError(404, "not found");
    }
    if (p3 === "items" && p4 && ITEM_KEY.test(p4)) {
      const item = await getItem(env.DB, def.id, p4);
      if (!item) throw new HttpError(404, "item not found");
      if (method === "GET" && parts.length === 5) {
        const mine = latest(await allAnswers(env.DB, def.id, true)).find((r) => r.item_key === item.key && r.email === who.email);
        return json({ item, mine: mine ? { id: mine.id, created_at: mine.created_at, body: mine.body } : null, flags: [...itemFlags(item), ...answerFlags(def, mine?.body)] });
      }
      if (method === "POST" && p5 === "answers" && parts.length === 6) {
        const body = validateAnswer(await readJson(req), def, item);
        const id = await addAnswer(env.DB, def.id, item.key, who.email, now, body);
        return json({ id, email: who.email, created_at: now, body, round: await currentRound(env.DB, def.id, id) }, 201);
      }
    }
    if (method === "GET" && p3 === "files" && p4 && FILE_NAME.test(p4) && parts.length === 5) {
      if ((documentFile && !documentFileAllowed(def, p4)) || (def.kind === "document" && (url.search || !validFileName(p4) ||
          (p4 !== def.entry && !documentFileAllowed(def, p4))))) return json({ error: "File request refused", code: "file_refused" }, 403);
      const obj = await env.FILES.get(await activeFilesPrefix(env.DB, def.id) + p4);
      if (!obj) {
        if (documentFile) return json({ error: "File request refused", code: "file_refused" }, 403);
        throw new HttpError(404, "file not found");
      }
      const type = obj.httpMetadata?.contentType ?? "application/octet-stream";
      const headers: Record<string, string> = { ...baseHeaders, "Content-Type": type, "Content-Disposition": "inline" };
      if (documentFile && (!/^(text\/(?:plain|html)|application\/json)(?:;|$)/i.test(type) || obj.size > MAX_DOCUMENT_FILE_BYTES)) {
        await obj.body.cancel();
        return json({ error: "File request refused", code: "file_refused" }, 403);
      }
      headers["Content-Length"] = String(obj.size);
      if (type.startsWith("text/html")) headers["Content-Security-Policy"] = HTML_SOURCE_CSP;
      if (def.kind === "document" && p4 === def.entry) {
        headers["Content-Type"] = "text/html; charset=utf-8";
        headers["Content-Security-Policy"] = DOCUMENT_CSP;
      }
      return new Response(obj.body, { headers });
    }
    throw new HttpError(404, "not found");
  }

  if (p1 === "admin") {
    if (!admin) throw new HttpError(403, "admin only");
    if (p2 === "a" && p3) {
      if (!ARTIFACT_ID.test(p3)) throw new HttpError(404, "not found");
      if (method === "GET" && p4 === "inventory" && parts.length === 5)
        return json(await itemInventory(env.DB, p3));
      if (method === "POST" && p4 === "loads" && parts.length === 5) {
        const def = validateDefinition(await readJson(req));
        if (def.id !== p3) throw new HttpError(400, "id in path and body differ");
        return json({ load: await startLoad(env.DB, def, who.email, now, url.searchParams.get("revive") === "1") }, 201);
      }
      if (p4 === "loads" && p5 && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(p5)) {
        const load = p5;
        const staged = await stagedLoad(env.DB, p3, load);
        if (method === "PUT" && p6 === "items" && parts.length === 7) {
          const body = (await readJson(req)) as { items?: unknown; start?: unknown };
          if (!Array.isArray(body?.items)) throw new HttpError(400, "items array required");
          if (body.start !== undefined && (typeof body.start !== "number" || !Number.isSafeInteger(body.start) || body.start < 0))
            throw new HttpError(400, "start must be a nonnegative integer");
          const definition = JSON.parse(staged.definition) as Definition;
          const items = body.items.map((it) => validateItem(it, definition));
          return json({ ok: true, items: await stageItems(env.DB, p3, load, items, body.start as number | undefined) });
        }
        if (method === "PUT" && p6 === "files" && p7 && FILE_NAME.test(p7) && parts.length === 8) {
          const type = (req.headers.get("Content-Type") ?? "").split(";")[0].trim().toLowerCase();
          if (!FILE_TYPES.includes(type)) throw new HttpError(415, `content type must be one of ${FILE_TYPES.join(", ")}`);
          const bytes = await req.arrayBuffer();
          if (bytes.byteLength > MAX_FILE_BYTES) throw new HttpError(413, "file too large");
          await env.FILES.put(filesPrefix(p3, staged.incarnation, load) + p7, bytes, { httpMetadata: { contentType: type } });
          return json({ ok: true, file: p7, bytes: bytes.byteLength });
        }
        if (method === "POST" && p6 === "publish" && parts.length === 7) {
          const body = (await readJson(req)) as { items?: unknown; keys?: unknown; base?: unknown };
          if (typeof body?.items !== "number" || !Number.isSafeInteger(body.items) || body.items < 0)
            throw new HttpError(400, "items must be a nonnegative integer");
          let delta: { keys: string[]; base: string } | undefined;
          if (body.keys !== undefined || body.base !== undefined) {
            if (!Array.isArray(body.keys) || body.keys.length !== body.items ||
                !body.keys.every((key): key is string => typeof key === "string" && ITEM_KEY.test(key)) ||
                new Set(body.keys).size !== body.keys.length || typeof body.base !== "string")
              throw new HttpError(400, "unique membership keys and publication base required");
            delta = { keys: body.keys, base: body.base };
          }
          return json(await publishLoad(env.DB, env.FILES, p3, load, body.items, now, delta));
        }
      }
      const def = await getArtifact(env.DB, p3);
      if (!def) throw new HttpError(404, "not found");
      if (method === "POST" && p4 === "rounds" && parts.length === 5) {
        const exportId = await requestedExport(req);
        return json({ artifact_id: def.id, round: await newRound(env.DB, def.id, who.email, now, exportId) }, 201);
      }
      if (method === "POST" && p4 === "exports" && parts.length === 5) {
        const answers = await allAnswers(env.DB, def.id);
        const comments = await allComments(env.DB, def.id);
        const record = await recordExport(env.DB, def.id, who.email, now, answers, comments);
        const items = await listItems(env.DB, def.id, true);
        const byKey = new Map(items.map((item) => [item.key, item]));
        return json({ artifact: def, items, answers, comments, current_round: await currentRound(env.DB, def.id),
          flags: Object.fromEntries(answers.map((answer) => [answer.id, [...itemFlags(byKey.get(answer.item_key)), ...answerFlags(def, answer.body)]])), export: record });
      }
      if (method === "DELETE" && parts.length === 4)
        return json(await teardown(env.DB, env.FILES, def.id, who.email, now, await requestedExport(req)));
    }
  }
  throw new HttpError(404, "not found");
}

export async function handle(req: Request, env: Env, access: AccessConfig = accessConfig(env)): Promise<Response> {
  let who: Identity;
  try {
    who = await identify(req, access);
  } catch (e) {
    if (e instanceof AccessError) return json({ error: "unauthenticated" }, 401);
    throw e;
  }
  try {
    return await route(req, env, who);
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.message }, e.status);
    if (e instanceof InvalidInput) return json({ error: e.message }, 400);
    if (e instanceof TeardownRefused || e instanceof Conflict) return json({ error: e.message }, 409);
    // Do not serialize arbitrary thrown objects: custom properties can contain private request data.
    console.error("artifacts request failed", e instanceof Error ? { message: e.message, stack: e.stack } : { message: "Non-Error exception" });
    return json({ error: "internal error" }, 500);
  }
}
