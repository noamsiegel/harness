import { test, expect } from "bun:test";
import { mkdtemp, readdir, copyFile, readFile, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
const mutants = [
  { name:"digest mismatch refused", file:"core.ts", before:"approval !== digest(plan)", after:"false", test:"digest mismatch refuses" },
  { name:"private exception boundary", file:"core.ts", before:'(kind === "drive" || kind === "pages") && isPrivate', after:"isPrivate", test:"private exception covers only" },
  { name:"never broaden permissions", file:"drive.ts", before:'permissions.some(permission => permission.type !== "user" && permission.type !== "group" && !(allowedDomain && permission.type === "domain" && permission.domain === allowedDomain))', after:"permissions.some(() => false)", test:"permission check never broadens" },
  { name:"exact domain equality", file:"drive.ts", before:"permission.domain === allowedDomain", after:"true", test:"domain allowance rejects other" },
  { name:"restricted excludes domain allowance", file:"drive.ts", before:"inputs.restricted || (flags.destination === undefined && c.legacyDrive)", after:"(flags.destination === undefined && c.legacyDrive)", test:"restricted video ignores domain allowance" },
  { name:"named-only domain allowance", file:"drive.ts", before:": object(d).allowed_domain as string | undefined", after:': object(selectDestination(c, "drive")).allowed_domain as string | undefined', test:"raw URL and path never inherit" },
  { name:"legacy default excludes domain allowance", file:"drive.ts", before:"inputs.restricted || (flags.destination === undefined && c.legacyDrive)", after:"inputs.restricted", test:"legacy default never grants" },
  { name:"domain allowance changes digest", file:"drive.ts", before:"open_to_domain: allowedDomain ?? null", after:"open_to_domain: null", test:"domain allowance is digest-bound" },
  { name:"configured domain actually accepted", file:"drive.ts", before:'allowedDomain && permission.type === "domain"', after:"false", test:"named exact domain allows" },
  { name:"domain permission field requested", file:"drive.ts", before:"permissions(id,type,domain)", after:"permissions(id,type)", test:"named exact domain allows" },
  { name:"domain config is Drive-only", file:"core.ts", before:'record.target !== "drive"', after:"false", test:"allowed_domain validates" },
  { name:"domain config validation", file:"core.ts", before:"domain !== undefined && (", after:"false && (", test:"allowed_domain validates" },
  { name:"revision deletion approval", file:"drive.ts", before:'authorize("cleanup", false, false, flags.approve, plan);', after:"// disabled deletion gate", test:"cleanup requires deletion approval" },
  { name:"MD5 mismatch refuses cleanup", file:"drive.ts", before:"current.md5Checksum !== file.md5", after:"false", test:"cleanup requires deletion approval" },
  { name:"acknowledged offset bounds", file:"drive.ts", before:"received <= chunk.offset", after:"false", test:"acknowledged offset 0 fails closed" },
];
for(const mutant of mutants)test(`mutation: ${mutant.name}`,async()=>{
  const dir=await mkdtemp(join(tmpdir(),"publish-mutant-"));
  try {
    for(const name of await readdir(import.meta.dir))if(name.endsWith(".ts") && name!=="mutation.test.ts")await copyFile(join(import.meta.dir,name),join(dir,name));
    const path=join(dir,mutant.file),source=await readFile(path,"utf8");
    if(!source.includes(mutant.before))throw Error("mutation location no longer exists; update the mutation alongside its guard");
    const changed=source.replace(mutant.before,mutant.after);
    // Cleanup checks MD5 at preflight and again immediately before deletion.
    await writeFile(path,mutant.name==="MD5 mismatch refuses cleanup" ? changed.replace("current.md5Checksum !== removal.md5","false") : changed);
    const p=Bun.spawn([process.execPath,"test","publish.test.ts","--test-name-pattern",mutant.test],{cwd:dir,stdout:"pipe",stderr:"pipe"});
    const [,err,code]=await Promise.all([new Response(p.stdout).text(),new Response(p.stderr).text(),p.exited]);
    expect(err).toContain("1 fail");expect(code).not.toBe(0);
  } finally {await rm(dir,{recursive:true,force:true});}
},10000);
