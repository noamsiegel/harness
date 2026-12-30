import { test, expect, beforeEach, afterEach, spyOn } from "bun:test";
import { mkdtemp, mkdir, writeFile, readFile, rm, chmod, symlink } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { drive, cleanup, driveClient } from "./drive.ts";
import { authorize, digest, hash, save, config, filesAt, object, ApprovalPause, type DriveTransport } from "./core.ts";
import { readShareState, shareFiles, driveChunk, type ShareState } from "./drive-logic.ts";
import { createTransport } from "./gws.ts";
import { parse } from "./publish.ts";
import { pages, artifactApp, validateApp, verifyAccess, jsonc, type CloudReader } from "./cloudflare.ts";
let restoreLog: () => void;
beforeEach(()=>{const log=spyOn(console,"log").mockImplementation(()=>{});restoreLog=()=>log.mockRestore();});
afterEach(()=>restoreLog());
const md5=(s:string|Uint8Array)=>hash(s,"md5");
type Remote={id:string;name:string;mimeType:string;size:string;md5Checksum:string;webViewLink:string;parents:string[];trashed:boolean;headRevisionId:string};
type Fixture = { root:string;old:string|undefined;t:DriveTransport;flags:{"create-video":string;profile:string};remote:Map<string,Remote>;revisions:Map<string,{id:string;md5Checksum:string;size:string;keepForever?:boolean}[]>;calls:{op:string;input:Record<string,unknown>}[];setPermission:(s:string)=>void;setPermissions:(p:Record<string,unknown>[])=>void;setPause:(s:string)=>void;setAck:(n:number)=>void;setCorrupt:()=>void;resumes:()=>number;journal:()=>Promise<ShareState> };
async function fixture(run:(f:Fixture)=>Promise<void>){const f=await setup();try{await run(f);}finally{if(f.old===undefined)delete process.env.XDG_CONFIG_HOME;else process.env.XDG_CONFIG_HOME=f.old;await rm(f.root,{recursive:true,force:true});}}
async function setup():Promise<Fixture>{
  const root=await mkdtemp(join(tmpdir(),"publish-test-")), old=process.env.XDG_CONFIG_HOME;process.env.XDG_CONFIG_HOME=join(root,"config");
  await mkdir(join(root,"dist"));await save(join(root,"video.json"),{id:"demo"});
  for(const f of shareFiles("demo"))await writeFile(join(root,"dist",f.name),`invented:${f.name}`);
  await save(join(process.env.XDG_CONFIG_HOME,"publish/config.json"),{drive:"private",destinations:{private:{target:"drive",destination:"https://drive.google.com/drive/folders/folder",private:true}}});
  const remote=new Map<string,Remote>(), revisions=new Map<string,{id:string;md5Checksum:string;size:string;keepForever?:boolean}[]>(), calls:{op:string;input:Record<string,unknown>}[]=[], sessions=new Map<string,{name:string;id:string;parts:Buffer[]}>();
  let seq=0,permissions:Record<string,unknown>[]=[{id:"permission",type:"user"}],pause="",ack: number|undefined,corrupt=false,resumes=0;
  const t:DriveTransport={async call(op,input){calls.push({op,input});const path=(input.path??{}) as {fileId?:string;revisionId?:string};
    if(op==="files.driveFilesGet"){if(path.fileId==="folder")return {id:"folder",driveId:"drive",mimeType:"application/vnd.google-apps.folder",trashed:false};return remote.get(path.fileId!)??{};}
    if(op==="files.driveFilesList")return {files:[...remote.values()]};
    if(op==="permissions.drivePermissionsList")return {permissions:permissions.map(p=>object(input.query).fields?.toString().includes("domain") ? p : {id:p.id,type:p.type})};
    if(op==="revisions.driveRevisionsList")return {revisions:revisions.get(path.fileId!)??[]};
    if(op==="revisions.driveRevisionsUpdate"){if(pause==="pin")throw new ApprovalPause("pin-request",true);const r=revisions.get(path.fileId!)!.find(r=>r.id===path.revisionId)!;r.keepForever=true;return r;}
    if(op==="revisions.driveRevisionsDelete"){if(pause==="delete")throw new ApprovalPause("delete-request",true);revisions.set(path.fileId!,revisions.get(path.fileId!)!.filter(r=>r.id!==path.revisionId));return {};}
    if(op==="upload.start"){if(pause==="upload"||pause==="input")throw new ApprovalPause("upload-request",pause!=="input");const id=String(input.fileId??`file-${++seq}`),uploadId=`session-${++seq}`;sessions.set(uploadId,{id,name:String(input.name),parts:[]});return {uploadId};}
    if(op==="upload.chunk"){
      const s=sessions.get(String(input.uploadId))!,bytes=Buffer.from(String(input.base64),"base64");
      if(ack!==undefined){const received=ack;ack=undefined;if(received>Number(input.offset)&&received<=Number(input.offset)+bytes.length)s.parts.push(bytes.subarray(0,received-Number(input.offset)));return {status:"incomplete",received};}
      s.parts.push(bytes);const body=Buffer.concat(s.parts),head=`revision-${++seq}`;
      const meta:Remote={id:s.id,name:s.name,mimeType:"application/octet-stream",size:String(body.length),md5Checksum:corrupt?md5("wrong"):md5(body),webViewLink:`https://drive.google.com/file/d/${s.id}/view`,parents:["folder"],trashed:false,headRevisionId:head};remote.set(s.id,meta);revisions.set(s.id,[...(revisions.get(s.id)??[]),{id:head,md5Checksum:meta.md5Checksum,size:meta.size}]);return {status:"complete",file:meta};
    }
    throw Error(`unexpected ${op}`);
  },async resume(id){resumes++;if(id==="pin-request"){const last=calls.findLast(c=>c.op==="revisions.driveRevisionsUpdate")!;pause="";return t.call(last.op,last.input);}pause="";const last=calls.findLast(c=>c.op==="upload.start")!;return t.call(last.op,last.input);}};
  const flags={"create-video":root,profile:"drive"};
  return {root,old,t,flags,remote,revisions,calls,setPermission:(s:string)=>permissions=[{id:"permission",type:s}],setPermissions:p=>permissions=p,setPause:(s:string)=>pause=s,setAck:(n:number)=>ack=n,setCorrupt:()=>corrupt=true,resumes:()=>resumes,journal:()=>Bun.file(join(root,".cache/share.json")).json() as Promise<ShareState>};
}

test("digest mismatch refuses first publish and binds full file list, bytes and destination",async()=>fixture(async f=>{
  await save(join(process.env.XDG_CONFIG_HOME!,"publish/config.json"),{drive:"https://drive.google.com/drive/folders/folder"});
  const plan=await drive({...f.flags,"dry-run":"true"},[],f.t);expect(f.calls.every(c=>!c.op.startsWith("upload"))).toBe(true);
  await expect(drive({...f.flags,approve:"wrong"},[],f.t)).rejects.toMatchObject({code:"APPROVAL_REQUIRED"});
  await writeFile(join(f.root,"dist/demo-drive.srt"),"changed");await expect(drive({...f.flags,approve:digest(plan)},[],f.t)).rejects.toMatchObject({code:"APPROVAL_REQUIRED"});
  const fresh=await drive({...f.flags,"dry-run":"true"},[],f.t);await drive({...f.flags,approve:digest(fresh)},[],f.t);expect((await f.journal()).files.every(x=>x.phase==="complete")).toBe(true);
}));

test("private exception covers only files and static pages, never app/data/round/teardown/access/deletion",()=>{
  for(const kind of ["drive","pages"])expect(()=>authorize(kind,true,false,undefined,{target:kind})).not.toThrow();
  for(const kind of ["artifact-app","load","reload","new-round","teardown","access","cleanup"])expect(()=>authorize(kind,true,true,undefined,{target:kind})).toThrow();
  expect(()=>parse(["artifact-app","app","--app-config","target","--private"])).toThrow();
  for(const kind of ["load","reload","new-round","teardown"])expect(()=>parse([kind])).toThrow();
});

test("permission check never broadens folder or target, refusing anyone/domain/missing/unknown",async()=>fixture(async f=>{
  for(const type of ["anyone","domain","unknown"]){f.setPermission(type);await expect(drive(f.flags,[],f.t)).rejects.toMatchObject({code:"PRIVACY_PERMISSIONS"});}
  expect(f.calls.some(c=>c.op.startsWith("upload")||c.op.includes("PermissionsCreate"))).toBe(false);
  await expect(driveClient({async call(){return {permissions:[]};}}).requireRestrictedPermissions("f")).rejects.toMatchObject({code:"PRIVACY_PERMISSIONS"});
  f.setPermission("user");await drive(f.flags,[],f.t);f.setPermission("domain");await expect(drive({...f.flags,replace:"true"},[],f.t)).rejects.toMatchObject({code:"PRIVACY_PERMISSIONS"});
}));

test("named exact domain allows folder, uploaded files, existing replacements and completed journals",async()=>fixture(async f=>{
  await save(join(process.env.XDG_CONFIG_HOME!,"publish/config.json"),{drive:"reviews",destinations:{reviews:{target:"drive",destination:"https://drive.google.com/drive/folders/folder",private:false,allowed_domain:"example.com"}}});
  f.setPermissions([{type:"user"},{type:"group"},{type:"domain",domain:"example.com"}]);
  const plan=await drive({...f.flags,"dry-run":"true"},[],f.t);expect(object(plan).open_to_domain).toBe("example.com");
  await drive({...f.flags,destination:"reviews",approve:digest(plan)},[],f.t);
  expect((await f.journal()).files.every(p=>p.phase==="complete")).toBe(true);
  await writeFile(join(f.root,"dist/demo-drive.mp4"),"edited");
  await drive({...f.flags,replace:"true"},[],f.t);await drive({...f.flags,replace:"true"},[],f.t);
  expect((await f.journal()).files[0]!.pinnedRevisionIds).toHaveLength(1);
}));

test("domain allowance rejects other, missing, unknown, empty and anyone permissions",async()=>fixture(async f=>{
  await save(join(process.env.XDG_CONFIG_HOME!,"publish/config.json"),{drive:"reviews",destinations:{reviews:{target:"drive",destination:"https://drive.google.com/drive/folders/folder",private:true,allowed_domain:"example.com"}}});
  for(const permissions of [
    [{type:"domain",domain:"other.example"}],[{type:"domain",domain:"EXAMPLE.COM"}],[{type:"domain"}],
    [{type:"domain",domain:"example.com"},{type:"anyone",allowFileDiscovery:false}],
    [{type:"domain",domain:"example.com"},{type:"anyone",allowFileDiscovery:true}],
    [{type:"unknown",domain:"example.com"}],[],
  ]){f.setPermissions(permissions);await expect(drive(f.flags,[],f.t)).rejects.toMatchObject({code:"PRIVACY_PERMISSIONS"});}
  expect(f.calls.some(c=>c.op.startsWith("upload"))).toBe(false);
}));

test("raw URL and path never inherit the named default domain allowance",async()=>fixture(async f=>{
  await save(join(process.env.XDG_CONFIG_HOME!,"publish/config.json"),{drive:"reviews",restrictedFolders:["https://drive.google.com/drive/folders/folder"],destinations:{reviews:{target:"drive",destination:"https://drive.google.com/drive/folders/folder",private:true,allowed_domain:"example.com"}}});
  f.setPermissions([{type:"domain",domain:"example.com"}]);
  const t:DriveTransport={async call(op,input){
    if(op==="drives.driveDrivesList")return {drives:[{id:"drive"}]};
    if(op==="files.driveFilesList")return {files:[{id:"folder",mimeType:"application/vnd.google-apps.folder"}]};
    return f.t.call(op,input);
  }};
  for(const destination of ["https://drive.google.com/drive/folders/folder","Studio/Reviews"])await expect(drive({...f.flags,destination},[],t)).rejects.toMatchObject({code:"PRIVACY_PERMISSIONS"});
  expect(f.calls.some(c=>c.op.startsWith("upload"))).toBe(false);
}));

test("legacy default never grants a named domain allowance",async()=>fixture(async f=>{
  await save(join(process.env.XDG_CONFIG_HOME!,"publish/config.json"),{destinations:{reviews:{target:"drive",destination:"https://drive.google.com/drive/folders/folder",private:true,allowed_domain:"example.com"}}});
  await save(join(process.env.XDG_CONFIG_HOME!,"create-video/config.json"),{drive:"reviews",restrictedDrive:["reviews"]});
  f.setPermissions([{type:"domain",domain:"example.com"}]);
  await expect(drive(f.flags,[],f.t)).rejects.toMatchObject({code:"PRIVACY_PERMISSIONS"});
  await drive({...f.flags,destination:"reviews"},[],f.t);
  expect((await f.journal()).files.every(p=>p.phase==="complete")).toBe(true);
}));

test("restricted video ignores domain allowance on folders and files",async()=>fixture(async f=>{
  await save(join(process.env.XDG_CONFIG_HOME!,"publish/config.json"),{drive:"reviews",destinations:{reviews:{target:"drive",destination:"https://drive.google.com/drive/folders/folder",private:true,allowed_domain:"example.com"}}});
  await save(join(f.root,"video.json"),{id:"demo",privacy:{mode:"internal-real-data",optIn:"Approved invented capture"}});
  f.setPermissions([{type:"domain",domain:"example.com"}]);
  await expect(drive(f.flags,[],f.t)).rejects.toMatchObject({code:"PRIVACY_PERMISSIONS",message:expect.stringContaining("restricted inputs (internal-real-data) never allow domain-wide access")});
  f.setPermission("user");const plan=await drive({...f.flags,"dry-run":"true"},[],f.t);expect(object(plan).open_to_domain).toBeNull();
  const t:DriveTransport={async call(op,input){
    if(op==="permissions.drivePermissionsList"&&object(input.path).fileId!=="folder")return {permissions:[{type:"domain",domain:"example.com"}]};
    return f.t.call(op,input);
  }};
  await expect(drive(f.flags,[],t)).rejects.toMatchObject({code:"PRIVACY_PERMISSIONS",message:expect.stringContaining("restricted inputs")});
  const starts=f.calls.filter(c=>c.op==="upload.start").length;
  await expect(drive({...f.flags,replace:"true"},[],t)).rejects.toMatchObject({code:"PRIVACY_PERMISSIONS"});
  expect(f.calls.filter(c=>c.op==="upload.start")).toHaveLength(starts);
}));

test("allowed_domain validates every named destination during config loading",async()=>fixture(async f=>{
  for(const domain of ["example.com","sub.example.com","xn--example-9d0b.com"]){
    await save(join(process.env.XDG_CONFIG_HOME!,"publish/config.json"),{destinations:{reviews:{target:"drive",allowed_domain:domain}}});await expect(config()).resolves.toBeDefined();
  }
  for(const domain of ["","Example.com","*.example.com",".example.com","@example.com","https://example.com","example.com/path","example.com,other.example"," example.com","example.com ","example.com\n","example.com\r\n","example.com.","localhost","127.0.0.1","bad_label.example","-bad.example","bad-.example",`${"a".repeat(64)}.example`,`${"a.".repeat(126)}com`,null,[],42]){
    await save(join(process.env.XDG_CONFIG_HOME!,"publish/config.json"),{destinations:{unused:{target:"drive",allowed_domain:domain}}});await expect(config()).rejects.toMatchObject({code:"INVALID_CONFIG"});
  }
  for(const target of ["pages","artifact-app",undefined]){
    await save(join(process.env.XDG_CONFIG_HOME!,"publish/config.json"),{destinations:{unused:{target,allowed_domain:"example.com"}}});await expect(config()).rejects.toMatchObject({code:"INVALID_CONFIG"});
  }
}));

test("domain allowance is digest-bound in both directions",async()=>fixture(async f=>{
  const path=join(process.env.XDG_CONFIG_HOME!,"publish/config.json"),target={target:"drive",destination:"https://drive.google.com/drive/folders/folder",private:false};
  await save(path,{drive:"reviews",destinations:{reviews:target}});const strict=await drive({...f.flags,"dry-run":"true"},[],f.t);
  await save(path,{drive:"reviews",destinations:{reviews:{...target,allowed_domain:"example.com"}}});const open=await drive({...f.flags,"dry-run":"true"},[],f.t);
  expect(digest(strict)).not.toBe(digest(open));
  await expect(drive({...f.flags,approve:digest(strict)},[],f.t)).rejects.toMatchObject({code:"APPROVAL_REQUIRED"});
  await save(path,{drive:"reviews",destinations:{reviews:target}});
  await expect(drive({...f.flags,approve:digest(open)},[],f.t)).rejects.toMatchObject({code:"APPROVAL_REQUIRED"});
  expect(f.calls.some(c=>c.op.startsWith("upload"))).toBe(false);
}));

test("resumed journal rechecks current allowance after config removal",async()=>fixture(async f=>{
  const path=join(process.env.XDG_CONFIG_HOME!,"publish/config.json"),target={target:"drive",destination:"https://drive.google.com/drive/folders/folder",private:true};
  await save(path,{drive:"reviews",destinations:{reviews:{...target,allowed_domain:"example.com"}}});
  f.setPermissions([{type:"domain",domain:"example.com"}]);await drive(f.flags,[],f.t);
  await writeFile(join(f.root,"dist/demo-drive.mp4"),"edited");f.setPause("upload");
  const t:DriveTransport={call:f.t.call,async resume(){throw Error("simulated stop before resume");}};
  await expect(drive({...f.flags,replace:"true"},[],t)).rejects.toThrow("simulated stop");
  expect((await f.journal()).files[0]!.phase).toBe("pending");
  await save(path,{drive:"reviews",destinations:{reviews:target}});
  const starts=f.calls.filter(c=>c.op==="upload.start").length;
  await expect(drive({...f.flags,replace:"true"},[],f.t)).rejects.toMatchObject({code:"PRIVACY_PERMISSIONS"});
  expect(f.resumes()).toBe(0);expect(f.calls.filter(c=>c.op==="upload.start")).toHaveLength(starts);
  f.setPermission("user");
  const fileDomain:DriveTransport={async call(op,input){
    if(op==="permissions.drivePermissionsList"&&object(input.path).fileId!=="folder")return {permissions:[{type:"domain",domain:"example.com"}]};
    return f.t.call(op,input);
  },resume:f.t.resume};
  await expect(drive({...f.flags,replace:"true"},[],fileDomain)).rejects.toMatchObject({code:"PRIVACY_PERMISSIONS"});
  expect(f.resumes()).toBe(0);
}));

test("domain allowance covers missing parents and newly created folders",async()=>fixture(async f=>{
  await save(join(process.env.XDG_CONFIG_HOME!,"publish/config.json"),{drive:"reviews",destinations:{reviews:{target:"drive",destination:"Studio/Reviews/Exports",private:true,allowed_domain:"example.com"}}});
  f.setPermissions([{type:"domain",domain:"example.com"}]);const checked:string[]=[],created:string[]=[];
  const t:DriveTransport={async call(op,input){
    if(op==="drives.driveDrivesList")return {drives:[{id:"drive"}]};
    if(op==="files.driveFilesList")return {files:[]};
    if(op==="files.driveFilesCreate"){
      const body=object(JSON.parse(Buffer.from(String(input.body),"base64").toString())),id=`folder-${created.length}`;created.push(id);return {...body,id};
    }
    if(op==="permissions.drivePermissionsList")checked.push(String(object(input.path).fileId));
    return f.t.call(op,input);
  }};
  const plan=await drive({...f.flags,"dry-run":"true"},[],t);expect(object(plan).missing).toEqual(["Reviews","Exports"]);expect(created).toEqual([]);
  await drive(f.flags,[],t);expect(created).toEqual(["folder-0","folder-1"]);
  for(const id of ["drive",...created,...(await f.journal()).files.map(p=>p.id!)])expect(checked).toContain(id);
}));

test("journaled replacement keeps IDs and URLs, pins verified superseded revisions and records retention",async()=>fixture(async f=>{
  await drive(f.flags,[],f.t);const old=await f.journal();await writeFile(join(f.root,"dist/demo-drive.mp4"),"new approved cut");f.setPause("upload");
  await drive({...f.flags,replace:"true"},[],f.t);const next=await f.journal();expect(f.resumes()).toBe(1);expect(next.files.map(x=>x.id)).toEqual(old.files.map(x=>x.id));expect(next.files.map(x=>x.webViewLink)).toEqual(old.files.map(x=>x.webViewLink));
  expect(next.files.every(x=>x.pinnedRevisionIds?.includes(x.previousRevisionId!))).toBe(true);
}));

test("first upload and unjournaled replacement never auto-resume, even to private target",async()=>fixture(async f=>{
  f.setPause("upload");await expect(drive(f.flags,[],f.t)).rejects.toMatchObject({exit:3});expect(f.resumes()).toBe(0);expect((await f.journal()).files[0]!.phase).toBe("pending");
  await expect(drive({...f.flags,replace:"true"},[],f.t)).rejects.toMatchObject({exit:3});expect(f.resumes()).toBe(0);expect(f.calls.filter(c=>c.op==="upload.start")).toHaveLength(1);
}));

test("input forms never auto-resume journaled replacement",async()=>fixture(async f=>{
  await drive(f.flags,[],f.t);await writeFile(join(f.root,"dist/demo-drive.mp4"),"edit");f.setPause("input");await expect(drive({...f.flags,replace:"true"},[],f.t)).rejects.toMatchObject({exit:3});expect(f.resumes()).toBe(0);
}));

test("MD5 mismatch refuses upload completion and retains uncertain sending state",async()=>fixture(async f=>{
  f.setCorrupt();await expect(drive(f.flags,[],f.t)).rejects.toMatchObject({code:"DRIVE_UPLOAD_VERIFICATION"});expect((await f.journal()).files[0]!.phase).toBe("sending");
  await expect(drive(f.flags,[],f.t)).rejects.toThrow();expect(f.calls.filter(c=>c.op==="upload.start")).toHaveLength(1);
}));

test("acknowledged offsets advance within submitted chunk at aligned boundaries",async()=>fixture(async f=>{
  const path=join(f.root,"dist/demo-drive.mp4");await writeFile(path,Buffer.alloc(512*1024+17,7));f.setAck(256*1024);await drive(f.flags,[],f.t);
  expect(f.calls.filter(c=>c.op==="upload.chunk").slice(0,2).map(c=>c.input.offset)).toEqual([0,256*1024]);expect((await f.journal()).files[0]!.offset).toBe(512*1024+17);
}));
for(const ack of [0,-1,1,1024*1024])test(`acknowledged offset ${ack} fails closed and is not persisted`,async()=>fixture(async f=>{
  await writeFile(join(f.root,"dist/demo-drive.mp4"),Buffer.alloc(512*1024,7));f.setAck(ack);await expect(drive(f.flags,[],f.t)).rejects.toMatchObject({code:"DRIVE_UPLOAD_FAILED"});const p=(await f.journal()).files[0]!;expect(p.offset).toBe(0);expect(p.phase).toBe("sending");
}));

test("cleanup requires deletion approval, deletes non-head only, refuses local or remote MD5 mismatch",async()=>fixture(async f=>{
  await drive(f.flags,[],f.t);await writeFile(join(f.root,"dist/demo-drive.mp4"),"edited");await drive({...f.flags,replace:"true"},[],f.t);
  const plan=await cleanup({...f.flags,"dry-run":"true"},[],f.t);expect(plan!.removals).toHaveLength(4);
  await expect(cleanup(f.flags,[],f.t)).rejects.toMatchObject({code:"APPROVAL_REQUIRED"});expect(f.calls.some(c=>c.op==="revisions.driveRevisionsDelete")).toBe(false);
  const id=(await f.journal()).files[0]!.id!,remote=f.remote.get(id)!;const checksum=remote.md5Checksum;remote.md5Checksum=md5("other");await expect(cleanup({...f.flags,approve:digest(plan)},[],f.t)).rejects.toMatchObject({code:"CLEANUP_UNSYNCED"});expect(f.calls.some(c=>c.op==="revisions.driveRevisionsDelete")).toBe(false);remote.md5Checksum=checksum;
  await cleanup({...f.flags,approve:digest(plan)},[],f.t);for(const r of f.revisions.values())expect(r).toHaveLength(1);
  await writeFile(join(f.root,"dist/demo-drive.mp4"),"unsynced");await expect(cleanup({...f.flags,"dry-run":"true"},[],f.t)).rejects.toMatchObject({code:"CLEANUP_UNSYNCED"});
}));

test("revision deletion pauses never auto-resume after digest approval",async()=>fixture(async f=>{
  await drive(f.flags,[],f.t);await writeFile(join(f.root,"dist/demo-drive.mp4"),"edited");await drive({...f.flags,replace:"true"},[],f.t);const p=await cleanup({...f.flags,"dry-run":"true"},[],f.t);f.setPause("delete");await expect(cleanup({...f.flags,approve:digest(p)},[],f.t)).rejects.toMatchObject({exit:3});expect(f.resumes()).toBe(0);
}));

test("real-shaped legacy share journal reads without action and preserves upload IDs, pending requests and pins",()=>{
  const expected:ShareState={destination:"https://drive.google.com/drive/folders/folder",driveId:"drive",folderId:"folder",files:shareFiles("demo").map((x,i)=>({name:x.name,bytes:3,md5:md5("abc"),action:"upload",phase:"ready",offset:0}))};
  const legacy=JSON.parse(JSON.stringify({...expected,destination:"Studio/Explainers",files:expected.files.map((f,i)=>({...f,action:undefined,phase:"complete",offset:3,id:`file-${i}`,webViewLink:`https://drive.google.com/file/d/file-${i}/view`,uploadId:`session-${i}`,pinnedRevisionIds:["older"]}))}));
  const read=readShareState(legacy,expected);expect(read.destination).toBe("Studio/Explainers");expect(read.files[0]!.action).toBe("upload");expect(read.files[0]!.uploadId).toBe("session-0");expect(read.files[0]!.pinnedRevisionIds).toEqual(["older"]);
  expect(()=>readShareState({...legacy,folderId:"other"},expected,true)).toThrow();expect(()=>driveChunk(9,-1)).toThrow();
});

test("config migrates old Drive default read-only and restricts real-data destinations",async()=>fixture(async f=>{
  const oldPath=join(process.env.XDG_CONFIG_HOME!,"create-video/config.json");await save(oldPath,{drive:"https://drive.google.com/drive/folders/folder",restrictedDrive:["Studio/Restricted"]});await rm(join(process.env.XDG_CONFIG_HOME!,"publish/config.json"));const before=await readFile(oldPath,"utf8");expect((await config()).drive).toContain("folders/folder");const plan=await drive({...f.flags,"dry-run":"true"},[],f.t);await drive({...f.flags,approve:digest(plan)},[],f.t);expect(await readFile(oldPath,"utf8")).toBe(before);
  await save(join(f.root,"video.json"),{id:"demo",privacy:{mode:"internal-real-data",optIn:"Approved capture"}});await save(join(process.env.XDG_CONFIG_HOME!,"publish/config.json"),{drive:"Studio/Elsewhere"});await expect(drive({...f.flags,destination:"https://drive.google.com/drive/folders/folder"},[],f.t)).rejects.toThrow();
}));

test("fake gws metadata/permissions/revisions syntax and fake HTTP resumable protocol",async()=>fixture(async f=>{
  const bin=join(f.root,"bin");await mkdir(bin);const executable=join(bin,"gws"),log=join(f.root,"gws.log");await writeFile(executable,`#!${process.execPath}\nimport {appendFileSync} from 'node:fs'; appendFileSync(process.env.GWS_LOG,JSON.stringify(process.argv.slice(2))+'\\n'); console.log(JSON.stringify({permissions:[{type:'user'}],id:'old',keepForever:true}));`);await chmod(executable,0o755);
  const old=process.env.PATH;process.env.PATH=`${bin}:${old}`;process.env.GWS_LOG=log;const seen:Request[]=[];
  try{
    const t=createTransport({token:()=>"invented-runtime-token",fetch:async (url,init)=>{const r=new Request(url,init);seen.push(r);if(r.method==="POST")return new Response(null,{status:200,headers:{location:"https://www.googleapis.com/upload/drive/v3/files?upload_id=invented"}});return new Response(null,{status:308,headers:{range:"bytes=0-262143"}});}});
    await t.call("permissions.drivePermissionsList",{path:{fileId:"folder"},query:{pageSize:100}});await t.call("revisions.driveRevisionsUpdate",{path:{fileId:"file",revisionId:"old"},body:{keepForever:true}});await t.call("revisions.driveRevisionsDelete",{path:{fileId:"file",revisionId:"old"}});
    const s=await t.call("upload.start",{name:"clip.mp4",parentId:"folder",mimeType:"video/mp4",size:524288});const p=await t.call("upload.chunk",{uploadId:s.uploadId,offset:0,size:524288,base64:Buffer.alloc(262144).toString("base64")});expect(p.received).toBe(262144);expect(seen[0]!.url).toContain("uploadType=resumable");expect(seen[1]!.headers.get("Content-Range")).toBe("bytes 0-262143/524288");expect(seen[1]!.headers.get("authorization")).toBe("Bearer invented-runtime-token");
    const commands=(await readFile(log,"utf8")).trim().split("\n").map(JSON.parse);expect(commands.map(c=>c.slice(0,3))).toEqual([["drive","permissions","list"],["drive","revisions","update"],["drive","revisions","delete"]]);expect(JSON.parse(commands[1][6])).toEqual({keepForever:true});
    await expect(t.call("upload.chunk",{uploadId:"https://example.test/steal",offset:0,size:9,base64:"YQ=="})).rejects.toMatchObject({code:"INVALID_SESSION"});
  }finally{process.env.PATH=old;delete process.env.GWS_LOG;}
}));

test("static pages fake wrangler refuses wrong digest and private static exception permits exact project branch",async()=>fixture(async f=>{
  const bin=join(f.root,"bin");await mkdir(bin);await writeFile(join(bin,"wrangler"),`#!${process.execPath}\nawait Bun.write(process.env.WRANGLER_LOG,JSON.stringify(process.argv.slice(2)));`);await chmod(join(bin,"wrangler"),0o755);
  const old=process.env.PATH;process.env.PATH=`${bin}:${old}`;process.env.WRANGLER_LOG=join(f.root,"wrangler.log");
  const read:CloudReader=async()=>({result:{name:"studio-site"}});
  try{await save(join(process.env.XDG_CONFIG_HOME!,"publish/config.json"),{account_id:"a".repeat(32),pages:"site",destinations:{site:{target:"pages",destination:"studio-site",branch:"review",private:false}}});const file=join(f.root,"page.html");await writeFile(file,"<h1>Invented</h1>");const p=await pages({"dry-run":"true"},[file],read);await expect(pages({approve:"bad"},[file],read)).rejects.toMatchObject({code:"APPROVAL_REQUIRED"});await pages({approve:digest(p)},[file],read);expect(JSON.parse(await readFile(process.env.WRANGLER_LOG!,"utf8")).slice(-4)).toEqual(["--project-name","studio-site","--branch","review"]);
    await save(join(process.env.XDG_CONFIG_HOME!,"publish/config.json"),{account_id:"a".repeat(32),pages:"site",destinations:{site:{target:"pages",destination:"studio-site",branch:"review",private:true}}});await pages({},[file],read);await symlink(file,join(f.root,"linked.html"));await expect(filesAt(join(f.root,"linked.html"))).rejects.toMatchObject({code:"SYMLINK_REFUSED"});
  }finally{process.env.PATH=old;delete process.env.WRANGLER_LOG;}
}));

const appConfig=()=>({name:"studio-reviews",account_id:"a".repeat(32),main:"dist/artifacts/index.js",compatibility_date:"2026-11-23",assets:{directory:"dist/client",not_found_handling:"single-page-application",run_worker_first:["/api/*"]},d1_databases:[{binding:"DB",database_name:"reviews",database_id:"database"}],r2_buckets:[{binding:"FILES",bucket_name:"review-files"}],vars:{TEAM_DOMAIN:"https://studio.cloudflareaccess.com",ACCESS_AUD:"audience",ADMINS:"owner@example.test",ALLOWED_DOMAINS:"example.test"}});
const privateTarget=()=>({wrangler_config:"wrangler.jsonc",access_app_id:"access",worker_id:"worker",viewer_emails:["owner@example.test"],database_mode:"migrate",migrations_dir:"migrations",private:true});
function reader(broad=false):CloudReader{return async path=>{if(path.includes("/policies?"))return {result:[{decision:broad?"bypass":"allow",include:[{email:{email:"owner@example.test"}}]}],result_info:{page:1,total_pages:1}};if(path.includes("/access/apps/"))return {result:{id:"access",type:"self_hosted",aud:"audience",destinations:[{type:"worker",worker_id:"worker"},{type:"preview_worker",worker_id:"worker"}]}};if(path.includes("/d1/"))return {result:{uuid:"database",name:"reviews"}};if(path.includes("/r2/"))return {result:{name:"review-files"}};throw Error(path);};}

test("artifact template fails unresolved/empty identity or local routing and refuses access broadening",async()=>{
  expect(()=>validateApp(appConfig())).not.toThrow();const c=appConfig();c.vars.ADMINS="";expect(()=>validateApp(c)).toThrow();expect(()=>validateApp({...appConfig(),name:"<WORKER_NAME>"})).toThrow();expect(()=>validateApp({...appConfig(),assets:{directory:"dist/client",run_worker_first:[]}})).toThrow();
  await expect(verifyAccess(reader(true),"a".repeat(32),privateTarget(),"studio",appConfig().vars)).rejects.toMatchObject({code:"ACCESS_MISMATCH"});expect(jsonc('{"url":"https://example.test", // keep URL\n"x":1,}')).toEqual({url:"https://example.test",x:1});
});

test("artifact deployment consumes one approval, binds source and migrations, builds only approved files, and never treats private as app approval",async()=>fixture(async f=>{
  const app=join(f.root,"app"),bin=join(f.root,"bin");await mkdir(join(app,"worker"),{recursive:true});await writeFile(join(app,"worker/schema.sql"),"CREATE TABLE IF NOT EXISTS examples(id TEXT);");await save(join(app,"package.json"),{name:"invented"});await writeFile(join(app,"bun.lock"),"invented");await mkdir(join(f.root,"migrations"));await writeFile(join(f.root,"migrations/0001.sql"),"CREATE TABLE IF NOT EXISTS examples(id TEXT);");await save(join(f.root,"target.json"),privateTarget());await save(join(f.root,"wrangler.jsonc"),appConfig());
  const flags={"app-config":join(f.root,"target.json")};const plan=await artifactApp({...flags,"dry-run":"true"},[app],reader());
  await expect(artifactApp(flags,[app],reader())).rejects.toMatchObject({code:"APPROVAL_REQUIRED"});await writeFile(join(f.root,"migrations/0001.sql"),"CREATE TABLE IF NOT EXISTS changed(id TEXT);");await expect(artifactApp({...flags,approve:digest(plan)},[app],reader())).rejects.toMatchObject({code:"STALE_PLAN"});
  // The sibling stands in for code outside the app directory; a build that can read it would ship unapproved edits.
  await mkdir(join(f.root,"document-starter"));await writeFile(join(f.root,"document-starter/shared.txt"),"sibling at approval");
  const fresh=await artifactApp({...flags,"dry-run":"true"},[app],reader());await writeFile(join(f.root,"document-starter/shared.txt"),"sibling edited after approval");await mkdir(bin);for(const name of ["bun","wrangler"]){await writeFile(join(bin,name),`#!${process.execPath}\nimport {appendFileSync,existsSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs'; appendFileSync(process.env.APP_LOG,JSON.stringify([${JSON.stringify(name)},...process.argv.slice(2)])+'\\n'); if(${JSON.stringify(name)}==='bun'&&process.argv[2]==='run'){mkdirSync('dist/client',{recursive:true});mkdirSync('dist/artifacts',{recursive:true});writeFileSync('dist/artifacts/index.js',existsSync('../document-starter/shared.txt')?readFileSync('../document-starter/shared.txt','utf8'):'export default {}');} if(${JSON.stringify(name)}==='wrangler'&&process.argv[2]==='deploy')writeFileSync(process.env.BUNDLE_LOG,readFileSync(JSON.parse(readFileSync(process.argv[4],'utf8')).main));`);await chmod(join(bin,name),0o755);}
  const old=process.env.PATH;process.env.PATH=`${bin}:${old}`;process.env.APP_LOG=join(f.root,"app.log");process.env.BUNDLE_LOG=join(f.root,"bundle.js");try{await artifactApp({...flags,approve:digest(fresh)},[app],reader());expect(await readFile(process.env.BUNDLE_LOG,"utf8")).toBe("export default {}");await expect(artifactApp({...flags,approve:digest(fresh)},[app],reader())).rejects.toMatchObject({code:"STALE_PLAN"});const commands=(await readFile(process.env.APP_LOG,"utf8")).trim().split("\n").map(JSON.parse);expect(commands.map(c=>c.slice(0,4))).toEqual([["bun","install","--frozen-lockfile"],["bun","run","build"],["wrangler","d1","migrations","apply"],["wrangler","deploy","--config",expect.any(String)]]);const receipt=await Bun.file(join(app,".cache/publish-app-plan.json")).json();expect(receipt.status).toBe("succeeded");expect(receipt.data_load).toBe(false);
  }finally{process.env.PATH=old;delete process.env.APP_LOG;delete process.env.BUNDLE_LOG;}
}));

test("unjournaled existing replacement never auto-accepts provider approval",async()=>fixture(async f=>{
  await drive(f.flags,[],f.t);await rm(join(f.root,".cache/share.json"));f.setPause("upload");
  await expect(drive({...f.flags,replace:"true"},[],f.t)).rejects.toMatchObject({exit:3});
  expect(f.resumes()).toBe(0);expect((await f.journal()).files[0]!.action).toBe("replace");
}));

test("saved journaled pending approval resumes without another upload start",async()=>fixture(async f=>{
  await drive(f.flags,[],f.t);await writeFile(join(f.root,"dist/demo-drive.mp4"),"edit");
  f.setPause("upload");let interrupt=true;const t:DriveTransport={call:f.t.call,async resume(id){if(interrupt){interrupt=false;throw Error("simulated process stop before resume");}return f.t.resume!(id);}};
  await expect(drive({...f.flags,replace:"true"},[],t)).rejects.toThrow();
  expect((await f.journal()).files[0]!.phase).toBe("pending");const starts=f.calls.filter(c=>c.op==="upload.start").length;
  await drive({...f.flags,replace:"true"},[],t);expect(f.calls.filter(c=>c.op==="upload.start").length).toBe(starts+4);
  // The fixture records completed resume as one call; the public publisher issued no second start for the saved request.
  expect(f.resumes()).toBe(1);expect((await f.journal()).files.every(x=>x.phase==="complete")).toBe(true);
}));

test("retention pin approval is standing; failed pin blocks another changed export",async()=>fixture(async f=>{
  await drive(f.flags,[],f.t);await writeFile(join(f.root,"dist/demo-drive.mp4"),"edit");
  f.setPause("pin");let fail=true;const t:DriveTransport={call:f.t.call,async resume(id){if(id==="pin-request"&&fail)throw Error("simulated retention quota failure");return f.t.resume!(id);}};
  await expect(drive({...f.flags,replace:"true"},[],t)).rejects.toThrow();
  const state=await f.journal();expect(state.files[0]!.retention?.requestId).toBe("pin-request");
  await writeFile(join(f.root,"dist/demo-drive.mp4"),"another edit");await expect(drive({...f.flags,replace:"true"},[],t)).rejects.toMatchObject({code:"SHARE_PLAN_CHANGED"});
  await writeFile(join(f.root,"dist/demo-drive.mp4"),"edit");fail=false;await drive({...f.flags,replace:"true"},[],t);
  expect((await f.journal()).files.every(x=>x.pinnedRevisionIds?.includes(x.previousRevisionId!))).toBe(true);
}));

test("adding a PDF needs first-share digest at a non-private destination",async()=>fixture(async f=>{
  await drive(f.flags,[],f.t);
  await save(join(process.env.XDG_CONFIG_HOME!,"publish/config.json"),{drive:"https://drive.google.com/drive/folders/folder"});
  await writeFile(join(f.root,"dist/demo-cheatsheet.pdf"),"invented PDF bytes");
  await expect(drive({...f.flags,replace:"true"},[],f.t)).rejects.toMatchObject({code:"APPROVAL_REQUIRED"});
  const plan=await drive({...f.flags,replace:"true","dry-run":"true"},[],f.t);await drive({...f.flags,replace:"true",approve:digest(plan)},[],f.t);
  expect((await f.journal()).files.at(-1)!.name).toBe("demo-cheatsheet.pdf");
}));

test("target-specific broad permissions block before replacement and newly inherited permissions fail loudly",async()=>fixture(async f=>{
  await drive(f.flags,[],f.t);await writeFile(join(f.root,"dist/demo-drive.mp4"),"edit");const starts=f.calls.filter(c=>c.op==="upload.start").length;
  const target=(await f.journal()).files[0]!.id!;
  const t:DriveTransport={async call(op,input){if(op==="permissions.drivePermissionsList"&&object(input.path).fileId===target)return {permissions:[{type:"domain"}]};return f.t.call(op,input);}};
  await expect(drive({...f.flags,replace:"true"},[],t)).rejects.toMatchObject({code:"PRIVACY_PERMISSIONS"});
  expect(f.calls.filter(c=>c.op==="upload.start")).toHaveLength(starts);
}));

test("cleanup keeps local snapshots on any unsynced head and ignores symlinks",async()=>fixture(async f=>{
  await drive(f.flags,[],f.t);const snapshot=join(f.root,".cache/video.pre-old.json");await writeFile(snapshot,"snapshot");await mkdir(join(f.root,".cache/export"));await writeFile(join(f.root,".cache/export/frame.png"),"frame");await symlink(join(f.root,"dist/demo-drive.mp4"),join(f.root,".cache/export/linked.mp4"));
  const journal=await f.journal(),last=journal.files.at(-1)!;f.remote.get(last.id!)!.md5Checksum=md5("drift");
  await expect(cleanup({...f.flags,"dry-run":"true"},[],f.t)).rejects.toMatchObject({code:"CLEANUP_UNSYNCED"});expect(await readFile(snapshot,"utf8")).toBe("snapshot");
  f.remote.get(last.id!)!.md5Checksum=last.md5;const plan=await cleanup({...f.flags,"dry-run":"true"},[],f.t);expect(plan!.local.map(x=>x.kind)).toEqual(["local snapshot","export intermediate"]);
  await cleanup({...f.flags,approve:digest(plan)},[],f.t);expect(await Bun.file(snapshot).exists()).toBe(false);expect(await Bun.file(join(f.root,"dist/demo-drive.mp4")).exists()).toBe(true);
}));

test("cleanup head race refuses deletion and saved deletion pause is never submitted twice",async()=>fixture(async f=>{
  await drive(f.flags,[],f.t);await writeFile(join(f.root,"dist/demo-drive.mp4"),"edit");await drive({...f.flags,replace:"true"},[],f.t);
  const plan=await cleanup({...f.flags,"dry-run":"true"},[],f.t);let gets=0;const t:DriveTransport={async call(op,input){const v=await f.t.call(op,input);if(op==="files.driveFilesGet"&&++gets>4)return {...v,headRevisionId:"changed-head"};return v;}};
  await expect(cleanup({...f.flags,approve:digest(plan)},[],t)).rejects.toMatchObject({code:"CLEANUP_UNSYNCED"});expect(f.calls.some(c=>c.op==="revisions.driveRevisionsDelete")).toBe(false);
  f.setPause("delete");await expect(cleanup({...f.flags,approve:digest(plan)},[],f.t)).rejects.toMatchObject({exit:3});await expect(cleanup({...f.flags,approve:digest(plan)},[],f.t)).rejects.toMatchObject({exit:3});expect(f.calls.filter(c=>c.op==="revisions.driveRevisionsDelete")).toHaveLength(1);
  const starts=f.calls.filter(c=>c.op==="upload.start").length;await writeFile(join(f.root,"dist/demo-drive.mp4"),"new edit during pending deletion");
  await expect(drive({...f.flags,replace:"true"},[],f.t)).rejects.toMatchObject({code:"CLEANUP_PENDING"});expect(f.calls.filter(c=>c.op==="upload.start")).toHaveLength(starts);
}));

test("Drive pagination refuses incomplete searches, repeated page tokens, and unknown permission tails",async()=>{
  let n=0;await expect(driveClient({async call(){return {incompleteSearch:true,files:[]};}}).driveList("files.driveFilesList",{})).rejects.toMatchObject({code:"DRIVE_INCOMPLETE_SEARCH"});
  await expect(driveClient({async call(){return {files:[],nextPageToken:"same"};}}).driveList("files.driveFilesList",{})).rejects.toMatchObject({code:"DRIVE_READ_FAILED"});
  await expect(driveClient({async call(){return ++n===1?{permissions:[{type:"user"}],nextPageToken:"tail"}:{permissions:[{type:"domain"}]};}}).requireRestrictedPermissions("folder")).rejects.toMatchObject({code:"PRIVACY_PERMISSIONS"});
});

test("resumable uploads use a loopback fake HTTP endpoint without persisting bearer credentials",async()=>{
  const ranges:string[]=[],methods:string[]=[];
  const server=Bun.serve({hostname:"127.0.0.1",port:0,async fetch(request){
    methods.push(request.method);
    if(request.method==="POST")return new Response(null,{headers:{location:"https://www.googleapis.com/upload/drive/v3/files?upload_id=fixture"}});
    ranges.push(request.headers.get("content-range")!);expect((await request.arrayBuffer()).byteLength).toBe(262144);
    return new Response(null,{status:308,headers:{range:"bytes=0-262143"}});
  }});
  try{
    const t=createTransport({token:()=>"invented-fixture-value",fetch:async(url,init)=>{const u=new URL(String(url));return fetch(new URL(u.pathname+u.search,server.url),init);}});
    const started=await t.call("upload.start",{name:"sample.mp4",parentId:"folder",mimeType:"video/mp4",size:524288});
    const response=await t.call("upload.chunk",{uploadId:started.uploadId,offset:0,size:524288,base64:Buffer.alloc(262144).toString("base64")});
    expect(methods).toEqual(["POST","PUT"]);expect(ranges).toEqual(["bytes 0-262143/524288"]);expect(response).toEqual({status:"incomplete",received:262144});
    expect(JSON.stringify(started)).not.toContain("invented-fixture-value");
  }finally{await server.stop(true);}
});

test("saved acknowledged offset resumes after restart without starting another session",async()=>fixture(async f=>{
  const path=join(f.root,"dist/demo-drive.mp4"),body=Buffer.alloc(512*1024+17,5);await writeFile(path,body);f.setAck(256*1024);
  const progress:ShareState["files"][number]={name:"demo-drive.mp4",bytes:body.length,md5:md5(body),action:"upload",phase:"ready",offset:0};
  const file={path,name:progress.name,bytes:body.length,mimeType:"video/mp4"},journal=join(f.root,"resume.json");let stop=true;
  const persist=async()=>{await save(journal,progress);if(progress.phase==="uploading"&&progress.offset===256*1024&&stop){stop=false;throw Error("simulated stop after persisted acknowledgement");}};
  await expect(driveClient(f.t).uploadToDrive(file,"folder",progress,persist)).rejects.toThrow();
  const restored=await Bun.file(journal).json();expect(restored.phase).toBe("uploading");expect(restored.offset).toBe(256*1024);
  await driveClient(f.t).uploadToDrive(file,"folder",restored,async()=>save(journal,restored));
  expect(f.calls.filter(c=>c.op==="upload.start")).toHaveLength(1);expect(f.calls.filter(c=>c.op==="upload.chunk").map(c=>c.input.offset)).toEqual([0,256*1024]);expect(restored.phase).toBe("complete");
}));

test("app initialization refuses an existing database and migrations cannot mutate existing rows",async()=>fixture(async f=>{
  const app=join(f.root,"app"),bin=join(f.root,"bin");await mkdir(join(app,"worker"),{recursive:true});await writeFile(join(app,"worker/schema.sql"),"CREATE TABLE IF NOT EXISTS examples(id TEXT);");await save(join(app,"package.json"),{name:"invented"});
  const target=join(f.root,"target.json");await save(target,{...privateTarget(),database_mode:"initialize"});await save(join(f.root,"wrangler.jsonc"),appConfig());
  await mkdir(bin);for(const name of ["bun","wrangler"]){await writeFile(join(bin,name),`#!${process.execPath}\nimport {appendFileSync} from 'node:fs';appendFileSync(process.env.APP_LOG,JSON.stringify([${JSON.stringify(name)},...process.argv.slice(2)])+'\\n');if(${JSON.stringify(name)}==='wrangler')console.log(JSON.stringify([{results:[{name:'existing_answers'}]}]));`);await chmod(join(bin,name),0o755);}
  const old=process.env.PATH;process.env.PATH=`${bin}:${old}`;process.env.APP_LOG=join(f.root,"initialize.log");
  try{
    const flags={"app-config":target},plan=await artifactApp({...flags,"dry-run":"true"},[app],reader());
    await expect(artifactApp({...flags,approve:digest(plan)},[app],reader())).rejects.toMatchObject({code:"DATABASE_NOT_EMPTY"});
    const before=await readFile(process.env.APP_LOG,"utf8");expect(before).not.toContain("--file");expect(before).not.toContain('\"deploy\"');
    await mkdir(join(f.root,"migrations"));await writeFile(join(f.root,"migrations/0001.sql"),"UPDATE examples SET id='changed';");await save(target,privateTarget());
    await expect(artifactApp({...flags,"dry-run":"true"},[app],reader())).rejects.toMatchObject({code:"UNSAFE_MIGRATION"});expect(await readFile(process.env.APP_LOG,"utf8")).toBe(before);
  }finally{process.env.PATH=old;delete process.env.APP_LOG;}
}));
