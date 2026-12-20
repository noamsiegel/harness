import { join, resolve, dirname, basename } from "node:path";
import { lstat, readdir, readFile, mkdtemp, rm, copyFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import { PublishError, object, json, optionalJson, save, filesAt, fileHash, hash, canonical, digest, authorize, scalar, config, destination, run } from "./core.ts";
export function jsonc(text: string) { return JSON.parse(text.replace(/("(?:\\.|[^"\\])*")|\/\*[\s\S]*?\*\/|\/\/[^\r\n]*/g, (m,s) => s ?? "").replace(/("(?:\\.|[^"\\])*")|,(?=\s*[}\]])/g, (m,s) => s ?? "")); }
function required(v: unknown, label: string): string { if (typeof v !== "string" || !v.trim() || /[<>\0\r\n]/.test(v)) throw new PublishError("INVALID_TARGET", `private configuration requires resolved ${label}`); return v; }
function strings(v: unknown, label: string): string[] { if (!Array.isArray(v) || !v.length) throw new PublishError("INVALID_TARGET", `${label} cannot be empty`); return v.map(s => required(s,label)); }
export function validateApp(raw: unknown) {
  const c = object(raw), dbs = c.d1_databases, buckets = c.r2_buckets, vars = object(c.vars), assets = object(c.assets);
  const account = required(c.account_id,"account_id"), name = required(c.name,"name");
  if (!/^[a-f0-9]{32}$/.test(account) || !/^[a-z0-9][a-z0-9-]*$/.test(name)) throw new PublishError("INVALID_TARGET", "invalid account or Worker identity");
  if (!Array.isArray(dbs) || dbs.length !== 1 || !Array.isArray(buckets) || buckets.length !== 1) throw new PublishError("INVALID_TARGET", "one D1 and one R2 binding are required");
  const db = object(dbs[0]), bucket = object(buckets[0]);
  if (db.binding !== "DB" || bucket.binding !== "FILES" || c.main !== "dist/artifacts/index.js" || assets.directory !== "dist/client" || assets.not_found_handling !== "single-page-application" || canonical(assets.run_worker_first) !== canonical(["/api/*"])) throw new PublishError("INVALID_TARGET", "publisher template bindings, Worker entry and asset routing must remain intact");
  for (const key of ["TEAM_DOMAIN","ACCESS_AUD","ADMINS","ALLOWED_DOMAINS"]) required(vars[key],key);
  const issuer = new URL(String(vars.TEAM_DOMAIN)); if (issuer.protocol !== "https:" || issuer.pathname !== "/" || issuer.username || issuer.password || issuer.search || issuer.hash) throw new PublishError("INVALID_TARGET", "Access issuer must be an HTTPS origin");
  return { c, account, name, dbName: required(db.database_name,"database_name"), dbId: required(db.database_id,"database_id"), bucket: required(bucket.bucket_name,"bucket_name"), vars };
}
async function sourceFiles(root: string) {
  const rows: {name:string;sha256:string}[] = [];
  async function walk(path: string, name: string) {
    const s = await lstat(path); if (s.isSymbolicLink()) throw new PublishError("SYMLINK_REFUSED","app source cannot contain symlinks");
    if (s.isDirectory()) { for (const n of (await readdir(path)).sort()) if (!["node_modules","dist",".git",".cache",".publish"].includes(n) && !n.startsWith("wrangler.publisher.")) await walk(join(path,n),name ? `${name}/${n}` : n); }
    else if (s.isFile()) rows.push({name,sha256:await fileHash(path,"sha256")});
  }
  await walk(root,""); return rows;
}
export type CloudReader = (path: string) => Promise<unknown>;
export function cloudReader(token = process.env.CLOUDFLARE_API_TOKEN, request: typeof fetch = fetch): CloudReader {
  return async path => {
    if (!token) throw new PublishError("CLOUD_TOKEN_REQUIRED", "Access/resource verification requires CLOUDFLARE_API_TOKEN in the process environment");
    const r = await request(`https://api.cloudflare.com/client/v4/${path}`, { redirect: "error", headers: { Authorization: `Bearer ${token}` } });
    if (!r.ok) throw new PublishError("CLOUD_READ_FAILED", `Cloud read returned HTTP ${r.status}`, 1);
    const body = object(await r.json()); if (body.success !== true) throw new PublishError("CLOUD_READ_FAILED","Cloud API did not confirm success",1); return body;
  };
}
export async function verifyAccess(read: CloudReader, account: string, target: Record<string, unknown>, name: string, vars?: Record<string,unknown>) {
  const appId = required(target.access_app_id,"access_app_id"), viewers = strings(target.viewer_emails,"viewer_emails").sort();
  const response = object(await read(`accounts/${account}/access/apps/${encodeURIComponent(appId)}`)), app = object(response.result);
  if (app.id !== appId || app.type !== "self_hosted" || vars && app.aud !== vars.ACCESS_AUD) throw new PublishError("ACCESS_MISMATCH","Access application identity or audience differs");
  if (!Array.isArray(app.destinations) || !app.destinations.length || app.destinations.some(d => { const x=object(d); return !["worker","preview_worker"].includes(String(x.type)) || x.worker_id !== target.worker_id; }) || typeof target.worker_id !== "string" || !target.worker_id) throw new PublishError("ACCESS_MISMATCH","Access must cover exactly the configured Worker and preview Worker");
  const policies: Record<string,unknown>[] = [];
  for (let page=1;;page++) {
    const r=object(await read(`accounts/${account}/access/apps/${encodeURIComponent(appId)}/policies?per_page=100&page=${page}`));
    if (!Array.isArray(r.result)) throw new PublishError("ACCESS_MISMATCH","missing Access policy evidence"); policies.push(...r.result.map(object));
    const info=object(r.result_info); if (info.page !== page || !Number.isSafeInteger(info.total_pages) || Number(info.total_pages)<page) throw new PublishError("ACCESS_MISMATCH","unverified policy pagination");
    if (page===info.total_pages) break;
  }
  // Only exact email allow policies are supported. Reject bypasses and unknown rules.
  const actual: string[]=[];
  if (!policies.length) throw new PublishError("ACCESS_MISMATCH","empty Access policies");
  for (const p of policies) {
    if (p.decision !== "allow" || !Array.isArray(p.include) || !p.include.length || p.include.some(r => Object.keys(object(r)).length !== 1 || !object(r).email)) throw new PublishError("ACCESS_MISMATCH","refusing broader or unverified Access policy");
    for (const rule of p.include) actual.push(required(object(object(rule).email).email,"viewer email"));
  }
  if (canonical([...new Set(actual)].sort()) !== canonical([...new Set(viewers)].sort())) throw new PublishError("ACCESS_MISMATCH","actual viewers differ from the approved private target record");
  if (vars && String(vars.ADMINS).split(",").some(x => !viewers.includes(x.trim()))) throw new PublishError("ACCESS_MISMATCH","admins must be among approved viewers");
  return { app_id: appId, worker: name, policy_digest: hash(canonical(policies)), viewers_digest: hash(canonical(viewers)) };
}
export async function pages(flags: Record<string,string>, paths: string[], read: CloudReader = cloudReader()) {
  if (paths.length !== 1) throw new PublishError("ARGUMENTS","pages requires a directory or single page");
  const c=await config(), d=destination(c,"pages",flags.destination), project=required(d.destination,"project"), branch=flags.branch ?? required(object(d).branch,"branch"), account=required(object(d).account_id ?? object(c).account_id,"account_id");
  if (!/^[a-f0-9]{32}$/.test(account) || !/^[a-z0-9][a-z0-9-]*$/.test(project) || !/^[A-Za-z0-9_.\/-]+$/.test(branch) || branch.startsWith("-")) throw new PublishError("INVALID_TARGET","invalid Pages account, project or branch");
  const existing=object(object(await read(`accounts/${account}/pages/projects/${project}`)).result);
  if (existing.name!==project) throw new PublishError("RESOURCE_MISMATCH","Pages project was not confirmed; automatic project creation is refused");
  const files=await filesAt(paths[0]!);
  if (files.some(f => /(?:^|\/)(?:_worker\.js|functions)(?:\/|$)/.test(f.name))) throw new PublishError("STATIC_ONLY","Pages publishes static files only; use an app deployment for server code");
  if ((await lstat(resolve(paths[0]!))).isFile() && !/\.html?$/i.test(paths[0]!)) throw new PublishError("STATIC_ONLY","a single page must be HTML");
  const plan={target:"pages",account,project,branch,files};
  scalar("plan",plan,{digest:digest(plan),dry_run:Boolean(flags["dry-run"]),private:d.private}); if(flags["dry-run"])return plan;
  authorize("pages",d.private,false,flags.approve,plan);
  if (canonical(await filesAt(paths[0]!))!==canonical(files)) throw new PublishError("INPUT_CHANGED","static files changed after planning");
  let root=resolve(paths[0]!), temp: string | undefined;
  try { if ((await lstat(root)).isFile()) { temp=await mkdtemp(join(tmpdir(),"publish-page-")); await copyFile(root,join(temp,"index.html"));root=temp; }
    await run(["wrangler","pages","deploy",root,"--project-name",project,"--branch",branch],{env:{...process.env,CLOUDFLARE_ACCOUNT_ID:account}}); scalar("pages","deployed",{project,branch});
  } finally { if(temp)await rm(temp,{recursive:true,force:true}); }
}
export async function artifactApp(flags: Record<string,string>, paths: string[], read: CloudReader = cloudReader()) {
  if (paths.length !== 1 || !flags["app-config"]) throw new PublishError("ARGUMENTS","artifact-app requires app source directory and --app-config private target JSON");
  // This verb deploys infrastructure only. It exposes no load, round, revival or teardown bypass.
  const root=resolve(paths[0]!), target=object(await json(resolve(flags["app-config"]))), configPath=resolve(dirname(resolve(flags["app-config"])),required(target.wrangler_config,"wrangler_config"));
  const app=validateApp(jsonc(await readFile(configPath,"utf8"))), source=await sourceFiles(root), sourceDigest=hash(canonical(source));
  const schema=join(root,"worker/schema.sql"), schemaDigest=await fileHash(schema,"sha256");
  const access=await verifyAccess(read,app.account,target,app.name,app.vars);
  const db=object(object(await read(`accounts/${app.account}/d1/database/${app.dbId}`)).result);
  const bucket=object(object(await read(`accounts/${app.account}/r2/buckets/${encodeURIComponent(app.bucket)}`)).result);
  if (db.uuid!==app.dbId || db.name!==app.dbName || bucket.name!==app.bucket) throw new PublishError("RESOURCE_MISMATCH","D1 or R2 target identity differs");
  const mode=required(target.database_mode,"database_mode"); if (!["initialize","migrate"].includes(mode)) throw new PublishError("INVALID_TARGET","database_mode must be initialize or migrate");
  const migrations=mode==="migrate" ? resolve(dirname(configPath),required(target.migrations_dir,"migrations_dir")) : undefined;
  const migrationFiles=migrations ? await filesAt(migrations) : [];
  for (const f of migrationFiles) {
    const sql=(await readFile(f.path,"utf8")).replace(/'(?:''|[^'])*'|"(?:""|[^"])*"|--[^\r\n]*|\/\*[\s\S]*?\*\//g," ").replace(/\bBEFORE\s+(?:UPDATE|DELETE|INSERT)\b/gi,"BEFORE EVENT");
    if (!f.name.endsWith(".sql") || /\b(?:DROP|TRUNCATE|DELETE|REPLACE|UPDATE|INSERT|ALTER|PRAGMA|ATTACH|DETACH)\b/i.test(sql)) throw new PublishError("UNSAFE_MIGRATION","setup migrations must be additive and retain existing data and triggers");
  }
  const receiptPath=join(root,".cache/publish-app-plan.json"), previous=await optionalJson(receiptPath);
  const nonce=flags["dry-run"] ? randomUUID() : typeof previous?.nonce === "string" && previous.status === "planned" ? previous.nonce : "";
  const plan={target:"artifact-app",operation:"deploy",account:app.account,worker:app.name,source_digest:sourceDigest,config_digest:hash(canonical(app.c)),schema_digest:schemaDigest,migrations:migrationFiles,database_mode:mode,access,nonce};
  scalar("plan",plan,{digest:digest(plan),dry_run:Boolean(flags["dry-run"])});
  if(flags["dry-run"]) { await save(receiptPath,{nonce,status:"planned",digest:digest(plan)});return plan; }
  if (!nonce || previous.digest!==digest(plan)) throw new PublishError("STALE_PLAN","run a fresh app dry-run; each deployment consumes its own approval");
  authorize("artifact-app",false,false,flags.approve,plan);
  await save(receiptPath,{nonce,status:"consumed",digest:digest(plan)});
  const work=await mkdtemp(join(tmpdir(),"publish-app-"));
  try {
    // Build an isolated copy of exactly the approved files: the build cannot read sibling
    // directories or edits made after approval, so the plan digest covers everything shipped.
    const build=join(work,"app");
    for (const f of source) { await mkdir(dirname(join(build,f.name)),{recursive:true}); await copyFile(join(root,f.name),join(build,f.name)); }
    if (hash(canonical(await sourceFiles(build)))!==sourceDigest) throw new PublishError("INPUT_CHANGED","app source changed after approval");
    await run(["bun","install","--frozen-lockfile"],{cwd:build}); await run(["bun","run","build"],{cwd:build});
    // Bind private config explicitly; never use the local generated Wrangler configuration.
    const resolved={...app.c,main:join(build,"dist/artifacts/index.js"),assets:{...object(app.c.assets),directory:join(build,"dist/client")}};
    const remoteConfig=join(work,"wrangler.json");await save(remoteConfig,resolved);
    await verifyAccess(read,app.account,target,app.name,app.vars);
    if (mode==="initialize") {
      const result=JSON.parse(await run(["wrangler","d1","execute",app.dbName,"--remote","--config",remoteConfig,"--command","SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'","--json"],{cwd:build}));
      if (!Array.isArray(result) || result.some(x => { const rows=object(x).results; return !Array.isArray(rows) || rows.length>0; })) throw new PublishError("DATABASE_NOT_EMPTY","initialization refuses an existing database");
      await run(["wrangler","d1","execute",app.dbName,"--remote","--config",remoteConfig,"--file",join(build,"worker/schema.sql")],{cwd:build});
    } else {
      // Existing databases use the target's reviewed additive migrations, never schema reset.
      if (!migrations || canonical(await filesAt(migrations))!==canonical(migrationFiles)) throw new PublishError("INPUT_CHANGED","migrations changed after approval");
      await save(remoteConfig,{...resolved,d1_databases:[{...object((app.c.d1_databases as unknown[])[0]),migrations_dir:migrations}]});
      await run(["wrangler","d1","migrations","apply",app.dbName,"--remote","--config",remoteConfig],{cwd:build});
    }
    await run(["wrangler","deploy","--config",remoteConfig],{cwd:build});
    const checked=await verifyAccess(read,app.account,target,app.name,app.vars);
    await save(receiptPath,{interface_version:1,status:"succeeded",operation:"deploy",target:{worker:app.name,account:app.account},source_digest:sourceDigest,plan_digest:digest(plan),access_policy_comparison:checked,data_load:false,retained_versions:true});
    scalar("artifact-app","deployed",{worker:app.name,source_digest:sourceDigest,receipt:receiptPath});
  } catch(e) { await save(receiptPath,{interface_version:1,status:"failed",operation:"deploy",plan_digest:digest(plan),partial_changes_possible:true,retained_versions:true});throw e; }
  finally {await rm(work,{recursive:true,force:true});}
}
