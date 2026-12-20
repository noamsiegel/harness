#!/usr/bin/env bun
import { PublishError, scalar } from "./core.ts";
import { drive, cleanup } from "./drive.ts";
import { pages, artifactApp } from "./cloudflare.ts";
const specs: Record<string,string[]> = {
  drive: ["destination","create-video","profile","project","journal","replace","continue","transport"],
  cleanup: ["create-video","profile","project","journal","transport"],
  pages: ["destination","branch"],
  "artifact-app": ["app-config"],
};
export function parse(args: string[]) {
  const flags: Record<string,string>={}, words:string[]=[];
  for(let i=0;i<args.length;i++) {
    const arg=args[i]!;
    if(arg.startsWith("--")) {
      const [key,...rest]=arg.slice(2).split("=");if(!key || Object.hasOwn(flags,key))throw new PublishError("INVALID_FLAG","duplicate or empty flag");
      if(["dry-run","replace","help"].includes(key)) { if(rest.length)throw new PublishError("INVALID_FLAG",`${key} takes no value`); flags[key]="true"; }
      else {const value=rest.length?rest.join("="):args[++i];if(!value || value.startsWith("-"))throw new PublishError("INVALID_FLAG",`${key} requires a value`);flags[key]=value;}
    } else if(arg.startsWith("-"))throw new PublishError("INVALID_FLAG",`unknown flag ${arg}`);else words.push(arg);
  }
  const command=words.shift()??"help";
  if(command!=="help"&&!specs[command])throw new PublishError("UNKNOWN_COMMAND",`unknown command ${command}`);
  for(const key of Object.keys(flags))if(!["help","dry-run","approve",...(specs[command]??[])].includes(key))throw new PublishError("UNKNOWN_FLAG",`unknown flag --${key}`);
  return {command,flags,paths:words};
}
export async function main(args=process.argv.slice(2)) {
  const {command,flags,paths}=parse(args);
  if(command==="help"||flags.help) {scalar("usage","publish <drive|cleanup|pages|artifact-app> [files...] [flags]",{
    drive:"[FILES...] --destination NAME_OR_DRIVE_PATH_OR_URL [--create-video PROJECT --profile drive] [--project DIR] [--journal FILE] [--replace] [--continue UPLOAD_ID] [--transport MODULE]",
    cleanup:"[FILES...] [--create-video PROJECT --profile drive] [--project DIR] [--journal FILE] [--transport MODULE]",
    pages:"DIRECTORY_OR_HTML --destination NAME [--branch BRANCH]",
    "artifact-app":"APP_SOURCE --app-config PRIVATE_TARGET_JSON",
    common:"--dry-run | --approve DIGEST; --help",
    transport:"PUBLISH_DRIVE_TRANSPORT overrides the default Drive transport; default resumable uploads require GOOGLE_WORKSPACE_CLI_TOKEN",
    approval:"Dry-run first. Obtain human approval of the exact plan. Private file/static destinations and journaled Drive replacements have narrowly scoped exceptions; apps and cleanup never do.",
  });return;}
  if(command==="drive")return drive(flags,paths);
  if(command==="cleanup")return cleanup(flags,paths);
  if(command==="pages")return pages(flags,paths);
  return artifactApp(flags,paths);
}
if(import.meta.main)try{await main();}catch(e){const error=e instanceof PublishError?e:new PublishError("EXECUTION_FAILED","Operation failed; inspect inputs and provider state privately before retrying",1);scalar("error",error.code,{message:error.message,...error.details});process.exitCode=error.exit;}
