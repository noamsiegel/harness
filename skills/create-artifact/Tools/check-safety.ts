#!/usr/bin/env bun
// Each mutation must break a passing safety check. Isolated copies never touch the working tree.
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const source = import.meta.dir;
const mutations: [string, string, string][] = [
  ["app/worker/access.ts", "if (!auds.includes(cfg.aud))", "if (false)"],
  ["app/worker/access.ts", "if (!ok) throw", "if (false) throw"],
  ["app/worker/access.ts", "if (claims.iss !== cfg.teamDomain)", "if (false)"],
  ["app/worker/access.ts", "claims.exp <= now) throw", "false) throw"],
  ["app/worker/access.ts", "if (!cfg.allowedDomains.includes(domain))", "if (false)"],
  ["app/worker/access.ts", "if (header && header.toLowerCase() !== id.email)", "if (false)"],
  ["app/worker/access.ts", 'if (header.alg !== "RS256")', "if (false)"],
  ["app/worker/definition.ts", 'if (!Object.hasOwn(schema.properties, key))', "if (false)"],
  ["app/worker/definition.ts", 'if (schema.required?.includes(key))', "if (false)"],
  ["app/worker/definition.ts", 'if (!types.includes("null"))', "if (false)"],
  ["app/worker/definition.ts", 'property.format === "date" &&', "false &&"],
  ["app/worker/definition.ts", 'types.includes("integer") && !Number.isInteger(v)', "false"],
  ["app/worker/definition.ts", "property.enum && !property.enum.includes(v as string | number | null)", "false"],
  ["app/worker/definition.ts", "if (first) fail", "if (false) fail"],
  ["app/worker/access.ts", "if (!email) throw", "if (false) throw"],
  ["app/worker/definition.ts", 'onlyKeys(raw, ["choice", "fields"], "answer");', ""],
  ["app/worker/index.ts", "addAnswer(env.DB, def.id, item.key, who.email,", 'addAnswer(env.DB, def.id, item.key, "admin@example.com",'],
  ["app/worker/store.ts", "AND e.max_answer_id >= (SELECT COALESCE(MAX(id), 0) FROM answers WHERE artifact_id = ?)", "AND ? IS NOT NULL"],
  ["app/worker/store.ts", "if (res.meta.changes !== 1) throw new TeardownRefused", "if (false) throw new TeardownRefused"],
  ["app/worker/store.ts", "WHERE NOT EXISTS (SELECT 1 FROM teardowns WHERE artifact_id = ?)", "WHERE ? IS NOT NULL"],
  ["app/worker/store.ts", "if (!prev || r.id > prev.id)", "if (!prev || r.id < prev.id)"],
  ["app/worker/store.ts", 'deleteFiles(r2, `${root}files/`)', 'deleteFiles(r2, "a/")'],
  ["app/worker/store.ts", "if (gone && !revive) throw", "if (false) throw"],
  ["app/worker/store.ts", "AND a.id > (SELECT COALESCE(MAX(start_after_answer_id), 0)", "AND a.id >= (SELECT COALESCE(MAX(start_after_answer_id), 0)"],
  ["app/worker/store.ts", 'db.prepare("DELETE FROM teardowns WHERE artifact_id = ?").bind(id)', 'db.prepare("DELETE FROM teardowns WHERE artifact_id = ? AND 0").bind(id)'],
  ["app/worker/definition.ts", String.raw`/-(?:\d{8}[a-z]?|v\d+|r\d+|round\d+)$/`, "/never-matches^/"],
  ["lib/export-map.ts", "row.round === bundle.current_round", "true"],
  ["app/worker/store.ts", "AND (SELECT COUNT(*) FROM teardown_history WHERE artifact_id = ?) = ?\").bind(artifactId, artifactId, generation)", "AND ? IS NOT NULL AND ? IS NOT NULL\").bind(artifactId, artifactId, generation)"],
  ["app/worker/store.ts", "AND e.max_answer_id >= (SELECT COALESCE(MAX(id), 0) FROM answers WHERE artifact_id = ?)\n           AND", "AND ? IS NOT NULL\n           AND"],
  ["artifacts.ts", "&& EPHEMERAL_ARTIFACT_ID.test(def.id)", "&& false"],
  ["app/worker/schema.sql", "SELECT RAISE(ABORT, 'answers are append-only');", "SELECT 1;"],
  ["app/worker/schema.sql", "SELECT RAISE(ABORT, 'answers are deleted only by teardown');", "SELECT 1;"],
  ["app/worker/index.ts", 'if (req.headers.get("X-Artifacts") !== "1")', "if (false)"],
  ["app/worker/index.ts", 'if (site && site !== "same-origin")', "if (false)"],
  ["app/worker/index.ts", "if (def.allow?.length && !def.allow.includes(who.email))", "if (false)"],
  ["app/worker/index.ts", "if (expired(def, now))", "if (false)"],
  ["app/worker/index.ts", 'if (!admin) throw new HttpError(403, "admin only");', ""],
  ["app/worker/index.ts", 'headers["Content-Security-Policy"] = HTML_SOURCE_CSP;', ""],
  ["app/worker/index.ts", "if (!FILE_TYPES.includes(type))", "if (false)"],
  ["lib/export-map.ts", "if (!ROOTS.includes(root))", "if (false)"],
  ["app/worker/definition.ts", "controlling === condition.equals", "true"],
  ["app/worker/definition.ts", "enum: [...(options?.values ?? [])", "enum: [...(property.enum ?? [])"],
  ["app/worker/definition.ts", "if (!field.missing_flags) return flags;", "return flags;"],
  ["app/worker/definition.ts", 'if (!counter) fail', 'if (false) fail'],
  ["app/worker/definition.ts", '!counter.enum?.includes(condition.equals as string | number | null)', 'false'],
  ["app/worker/definition.ts", 'if (seen.has(signature)) fail', 'if (false) fail'],
  ["app/worker/definition.ts", 'row.values.some((value) => !properties[key].enum!.includes(value as string | number | null))', 'false'],
  ["lib/export-map.ts", 'flags: [...itemFlags(item), ...answerFlags(bundle.artifact, r.body)]', 'flags: []'],
  ["app/worker/index.ts", 'flags: [...itemFlags(item), ...answerFlags(def, mine?.body)]', 'flags: []'],
  ["app/worker/definition.ts", "value[key] === undefined || value[key] === null) errors[path(key)]", "false) errors[path(key)]"],
  ["app/worker/definition.ts", "if (excluded.includes(value[key] as string | number | null))", "if (false)"],
  ["app/worker/definition.ts", "...(rule?.required ?? [])", "...[]"],
  ["app/worker/definition.ts", '|| !paths.length || malformed ? null', '|| !paths.length ? null'],
  ["app/worker/definition.ts", 'item?.flags?.gold_error ?', 'false ?'],
  ["app/worker/store.ts", 'const ON_PAGE = "position >= 0";', 'const ON_PAGE = "position >= -1";'],
  ["app/worker/store.ts", '"UPDATE items SET position = -1 WHERE artifact_id = ? AND position >= 0 AND key NOT IN', '"UPDATE items SET position = position WHERE artifact_id = ? AND position >= 0 AND key NOT IN'],
  ["app/worker/index.ts", 'listItems(env.DB, def.id, true)', 'listItems(env.DB, def.id)'],
  ["app/src/lib/answer-values.ts", '(!field.value_rules || rule?.required.includes(property))', 'true'],
  ["app/src/lib/answer-values.ts", "agentAgreement(def, item).agree !== true", "false"],
  ["app/src/lib/answer-values.ts", "if (value === undefined) return null;", "if (false) return null;"],
  ["app/src/lib/answer-values.ts", "if (Object.keys(parsed.errors).length) return null;", "if (false) return null;"],
  ["app/src/components/queue.tsx", 'answered.has(item.key) === (filter === "answered")', 'answered.has(item.key) !== (filter === "answered")'],
  ["app/src/components/answer-form.tsx", "collapsed.length > 0 && nonemptyAgreement", "collapsed.length > 0"],
  ["app/src/components/answer-form.tsx", "!openSource || record.citation?.file !== openSource", "true"],
  ["app/src/components/source-viewer.tsx", "primarySources.length > 0 && src && sources.length !== 1", "primarySources.length > 0 && src"],
  ["app/src/components/source-viewer.tsx", "notice && typeof entry.notice_id", "typeof entry.notice_id"],
  ["app/worker/definition.ts", 'if (path === "rationale") return option.note;', 'if (false) return option.note;'],
  ["app/src/lib/answer-values.ts", "validateAnswer({ choice, fields: parsed.fields }, def, item);", ""],
  ["app/src/components/queue.tsx", 'if (filter === "gold_error") return items.filter((item) => item.flags?.gold_error);', 'if (filter === "gold_error") return items;'],
  ["reload-check.ts", "same(snapshot.raw.answers, seeded,", "same(seeded, seeded,"],
  ["reload-check.ts", "same(snapshot.raw.flags, Object.fromEntries", "same(Object.fromEntries(seeded.map((answer) => [answer.id, flags[answer.item_key]])), Object.fromEntries"],
  ["reload-check.ts", "same(view?.mine, { id:", "same({ id: answer.id, created_at: answer.created_at, body: answer.body }, { id:"],
  ["reload-check.ts", 'same(Object.hasOwn(row, "flags") ? row.flags : [], flags[answer.item_key],', "same(flags[answer.item_key], flags[answer.item_key],"],
  ["reload-check.ts", "same(row.on_page, item.on_page,", "same(item.on_page, item.on_page,"],
  ["reload-check.ts", "same(after.mapped.map((row) => withoutAnnotations(row as Record<string, unknown>)), before.mapped.map", "same(before.mapped.map((row) => withoutAnnotations(row as Record<string, unknown>)), before.mapped.map"],
  ["app/worker/definition.ts", "if (!dataDisplayRule(def, path)) fail(", "if (false) fail("],
  ["app/worker/definition.ts", 'if (rule.display !== "hidden" && (typeof rule.label !== "string" || !rule.label.trim())) fail(', "if (false) fail("],
  ["app/worker/definition.ts", "invalid = true;", "invalid = false;"],
  ["app/worker/definition.ts", "item?.flags?.invalid_vote ?", "false ?"],
  ["lib/export-map.ts", "item.flags?.invalid_vote ||", ""],
  ...(["uuid", "hex-hash", "snake-case", "iso-timestamp"] as const).map((kind): [string, string, string] => [
    "app/scripts/visible-noise.ts", "add(kind, match[0], match.index);", `if (kind !== "${kind}") add(kind, match[0], match.index);`,
  ]),
  ["app/scripts/visible-noise.ts", 'add("raw-cents", match[0], match.index);', ""],
  ["app/scripts/visible-noise.ts", 'if (!cents.has(Number(match[0].replaceAll(",", ""))) && !labelled) continue;', "if (!labelled) continue;"],
  ["app/scripts/visible-noise.ts", 'if (displayedUnit === "USD") return findings.sort', "if (false) return findings.sort"],
  ["app/scripts/visible-noise.ts", 'if (displayedUnit === "keyboard" || displayedUnit === "page" || displayedUnit === "count") return findings.sort', "if (false) return findings.sort"],
  ["app/scripts/visible-noise.ts", "if (!labelled && (", "if (false && ("],
  ["app/scripts/shots.ts", "report.issues.push(...noise.issues);", ""],
  ["app/scripts/shots.ts", "report.pass &&= noise.pass;", ""],
  ["artifacts.ts", 'if (!definition.equals(readFileSync(join(dir, "artifact.json"))))', "if (false)"],
  ["artifacts.ts", "if (duplicates.size) die(", "if (false) die("],
  ["artifacts.ts", "if (conflicts.size) die(", "if (false) die("],
  ["app/worker/store.ts", 'if (!delta && count!.n !== expected)', 'expected = count!.n; if (!delta && count!.n !== expected)'],
  ["app/worker/store.ts", 'AND (SELECT COUNT(*) FROM staged_items WHERE artifact_id = ? AND load = ?) = ?', 'AND ? IS NOT NULL AND ? IS NOT NULL AND ? IS NOT NULL'],
  ["app/worker/store.ts", 'return filesPrefix(id, generation, row?.load ?? "");', 'return filesPrefix(id, generation);'],
  ["app/worker/store.ts", 'ORDER BY published_at DESC, rowid DESC LIMIT 1', 'ORDER BY published_at DESC, rowid ASC LIMIT 1'],
  ["app/worker/store.ts", 'published_at = MAX(?, COALESCE(', 'published_at = COALESCE(?, COALESCE('],
  ["app/worker/store.ts", 'if (missing.size) throw new Conflict(', 'if (false) throw new Conflict('],
  ["app/worker/store.ts", '} while (cursor);', '} while (false);'],
  ["app/worker/index.ts", 'if (!unlocked.has(p5)) return json({ locked: "answer first" });', ""],
  ["app/worker/index.ts", 'comment.email === who.email || comment.key === null || unlocked.has(comment.key)', "true"],
  ["app/worker/store.ts", 'const locked = def.kind === "document" && !answers.some((r) => r.email === email);', "const locked = false;"],
  ["app/worker/definition.ts", 'if (["email", "identity", "me", "user", "admin"].some((key) => Object.hasOwn(raw, key)))', "if (false)"],
  ["app/worker/definition.ts", 'if (item.choices && (typeof raw.choice !== "string" || !item.choices.includes(raw.choice)))', "if (false)"],
  ["app/worker/definition.ts", 'if (Object.keys(errors).length) fail(JSON.stringify(errors));', ""],
  ["app/worker/index.ts", 'addComment(env.DB, def.id, who.email,', 'addComment(env.DB, def.id, "admin@example.com",'],
  ["app/worker/schema.sql", "SELECT RAISE(ABORT, 'comments are append-only');", "SELECT 1;"],
  ["app/worker/schema.sql", "SELECT RAISE(ABORT, 'comments are deleted only by teardown');", "SELECT 1;"],
  ["app/worker/store.ts", 'AND c.id > COALESCE((SELECT max_comment_id FROM comment_exports WHERE export_id = e.id), 0)', "AND 0"],
  ["app/worker/store.ts", 'AND round = (SELECT COALESCE(MAX(round), 1) FROM rounds WHERE artifact_id = ?)', "AND ? IS NOT NULL"],
  ["app/worker/store.ts", 'DELETE FROM comments WHERE artifact_id = ?', "DELETE FROM comments WHERE 0 AND artifact_id = ?"],
  ["app/worker/index.ts", 'headers["Content-Security-Policy"] = DOCUMENT_CSP;', ""],
  ["app/worker/store.ts", 'if (definition.kind === "document") missing.add(definition.entry!);', ""],
  ["app/sdk/protocol.ts", 'event.source === frame &&', ""],
  ["app/sdk/protocol.ts", 'event.origin === "null" &&', ""],
  ["app/sdk/protocol.ts", 'v.version !== BRIDGE_VERSION', "false"],
  ["app/src/lib/document-bridge.ts", '...appearance()', 'theme: "light", textSize: 14'],
  ["app/sdk/document.ts", 'event.source !== window.parent ||', ""],
  ["app/sdk/document.ts", 'event.origin !== this.hostOrigin ||', ""],
  ["app/sdk/document.ts", 'document.documentElement.style.fontSize = `${appearance.textSize}px`;', ""],
  ["artifacts.ts", 'if (commentsOut) writePrivate(commentsOut,', 'if (false) writePrivate(commentsOut,'],
  ["artifacts.ts", ' || (bundle.comments?.length ?? 0) > 0', ""],
  ["app/worker/store.ts", 'AND NOT EXISTS (SELECT 1 FROM comments c WHERE c.artifact_id = e.artifact_id\n             AND c.id > COALESCE((SELECT max_comment_id FROM comment_exports WHERE export_id = e.id), 0))', 'AND 1'],
  ["app/sdk/protocol.ts", 'export const DOCUMENT_SANDBOX = "allow-scripts"', 'export const DOCUMENT_SANDBOX = "allow-scripts allow-popups"'],
  ["app/public/_headers", "frame-src 'self' blob:", "frame-src * blob:"],
  ["app/src/lib/decision-list.ts", 'draft.comment !== (saved?.comment ?? "")', "false"],
  ["app/src/lib/decision-list.ts", 'draft.option !== (saved?.option ?? "")', "false"],
  ["app/src/lib/decision-list.ts", 'record.reason ? ` (${record.reason})` : ""', '""'],
  ["app/src/lib/decision-list.ts", 'if (blocked ||', 'if (false ||'],
  ["app/src/lib/decision-list.ts", 'event.repeat ||', 'false ||'],
  ["app/src/lib/decision-list.ts", 'event.isComposing ||', 'false ||'],
  ["app/src/lib/decision-list.ts", 'event.metaKey ||', 'false ||'],
  ["app/src/lib/decision-list.ts", 'event.ctrlKey ||', 'false ||'],
  ["app/src/lib/decision-list.ts", 'event.altKey ||', 'false ||'],
  ["app/src/lib/decision-list.ts", 'event.shiftKey)', 'false)'],
];
const evidenceMutations: [string, string, string][] = [
  ["app/worker/definition.ts", 'url.protocol !== "https:"', "false"],
  ["app/worker/definition.ts", '!Number.isSafeInteger(citation.page)', "false"],
  ["app/worker/definition.ts", 'Number(citation.page) < 1', "false"],
  ["app/worker/definition.ts", 'source.file === citation.file', "true"],
  ["app/worker/definition.ts", '(property.enum as unknown[]).includes(choice.value)', "true"],
  ["app/worker/definition.ts", 'choices.length !== property.enum.length', "false"],
  ["app/src/components/answer-form.tsx", 'aria-pressed={current === choice.value}', 'aria-pressed={false}'],
  ["app/src/components/answer-form.tsx", 'variant={choice.status}', 'variant="outline"'],
  ["app/worker/definition.ts", 'typeof badge !== "string"', "false"],
  ["app/worker/definition.ts", 'badge.some(value => typeof value !== "string")', "false"],
  ["app/worker/definition.ts", 'typeof subject !== "string"', "false"],
  ["app/worker/definition.ts", 'typeof f.preview !== "boolean"', "false"],
  ["app/scripts/shots.ts", 'ratio >= referenceRatio * 0.25', "true"],
  ["app/scripts/shots.ts", 'ratio <= referenceRatio * 4', "true"],
];
const d1Mutations: [string, string, string][] = [
  ["artifacts.ts", "const ROWS_PER_KEY = 6;", "const ROWS_PER_KEY = 1;"],
  ["artifacts.ts", "if (estimatedRows > budget)", "if (false)"],
  ["artifacts.ts", 'allowWrites === undefined ? 20_000 : Number(allowWrites)', "20_000"],
  ["artifacts.ts", "hashes.get(item.key) === sha256(JSON.stringify(item))", "false"],
  ["artifacts.ts", "start: changed[i].position", "start: 0"],
  ["app/worker/store.ts", "WHERE items.position != excluded.position OR items.body != excluded.body", "WHERE 1"],
  ["app/worker/store.ts", "position != CAST(member.key AS INTEGER)", "0"],
  ["app/worker/store.ts", "WHERE artifact_id = ? AND position >= 0\n        AND key NOT IN", "WHERE artifact_id = ? AND 0\n        AND key NOT IN"],
  ["app/worker/store.ts", "(? IS NULL OR ${PUBLICATION} = ?)", "(? IS NULL OR ${PUBLICATION} = ? OR 1)"],
  ["app/worker/store.ts", "FROM items WHERE artifact_id = ? AND ? IS NOT NULL", "FROM items WHERE artifact_id = ? AND ? IS NULL"],
  ["app/worker/store.ts", "for (const row of unchanged.results) validateItem(JSON.parse(row.body), definition);", ""],
  ["app/sdk/document.ts", "part.length === rowsPerChunk", "false"],
  ["app/sdk/document.ts", "size + added > 20_000", "false"],
  ["app/sdk/document.ts", "encoded.length + '{\"rows\":[]}'.length > 20_000", "false"],
  ["app/sdk/document.ts", "Number(a.slice(prefix.length + 1)) - Number(b.slice(prefix.length + 1))", "a.localeCompare(b)"],
  ["app/sdk/document.ts", "return { ...current, ...saved };", "return { ...saved, ...current };"],
  ["app/sdk/document.ts", "!Number.isSafeInteger(rowsPerChunk) || rowsPerChunk < 1", "false"],
  ["app/sdk/document.ts", '!/^[A-Za-z0-9._:-]{1,180}$/.test(prefix)', "false"],
  ["document-starter/scripts/target.ts", "/../../app/dev/app.json", "/../../app/dev/missing.json"],
  ["app/dev/port.ts", "? DEV_URL : url", "? url : url"],
];
const fileMutations: [string, string, string][] = [
  ["app/sdk/protocol.ts", '&& !name.includes("..")', ""],
  ["app/sdk/protocol.ts", 'keys(v, [...base, "name"]) && validFileName(v.name)', "true"],
  ["app/worker/definition.ts", 'if (def.kind !== "document" ||', 'if (name === def.entry) return true;\n  if (def.kind !== "document" ||'],
  ["app/worker/definition.ts", '!Object.hasOwn(def.files, name)', "false"],
  ["app/worker/definition.ts", 'file.private !== true', "true"],
  ["app/worker/definition.ts", 'file.server_only !== true', "true"],
  ["app/worker/definition.ts", 'if (name === raw.entry)', "if (false)"],
  ["app/worker/definition.ts", 'typeof value !== "boolean"', "false"],
  ["app/src/lib/document-bridge.ts", 'files.get(request.name)', "undefined"],
  ["app/src/lib/document-bridge.ts", 'files.size >= 32', "false"],
  ["app/src/lib/document-bridge.ts", 'code: "file_refused", error: "File request refused"', 'code: "file_refused", error: String(error)'],
  ["app/src/lib/api.ts", 'if (!documentFileAllowed(artifact, name))', "if (false)"],
  ["app/src/lib/api.ts", 'api.fileUrl(artifact.id, name)', 'api.fileUrl("other-artifact", name)'],
  ["app/src/lib/api.ts", 'credentials: "same-origin", redirect: "error"', 'credentials: "omit", redirect: "follow"'],
  ["app/src/lib/api.ts", 'if (!res.ok || !/', "if (false || !/"],
  ["app/src/lib/api.ts", '!/^(text\\/(?:plain|html)|application\\/json)(?:;|$)/i.test(res.headers.get("Content-Type") ?? "")', "false"],
  ["app/src/lib/api.ts", 'Number(res.headers.get("Content-Length")) > MAX_DOCUMENT_FILE_BYTES', "false"],
  ["app/src/lib/api.ts", 'size > MAX_DOCUMENT_FILE_BYTES', "false"],
  ["app/src/lib/api.ts", '{ fatal: true }', "{ fatal: false }"],
  ["app/src/lib/api.ts", '/[\\u0000-\\u0008\\u000b\\u000c\\u000e-\\u001f]/.test(text)', "false"],
  ["app/sdk/document.ts", 'if (!validFileName(name))', "if (false)"],
  ["app/sdk/document.ts", 'new ArtifactFileRefused() : new Error', 'new Error("refused") : new Error'],
  ["app/worker/index.ts", 'documentFile && (url.search ||', "false && (url.search ||"],
  ["app/worker/index.ts", 'documentFile && !documentFileAllowed(def, p4)', "false"],
  ["app/worker/index.ts", 'obj.size > MAX_DOCUMENT_FILE_BYTES', "false"],
  ["app/worker/index.ts", '!/^(text\\/(?:plain|html)|application\\/json)(?:;|$)/i.test(type)', "false"],
  ["app/worker/store.ts", 'for (const name of Object.keys(definition.files ?? {})) missing.add(name);', ""],
  ["artifacts.ts", '...Object.keys(def.files ?? {})', ""],
  ["artifacts.ts", 'for (const name of Object.keys(def.files ?? {}))', "for (const name of [])"],
  ["artifacts.ts", 'json: "application/json",', ""],
];
if (process.argv.includes('--help')) {
  console.log('Usage: bun check-safety.ts [--answer-persistence | --local-targets | --document-files | --d1-writes | --evidence-first]');
  process.exit(0);
}
const localOnly = process.argv.includes('--local-targets');
const localMutations: [string, string, string][] = [
  ['app/dev/port.ts', '!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)', 'false'],
  ['app/dev/port.ts', 'url.protocol !== "http:"', 'false'],
  ['app/dev/port.ts', 'url.username || url.password', 'false'],
  ['artifacts.ts', 'requireLocalUrl(configUrl(p, cfg.url))', 'configUrl(p, cfg.url)'],
];
const answersOnly = process.argv.includes("--answer-persistence");
const answerMutations: [string, string, string][] = [
  ["artifacts.ts", "validateTemplate(template);", ""],
  ["lib/export-map.ts", "if (!validate && v !== null && v !== undefined)", "if (v !== null && v !== undefined)"],
  ["artifacts.ts", "writePrivate(rawOut, JSON.stringify(bundle, null, 2));", "if (raw) writePrivate(rawOut, JSON.stringify(bundle, null, 2));"],
  ["artifacts.ts", "return join(realpathSync(directory), ...suffix);", "return resolve(path);"],
  ["artifacts.ts", 'descriptor = openSync(temp, "wx", 0o600);', 'descriptor = openSync(path, "w", 0o600);'],
  ["artifacts.ts", "fsyncSync(descriptor);", ""],
  ["artifacts.ts", 'descriptor = openSync(directory, "r");\n    fsyncSync(descriptor);', 'descriptor = openSync(directory, "r");'],
  ["artifacts.ts", 'openSync(temp, "wx", 0o600)', 'openSync(temp, "wx", 0o644)'],
  ["artifacts.ts", 'const exported = await backup(cfg, arg, "before-teardown");', 'const exported = { export: { id: 1 } };'],
  ["app/src/routes/review.tsx", "if (activeKey.current === current) {", "if (true) {"],
  ["app/src/routes/review.tsx", "if (activeKey.current !== current) return;", ""],
  ["app/src/routes/review.tsx", "draft ? draft.chosen :", "draft?.chosen ??"],
  ["app/src/routes/review.tsx", "const move = (delta: number) => {\n    if (saving) return;", "const move = (delta: number) => {"],
  ["app/src/routes/review.tsx", "n: () => {\n      if (saving) return;", "n: () => {"],
];
const filesOnly = process.argv.includes("--document-files");
const fileTests = ["test/document-bridge.test.ts", "test/document-cli.test.ts", "test/worker.test.ts", "test/merge.test.ts"];
const d1Only = process.argv.includes("--d1-writes");
const evidenceOnly = process.argv.includes("--evidence-first");
const d1Tests = ["test/d1-writes.test.ts", "test/answer-chunks.test.ts", "test/document-target.test.ts"];
const evidenceTests = ["test/schema-form.test.ts", "test/evidence.test.ts", "test/layout-classes.test.ts", "test/raw-jsx.test.ts"];
const selectedMutations = answersOnly ? answerMutations : localOnly ? localMutations : filesOnly ? fileMutations : evidenceOnly ? evidenceMutations : d1Only ? d1Mutations : [...mutations, ...evidenceMutations, ...d1Mutations, ...fileMutations];
const tests = answersOnly ? ["test/document-cli.test.ts", "test/export-map.test.ts"] : localOnly ? ["test/document-target.test.ts"] : filesOnly ? fileTests : evidenceOnly ? evidenceTests : ["test/decision-list.test.ts", "test/access.test.ts", "test/worker.test.ts", "test/export-map.test.ts", "test/schema-form.test.ts", "test/ledger-context.test.ts", "test/reload-check.test.ts", "test/display-contract.test.ts", "test/visible-noise.test.ts", "test/merge.test.ts", "test/teardown-guard.test.ts", "test/document-bridge.test.ts", "test/document-cli.test.ts", ...d1Tests];
const run = (cwd: string, paths = tests) => Bun.spawnSync(["bun", "test", ...paths], { cwd, stdout: "pipe", stderr: "pipe" });
const runBrowser = (cwd: string) => Bun.spawnSync(["bunx", "--no-install", "playwright", "test", "--config", "scripts/playwright.config.ts",
  ...(answersOnly ? ["review-loop.pw.ts", "-g", "form answer ownership"] : ["document-security.pw.ts"])], {
  cwd: join(cwd, "app"), stdout: "pipe", stderr: "pipe",
});
const baseline = run(source, d1Only ? d1Tests : tests);
if (baseline.exitCode !== 0) throw new Error(`Safety baseline failed:\n${baseline.stderr.toString()}${baseline.stdout.toString()}`);
if (answersOnly || (!localOnly && !d1Only && !evidenceOnly && !filesOnly)) {
  const browserBaseline = runBrowser(source);
  if (browserBaseline.exitCode !== 0) throw new Error(`Browser safety baseline failed:\n${browserBaseline.stderr.toString()}${browserBaseline.stdout.toString()}`);
}
let survived = 0;
for (const [file, from, to] of selectedMutations) {
  const dir = mkdtempSync(join(tmpdir(), "artifacts-mut-"));
  try {
    cpSync(source, dir, { recursive: true, filter: (path) => !/\/(dist|node_modules|\.wrangler)(\/|$)/.test(path) });
    symlinkSync(join(source, "app/node_modules"), join(dir, "app/node_modules"), "dir");
    const path = join(dir, file);
    const text = readFileSync(path, "utf8");
    if (!text.includes(from)) throw new Error(`Mutation anchor missing: ${file}: ${from}`);
    writeFileSync(path, text.replace(from, to));
    // Exercise the producing module's narrow seam first. Fall back to every safety test if it survives.
    const targeted = answersOnly || localOnly ? tests : filesOnly ? fileTests : d1Mutations.some(mutation => mutation[0] === file && mutation[1] === from) ? d1Tests :
      file === "app/worker/access.ts" ? ["test/access.test.ts"] :
      file === "app/src/lib/decision-list.ts" ? ["test/decision-list.test.ts"] :
      file === "app/worker/definition.ts" ? ["test/worker.test.ts", "test/schema-form.test.ts", "test/document-bridge.test.ts"] :
      file.startsWith("app/worker/") ? ["test/worker.test.ts"] :
      file.startsWith("app/sdk/") || file === "app/src/lib/document-bridge.ts" ? ["test/document-bridge.test.ts"] :
      file === "artifacts.ts" ? ["test/merge.test.ts", "test/teardown-guard.test.ts", "test/document-cli.test.ts"] :
      file === "reload-check.ts" ? ["test/reload-check.test.ts"] : tests;
    const browserMutation = file === "app/src/routes/review.tsx" || file === "app/public/_headers" || from.startsWith("export const DOCUMENT_SANDBOX");
    let result = browserMutation ? runBrowser(dir) : run(dir, targeted);
    if (!d1Only && !browserMutation && result.exitCode === 0 && targeted !== tests) result = run(dir);
    const killed = result.exitCode !== 0;
    const output = result.stderr.toString() + result.stdout.toString();
    if (answersOnly && killed && (!/expect\(|Expected(?::| pattern:)/.test(output) || /Cannot find module|SyntaxError/.test(output)))
      throw new Error(`Answer mutation failed outside a regression assertion:\n${output}`);
    if (!answersOnly && browserMutation && killed && !result.stdout.toString().includes("No fabricated answer may leave the document origin"))
      throw new Error(`Browser mutation failed outside the egress assertion:\n${output}`);
    if (!killed) survived++;
    console.log(`${killed ? "killed" : "SURVIVED"} ${file}: ${from.slice(0, 70)}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const count = selectedMutations.length;
console.log(`${count - survived}/${count} killed`);
process.exitCode = survived ? 1 : 0;
