import { expect, test } from "bun:test";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const tools = join(import.meta.dir, "..");
const cases = [
  { name: "design approval", file: "artifacts.ts", pattern: "design approval binds", edits: [
    ['(revive || !previous || previous.pending || previous.digest !== digest)', '(false)'],
    ['cfg.target && !live && approved !== digest', 'false'],
  ] },
  { name: "definition bytes", file: "artifacts.ts", pattern: "design approval binds", edits: [['Buffer.from(def.id), definition', 'Buffer.from(def.id), Buffer.from("")']] },
  { name: "entry bytes", file: "artifacts.ts", pattern: "design approval binds", edits: [['Buffer.from(def.entry!), entry', 'Buffer.from(def.entry!), Buffer.from("")']] },
  { name: "target binding", file: "artifacts.ts", pattern: "design approval binds", edits: [['Buffer.from(cfg.url)', 'Buffer.from("")']] },
  { name: "new-page audience", file: "artifacts.ts", pattern: "new deployed pages require", edits: [['cfg.target && !live && !def.allow?.length', 'false']] },
  { name: "cross-process state lock", file: "artifacts.ts", pattern: "concurrent target operations", edits: [['if (!cfg.target) return operation();', 'if (true) return operation();']] },
  { name: "audience narrowing", file: "artifacts.ts", pattern: "cannot widen access", edits: [['if (before?.length &&', 'if (false &&']] },
  { name: "coverage hash", file: "artifacts.ts", pattern: "export coverage and private", edits: [['record.sha256 !== sha256(JSON.stringify(covered))', 'false']] },
  { name: "durable backup", file: "artifacts.ts", pattern: "design approval binds", edits: [[
    'writePrivate(path, JSON.stringify(bundle));\n  verifyBundle(JSON.parse(readFileSync(path, "utf8")), id);', ''
  ]] },
  { name: "history comparison", file: "artifacts.ts", pattern: "post-load comment failure", edits: [['fingerprint(before) !== fingerprint(await backup(cfg, def.id, "after-load"))', 'false']] },
  { name: "pending block", file: "artifacts.ts", pattern: "post-load answer failure", edits: [['previous.pending || ', '']] },
  { name: "publication confirmation", file: "artifacts.ts", pattern: "post-load unconfirmed failure", edits: [['if (cfg.target && (!isObject(published)', 'if (false && (!isObject(published)']] },
  { name: "round confirmation", file: "artifacts.ts", pattern: "round reset and teardown require", edits: [['values["confirm-round"] !== arg', 'false']] },
  { name: "deletion confirmation", file: "artifacts.ts", pattern: "round reset and teardown require", edits: [['values["retire-id"] !== arg', 'false']] },
  { name: "revival approval", file: "artifacts.ts", pattern: "round reset and teardown require", edits: [
    ['revive || !previous', '!previous'], ['previous.pending || ', ''],
    ['cfg.target && !live && approved !== digest', 'cfg.target && !live && !revive && approved !== digest']
  ] },
  { name: "revival audience", file: "artifacts.ts", pattern: "revival without retained audience", edits: [['cfg.target && revive && !previous', 'false']] },
  { name: "capability negotiation", file: "artifacts.ts", pattern: "older Workers cannot", edits: [[
    'if (!isObject(identity) || identity.admin !== true || !Array.isArray(identity.capabilities) ||\n      !identity.capabilities.includes("export-binding-v1"))', 'if (false)'
  ]] },
  { name: "preflight byte race", file: "artifacts.ts", pattern: "design bytes changed during backup", edits: [['if (cfg.target && designDigest(cfg, dir, def) !== digest) die', 'if (false) die']] },
  { name: "round backup ID", file: "app/worker/store.ts", pattern: "new-round refuses a stale", edits: [['AND (? IS NULL OR e.id = ?)', 'AND (? IS NULL OR ? IS NOT NULL)']] },
  { name: "deletion backup ID", file: "app/worker/store.ts", pattern: "teardown refuses a stale", edits: [
    ['AND (? IS NULL OR e.id = ?)', 'AND (? IS NULL OR ? IS NOT NULL)'],
    ['AND (? IS NULL OR e.id = ?)', 'AND (? IS NULL OR ? IS NOT NULL)'],
    ['if (exportId !== undefined && grant.export_id !== exportId)', 'if (false)'],
  ] },
  { name: "service viewer isolation", file: "app/worker/index.ts", pattern: "service-token authorization", edits: [['if (who.serviceToken &&', 'if (false &&']] },
] as const;

for (const mutant of cases) test(`remote safety mutation: ${mutant.name}`, async () => {
  const dir = mkdtempSync(join(tmpdir(), "artifact-remote-mutant-"));
  try {
    mkdirSync(join(dir, "app/worker"), { recursive: true });
    for (const relative of ["artifacts.ts", "app/worker/index.ts", "app/worker/access.ts", "app/worker/store.ts"])
      copyFileSync(join(tools, relative), join(dir, relative));
    for (const relative of ["lib", "review-outbox.ts", "app/sdk", "app/dev", "app/worker/definition.ts"])
      symlinkSync(join(tools, relative), join(dir, relative));
    const path = join(dir, mutant.file);
    let source = readFileSync(path, "utf8");
    for (const [before, after] of mutant.edits) {
      expect(source.includes(before), `mutation anchor: ${mutant.name}`).toBe(true);
      source = source.replace(before, after);
    }
    writeFileSync(path, source);
    const child = Bun.spawn([process.execPath, "test", join(import.meta.dir, "remote-target.test.ts"), "--test-name-pattern", mutant.pattern], {
      env: { ...process.env, ARTIFACTS_TEST_CLI: join(dir, "artifacts.ts"), ARTIFACTS_TEST_WORKER: join(dir, "app/worker/index.ts") },
      stdout: "pipe", stderr: "pipe",
    });
    const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
    const output = stdout + stderr;
    expect(output).not.toContain("Cannot find module"); expect(output).not.toContain("SyntaxError");
    expect(code, `survived: ${mutant.name}\n${output}`).not.toBe(0);
    expect(output, `not an assertion failure: ${mutant.name}`).toMatch(/Expected(?::| to contain:)/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}, 20_000);
