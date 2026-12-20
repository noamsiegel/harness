import type { PronunciationRule } from './pronounce.ts';
import { createRequire } from 'node:module';
import { readFile, readdir, mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { VideoError, cueTime, hash, whisperRuntime, type Cue, type Manifest, type Timeline, type WordTime } from './video-logic.ts';
import { composeLists, validateCompose, type ComposeManifest } from './compose.ts';

export type Finding = {rule: number | 'hyperframes'; time: number | null; selector: string; message: string};
type Box = {x:number;y:number;w:number;h:number;selector:string};
type Text = Box & {text:string;fontSize:number;progress?:boolean;navigation?:{chapter:string;available:number};card?:string|null;labelPeers?:string[];code?:boolean;caseCode?:boolean;caseLabels?:string[]};
type Arrow = {selector:string;kind:'marker'|'marker-attribute'|'shape';kit?:boolean;points?:number[][];d?:string;matrix?:number[];routeEndpoints?:number[][]};
export type Frame = {texts:Text[];cards:(Box & {texts:string[];cast:boolean})[];titles:Box[];titleBlock?:Box & {centeredText:boolean};laneGroups?:(Box & {laneX:number;laneWidth:number})[];painted:Box[];paths:{selector:string;d:string;matrix:number[];box?:Box}[];arrows?:Arrow[];reveals?:{path:string;visible:boolean;reused?:boolean}[]};
export type Sample = {time:number;onlyCast:boolean};
type AstNode = {type:string;value?:unknown;argument?:AstNode;left?:AstNode;right?:AstNode;callee?:AstNode;property?:AstNode;name?:string;arguments?:AstNode[];start:number;end:number;loc:{start:{line:number}}};
type MeasuredTimeline = {total_seconds:number;beats:{sentences:{start:number;end:number}[]}[]};
type RevealSample = {path:string;cue:number;time:number;visible:boolean};
export function revealSamples(manifest:ComposeManifest,timeline:Timeline):RevealSample[]{
  return composeLists(manifest).filter(list=>!list.reused).flatMap(list=>{
    const beat=manifest.beats.find(b=>b.shots.includes(list.shot))!,measured=timeline.beats.find(b=>b.id===beat.id);
    if(!measured||!Number.isFinite(measured.start)||!Number.isFinite(measured.duration))throw new Error(`timeline.${beat.id}: missing measured beat for reveal checks.`);
    const index=beat.shots.indexOf(list.shot),end=index+1<beat.shots.length?cueTime(beat.shots[index+1]!.at,measured):measured.start+measured.duration;
    return list.rows.flatMap((row,i)=>{
      if(row.at===undefined)return [];
      const cue=cueTime(row.at as Cue,measured),path=`${list.path}[${i}]`;
      return [...(cue>0?[{path,cue,time:Math.max(0,cue-.05),visible:false}]:[]),{path,cue,time:Math.min(cue+.5,end-.001),visible:true}];
    });
  });
}
function isMeasuredTimeline(value:unknown):value is MeasuredTimeline {
  if(!value || typeof value!=='object' || !('total_seconds' in value) || typeof value.total_seconds!=='number' || !Number.isFinite(value.total_seconds) || value.total_seconds<=0 || !('beats' in value) || !Array.isArray(value.beats))return false;
  const total=value.total_seconds;
  return value.beats.every((beat:unknown)=>!!beat && typeof beat==='object' && 'sentences' in beat && Array.isArray(beat.sentences) && beat.sentences.every((s:unknown)=>!!s && typeof s==='object' && 'start' in s && 'end' in s && typeof s.start==='number' && typeof s.end==='number' && Number.isFinite(s.start) && Number.isFinite(s.end) && s.start>=0 && s.end>s.start && s.end<=total+.001));
}
type ConstancyBoundary = {time:number;shot:string;end:number;hypotheticalTransition:boolean};
type LintWindow = Window & {__player:{renderSeek:(time:number, options:{exact:boolean})=>void};__createVideoLintProbe:(names:string[])=>Frame;__createVideoMotionCues:()=>{time:number;shot:string}[];__createVideoPopProbe:(cue:{time:number;shot:string})=>{samples:number;findings:Finding[]};__createVideoConstancyBoundaries:()=>ConstancyBoundary[];__createVideoConstancyProbe:(boundary:ConstancyBoundary)=>{samples:number;findings:Finding[]}};
type HeadlessPage = {setViewport:(size:{width:number;height:number})=>Promise<void>;evaluateOnNewDocument:(script:string)=>Promise<unknown>;on:{(event:'pageerror', callback:(error:Error)=>void):void;(event:'console', callback:(message:{type:()=>string;text:()=>string})=>void):void};goto:(url:string, options:object)=>Promise<unknown>;waitForFunction:(script:string,options:object)=>Promise<unknown>;evaluate:<T,A=undefined>(fn:(arg:A)=>T|Promise<T>,arg?:A)=>Promise<T>;addScriptTag:(options:{content:string})=>Promise<unknown>};
type HeadlessBrowser = {newPage:()=>Promise<HeadlessPage>;close:()=>Promise<void>};
const snake = /\b[a-z][a-z0-9]*_[a-z0-9_]+\b/g;
const plain = (text:string) => /[A-Za-z]{2}/.test(text.replace(snake,''));
const inBand = (b:Box) => b.y < 982 - .5 && b.y+b.h > 876 + .5;
type StatusLabels = Readonly<Record<string,readonly string[]>>;
export function statusLabelsFromManifest(manifest:unknown):StatusLabels {
  const labels:Record<string,string[]>=Object.create(null);
  if(!manifest || typeof manifest!=='object' || !('beats' in manifest) || !Array.isArray(manifest.beats))throw new Error('video.json requires beats.');
  const addCaseStatus=(status:unknown)=>{
    if(!status||typeof status!=='object'||!('label' in status)||typeof status.label!=='string'||!plain(status.label))throw new Error('Case-file status requires a plain label.');
    if(!('code' in status)||status.code===undefined)return;
    if(typeof status.code!=='string'||!status.code.trim())throw new Error('Case-file status code must be a non-empty string when present.');
    (labels[status.code]??=[]).push(status.label);
  };
  if('cast' in manifest&&manifest.cast&&typeof manifest.cast==='object')for(const member of Object.values(manifest.cast))if(member&&typeof member==='object'&&'status' in member&&member.status!==undefined)addCaseStatus(member.status);
  for(const beat of manifest.beats){
    if(!beat || typeof beat!=='object' || !('shots' in beat) || beat.shots===undefined)continue;
    if(!Array.isArray(beat.shots))throw new Error('Beat shots must be an array.');
    for(const shot of beat.shots){
      if(!shot || typeof shot!=='object')continue;
      if('castUpdate' in shot){if(!Array.isArray(shot.castUpdate))throw new Error('castUpdate must be an array.');for(const update of shot.castUpdate)if(update&&typeof update==='object'&&'status' in update&&update.status!==undefined)addCaseStatus(update.status);}
      if(!('layout' in shot)||shot.layout!=='board')continue;
      if(!('options' in shot) || !Array.isArray(shot.options))throw new Error('Board shots require options.');
      for(const option of shot.options){
        if(!option || typeof option!=='object' || !('label' in option) || typeof option.label!=='string' || !option.label.trim())throw new Error('Board options require plain labels.');
        if(!('code' in option) || option.code===undefined)continue;
        if(typeof option.code!=='string' || !option.code.trim())throw new Error('Board option codes must be nonempty text.');
        (labels[option.code]??=[]).push(option.label);
      }
    }
  }
  return labels;
}

/** SVG line geometry, including relative and horizontal/vertical commands. Curves
 * have no straight segments, so fail closed instead of guessing their geometry. */
export function pathPoints(d:string, matrix:number[] = [1,0,0,1,0,0]):number[][] | null {
  const tokens=d.match(/[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+\.?\d*)(?:e[-+]?\d+)?/gi) ?? [];
  let i=0, command='', x=0,y=0;
  const points:number[][]=[];
  while(i<tokens.length){
    if (/^[a-z]$/i.test(tokens[i]!)) command=tokens[i++]!;
    if(!/^[mlhv]$/i.test(command)) return null;
    const relative=command===command.toLowerCase(), upper=command.toUpperCase();
    const count=upper==='H'||upper==='V'?1:2;
    if(i+count>tokens.length || tokens.slice(i,i+count).some(t=>/^[a-z]$/i.test(t))) return null;
    const a=Number(tokens[i++]), b=count===2?Number(tokens[i++]):0;
    if(upper==='H') x=relative?x+a:a;
    else if(upper==='V') y=relative?y+a:a;
    else {x=relative?x+a:a;y=relative?y+b:b;}
    if(upper==='M' && points.length) return null;
    points.push([matrix[0]!*x+matrix[2]!*y+matrix[4]!,matrix[1]!*x+matrix[3]!*y+matrix[5]!]);
    if(upper==='M') command=relative?'l':'L';
  }
  // Collinear subdivisions are one visual segment, not short routing jogs.
  const simplified:number[][]=[];
  for(const point of points){
    if(simplified.length && Math.hypot(point[0]!-simplified.at(-1)![0]!,point[1]!-simplified.at(-1)![1]!)<.001)continue;
    while(simplified.length>=2){
      const a=simplified.at(-2)!,b=simplified.at(-1)!;
      const cross=(b[0]!-a[0]!)*(point[1]!-b[1]!)-(b[1]!-a[1]!)*(point[0]!-b[0]!);
      const dot=(b[0]!-a[0]!)*(point[0]!-b[0]!)+(b[1]!-a[1]!)*(point[1]!-b[1]!);
      if(Math.abs(cross)>.001 || dot<0)break;
      simplified.pop();
    }
    simplified.push(point);
  }
  return simplified.length>=2?simplified:null;
}
function intersects(a:number[], b:number[], box:Box){
  // Open card interior: touching an endpoint on a card edge is intentional.
  const xmin=box.x+1,xmax=box.x+box.w-1,ymin=box.y+1,ymax=box.y+box.h-1;
  let lo=0,hi=1;
  for(const [p,q] of [[-(b[0]!-a[0]!),a[0]!-xmin],[b[0]!-a[0]!,xmax-a[0]!],[-(b[1]!-a[1]!),a[1]!-ymin],[b[1]!-a[1]!,ymax-a[1]!]]){
    if(p===0){if(q!<0)return false;}else {const t=q!/p!;if(p!<0)lo=Math.max(lo,t);else hi=Math.min(hi,t);if(lo>hi)return false;}
  }
  return hi>=lo;
}
export function lintFrame(frame:Frame,time:number,statusLabels:StatusLabels={},reveals:RevealSample[]=[]):Finding[]{
  const findings:Finding[]=[];
  const add=(rule:number,selector:string,message:string)=>findings.push({rule,time,selector,message});
  for(const sample of reveals)if(sample.time===time){
    const visible=frame.reveals?.some(row=>row.path===sample.path&&row.visible)??false;
    if(!sample.visible&&frame.reveals?.some(row=>row.path===sample.path&&row.reused))continue;
    if(visible!==sample.visible)add(10,sample.path,`Row ${visible?'visible before':'not visible after'} its cue at ${sample.cue.toFixed(3)}s (sample ${time.toFixed(3)}s).`);
  }
  if(frame.titleBlock){
    const b=frame.titleBlock;
    if(Math.abs(b.x+b.w/2-960)>4||Math.abs(b.y+b.h/2-540)>4||!b.centeredText)add(1,b.selector,'Title-only block must center its text and geometry on (960, 540).');
  }else for(const b of frame.titles) if(Math.abs(b.x-108)>4||Math.abs(b.y-60)>4) add(1,b.selector,`Shot title at (${b.x.toFixed(1)}, ${b.y.toFixed(1)}); expected (108±4, 60±4).`);
  for(const group of frame.laneGroups??[])if(Math.abs(group.x+group.w/2-(group.laneX+group.laneWidth/2))>4)add(14,group.selector,`Card group must center horizontally in its lane (${group.laneX}..${group.laneX+group.laneWidth}); measured center ${(group.x+group.w/2).toFixed(1)}px.`);
  for(const t of frame.texts) {
    if(t.navigation && t.w>t.navigation.available+.01)add(13,t.selector,`Chapter ${t.navigation.chapter} navigation label "${t.text}" needs ${t.w.toFixed(1)}px; segment has ${t.navigation.available.toFixed(1)}px available. Set a shorter chapters[].nav (or shorten title), then rerun narrate, compose and lint.`);
    if(!t.progress && t.fontSize<27.99)add(2,t.selector,`Visible text is ${t.fontSize}px; minimum is 28px: ${t.text}`);
    if(!t.progress && inBand(t))add(3,t.selector,'Visible text enters the reserved y=876..982 band.');
    if(t.caseCode && !t.caseLabels?.some(plain))add(8,t.selector,`Case-file status code ${t.text} has no visible plain-language label in its status row.`);
    for(const token of t.text.match(snake)??[]){
      if(t.caseCode)continue;
      const card=frame.cards.find(c=>c.selector===t.card);
      const labels=card?.texts??[t.text];
      const expected=statusLabels[token];
      if(!expected&&t.code)continue;
      const peers=[t.text,...(t.labelPeers??labels.slice(1))];
      const visibleLabel=labels.join(' ').replace(/\s+/g,' ').toLowerCase();
      const translated=expected?.some(wanted=>plain(wanted)&&visibleLabel.includes(wanted.replace(/\s+/g,' ').toLowerCase()));
      if(expected ? !translated : !peers.some(plain))add(8,t.selector,`Code-only option/status label: ${token}; add its own plain-language label, not an unrelated entity name.`);
    }
    if(/[→⟶➔←]|->|=>/.test(t.text))add(9,t.selector,`Arrow character in visible text: ${t.text}`);
  }
  for(const b of frame.painted) if(inBand(b))add(3,b.selector,'Visible element enters the reserved y=876..982 band.');
  for(const c of frame.cards) if(!c.texts.some(t=>t.trim()))add(4,c.selector,'Visible card has no visible text.');
  for(const path of frame.paths){
    const points=pathPoints(path.d,path.matrix);
    if(!points){add(6,path.selector,'Connector is not a single straight segment or a straight-segment polyline.');continue;}
    const lengths=points.slice(1).map((p,i)=>Math.hypot(p[0]!-points[i]![0]!,p[1]!-points[i]![1]!));
    if(points.slice(1).some((p,i)=>Math.abs(p[0]!-points[i]![0]!)>.01 && Math.abs(p[1]!-points[i]![1]!)>.01))add(6,path.selector,'Connector has a diagonal segment; every segment must be horizontal or vertical.');
    if(points.length>2 && lengths.some(length=>length<40-.01))add(6,path.selector,`Connector has a segment shorter than 40px (${lengths.map(n=>n.toFixed(1)).join(', ')}px).`);
    const hit=frame.cards.find(c=>points.slice(1).some((p,i)=>intersects(points[i]!,p,c)));
    if(hit)add(6,path.selector,`Connector intersects card ${hit.selector}.`);
  }
  for(const arrow of frame.arrows??[]){
    if(arrow.kind!=='shape'){add(9,arrow.selector,`Arrowheads are forbidden (${arrow.kind}). Use layout and connector draw-on motion.`);continue;}
    if(arrow.kit)continue;
    const vertices=arrow.points??pathPoints((arrow.d??'').replace(/[zZ]\s*$/,''),arrow.matrix);
    if(!vertices)continue;
    const points=vertices.length>3&&Math.hypot(vertices[0]![0]!-vertices.at(-1)![0]!,vertices[0]![1]!-vertices.at(-1)![1]!)<.01?vertices.slice(0,-1):vertices;
    if(points.length!==3)continue;
    const [a,b,c]=points as [number[],number[],number[]];
    const closed=!!arrow.points || /[zZ]\s*$/.test(arrow.d??'');
    const area=Math.abs((b[0]!-a[0]!)*(c[1]!-a[1]!)-(b[1]!-a[1]!)*(c[0]!-a[0]!))/2;
    const endpoints=arrow.routeEndpoints??[];
    const attached=endpoints.some(end=>points.some(p=>Math.hypot(end[0]!-p[0]!,end[1]!-p[1]!)<=4));
    const legA=Math.hypot(a[0]!-b[0]!,a[1]!-b[1]!),legC=Math.hypot(c[0]!-b[0]!,c[1]!-b[1]!);
    const openHead=legA>0&&legC/legA>.75&&legC/legA<1.25&&endpoints.some(end=>Math.hypot(end[0]!-b[0]!,end[1]!-b[1]!)<=4);
    if(area>1&&attached&&(closed||openHead))add(9,arrow.selector,'Hand-made arrowhead on a connector. Use layout and connector draw-on motion.');
  }
  return findings;
}
export function onlyCast(frame:Frame):boolean {
  const casts=frame.cards.filter(c=>c.cast);
  if(!casts.length)return false;
  return !frame.cards.some(c=>!c.cast) && frame.paths.length===0 && frame.texts.filter(t=>!t.progress).every(t=>casts.some(c=>t.x>=c.x-1&&t.y>=c.y-1&&t.x+t.w<=c.x+c.w+1&&t.y+t.h<=c.y+c.h+1)) && frame.painted.every(b=>casts.some(c=>b.x>=c.x-1&&b.y>=c.y-1&&b.x+b.w<=c.x+c.w+1&&b.y+b.h<=c.y+c.h+1));
}
export function lintHolds(samples:Sample[]):Finding[]{
  const findings:Finding[]=[];let start:number|null=null,last=0;
  const flush=()=>{if(start!==null&&last-start>1.5+.001)findings.push({rule:5,time:start,selector:'[data-video-cast]',message:`Only cast cards remain for at least ${(last-start).toFixed(1)}s (through ${last.toFixed(1)}s).`});start=null;};
  for(const s of samples){if(s.onlyCast){if(start===null)start=s.time;last=s.time;}else flush();}flush();return findings;
}
export function sentenceSamples(timeline:{total_seconds:number;beats:{sentences:{start:number;end:number}[]}[]}):number[]{
  return [...new Set(timeline.beats.flatMap(b=>b.sentences.flatMap(s=>[s.start+.5,s.end-.2])).filter(t=>t>=0&&t<timeline.total_seconds).map(t=>Number(t.toFixed(6))))].sort((a,b)=>a-b);
}
/** Acorn is already a pinned HyperFrames dependency, not a new parser dependency. */
export function lintNumericPositions(source:string, selector:string, parse:(source:string, options:object)=>unknown):Finding[]{
  if(source.startsWith('<!-- generated by create-video compose; edit video.json'))return [];
  const findings:Finding[]=[];
  let scriptSource='';
  const constant=(node:AstNode|undefined):boolean=>node?.type==='Literal'&&typeof node.value==='number'||node?.type==='UnaryExpression'&&constant(node.argument)||node?.type==='BinaryExpression'&&constant(node.left)&&constant(node.right);
  function visit(value:unknown){
    if(!value||typeof value!=='object')return;
    // Acorn produced this tree; positions and node shapes follow its parser contract.
    const node=value as AstNode;
    if(node.type==='CallExpression' && node.callee?.type==='MemberExpression' && ['add','to','fromTo','set'].includes(node.callee.property?.name??'')){
      const method=node.callee.property!.name, index=method==='add'?1:method==='fromTo'?3:2, position=node.arguments?.[index];
      if(position&&constant(position))findings.push({rule:7,time:null,selector,message:`Numeric narration position ${scriptSource.slice(position.start,position.end)} at script line ${position.loc.start.line}; use VideoKit.cue.`});
    }
    for(const value of Object.values(node))if(Array.isArray(value))value.forEach(visit);else if(value&&typeof value==='object')visit(value);
  }
  for(const script of source.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi)){
    scriptSource=script[1]!;
    visit(parse(scriptSource,{ecmaVersion:'latest',sourceType:'script',locations:true}));
  }
  return findings;
}

/** Keep upstream audio warnings unless the caller verified narration hashes and timeline. */
export function narratedHyperframesCheck(value:unknown,validatedNarration:boolean):unknown{
  if(!validatedNarration||!value||typeof value!=='object'||Array.isArray(value))return value;
  const report={...value} as Record<string,unknown>;
  for(const key of ['craft','audio']){
    const section=report[key];
    if(!section||typeof section!=='object'||!('findings' in section)||!Array.isArray(section.findings))continue;
    const removed=section.findings.filter(f=>f?.code==='film_silent'||f?.code==='audio_none');
    if(!removed.length)continue;
    const updated={...section,findings:section.findings.filter(f=>!removed.includes(f))} as Record<string,unknown>;
    for(const severity of ['error','warning','info']){
      const count=`${severity}Count`;
      if(typeof updated[count]==='number')updated[count]=Math.max(0,updated[count]-removed.filter(f=>f.severity===severity).length);
    }
    report[key]=updated;
  }
  return report;
}

export async function lintProject(root:string,validatedNarration=false):Promise<{findings:Finding[];samples:number;pop_samples:number;constancy_samples:number;elapsed_seconds:number;hyperframes:unknown}>{
  const started=performance.now(), env={...process.env,DO_NOT_TRACK:'1',HYPERFRAMES_NO_TELEMETRY:'1',HYPERFRAMES_NO_UPDATE_CHECK:'1',HYPERFRAMES_SKIP_SKILLS:'1'};
  const command=async(args:string[],allowFailure=false)=>{
    const proc=Bun.spawn(args,{cwd:root,env,stdout:'pipe',stderr:'pipe'});
    const [stdout,stderr,code]=await Promise.all([new Response(proc.stdout).text(),new Response(proc.stderr).text(),proc.exited]);
    if(code&&!allowFailure)throw new Error(`${args.join(' ')} exited ${code}: ${stderr}\n${stdout}`);
    return {stdout,stderr,code};
  };
  await command(['bun','run','prepare','--require-timeline']);
  const timeline:unknown=JSON.parse(await readFile(join(root,'timeline.json'),'utf8'));
  if(!isMeasuredTimeline(timeline))throw new Error('timeline.json requires finite measured global sentence intervals inside total_seconds; rerun narrate.');
  const manifest:unknown=JSON.parse(await readFile(join(root,'video.json'),'utf8'));
  const castNames:string[]=[];
  if(manifest && typeof manifest==='object' && 'cast' in manifest && manifest.cast!==undefined){
    if(!manifest.cast || typeof manifest.cast!=='object' || Array.isArray(manifest.cast))throw new Error('video.json cast must map ids to named objects.');
    for(const cast of Object.values(manifest.cast)){
      if(!cast || typeof cast!=='object' || !('name' in cast) || typeof cast.name!=='string' || !cast.name.trim())throw new Error('Every cast object needs a nonempty name.');
      castNames.push(cast.name);
    }
  }
  const require=createRequire(join(root,'package.json'));
  const hfDir=dirname(require.resolve('hyperframes/package.json'));
  const pkg=JSON.parse(await readFile(join(hfDir,'package.json'),'utf8'));
  if(pkg.version!=='0.9.96')throw new Error(`create-video lint requires project HyperFrames 0.9.96, found ${pkg.version}.`);
  const dist=join(hfDir,'dist'), modules=await readdir(dist);
  const compiler=modules.find(f=>/^compiler-.*\.js$/.test(f)), manager=modules.find(f=>/^manager-.*\.js$/.test(f));
  if(!compiler||!manager)throw new Error('Installed HyperFrames compiler/browser manager is missing.');
  // Reuse search: HyperFrames check exports neither custom DOM rules nor its page.
  // Reuse its installed compiler and Puppeteer, with its own documented browser path.
  const {bundleToSingleHtml}=await import(pathToFileURL(join(dist,compiler)).href);
  // Runtime-selected dependencies belong to the project, not the skill checkout.
  const html=await bundleToSingleHtml(root);
  const puppeteer=(await import(pathToFileURL(require.resolve('puppeteer-core',{paths:[hfDir]})).href)).default;
  const {parse}=await import(pathToFileURL(require.resolve('acorn',{paths:[hfDir]})).href);
  const {findBrowser}=await import(pathToFileURL(join(dist,manager)).href);
  const installedBrowser=await findBrowser();
  if(!installedBrowser)throw new Error('HyperFrames has no installed browser; run create-video check. Lint installs nothing.');
  const findings:Finding[]=[];
  const statusLabels=statusLabelsFromManifest(manifest);
  const reveals=manifest&&typeof manifest==='object'&&'beats' in manifest&&Array.isArray(manifest.beats)&&manifest.beats.some((b:Record<string,unknown>)=>b.shots!==undefined)?revealSamples(validateCompose(manifest,root),timeline as Timeline):[];
  for(const file of await readdir(join(root,'sections')))if(file.endsWith('.html'))findings.push(...lintNumericPositions(await readFile(join(root,'sections',file),'utf8'),`sections/${file}`,parse));
  const at=sentenceSamples(timeline), steps=Array.from({length:Math.ceil(timeline.total_seconds*2)},(_,i)=>i*.5);
  const revealTimes=new Set(reveals.map(sample=>sample.time)),times=[...new Set([...at,...steps,...revealTimes])].sort((a,b)=>a-b), boundarySet=new Set(at), holds:Sample[]=[];
  const browserPath=installedBrowser.executablePath;
  const server=Bun.serve({hostname:'127.0.0.1',port:0,async fetch(request){
    const path=decodeURIComponent(new URL(request.url).pathname);
    if(path==='/')return new Response(html,{headers:{'content-type':'text/html'}});
    const target=resolve(root,`.${path}`);
    if(!target.startsWith(resolve(root)+sep))return new Response('Forbidden',{status:403});
    const file=Bun.file(target);return await file.exists()?new Response(file):new Response('Not found',{status:404});
  }});
  let browser:HeadlessBrowser|undefined, popSamples=0, constancySamples=0;
  // A composition error usually breaks a later probe; report the cause, not the probe symptom.
  const errors:string[]=[],runtimeErrors=()=>new Error(`Composition runtime errors: ${[...new Set(errors)].join('; ')}`);
  try{
    browser=await puppeteer.launch({headless:true,executablePath:browserPath,args:['--disable-dev-shm-usage'],protocolTimeout:45000});
    const page=await browser.newPage();await page.setViewport({width:1920,height:1080});
    await page.evaluateOnNewDocument('self.__name = self.__name || ((fn) => fn);');
    page.on('pageerror',(e:Error)=>errors.push(e.message));
    // HyperFrames catches section script errors and logs them; the chapter then has no timeline.
    page.on('console',m=>{if(m.type()==='error'&&m.text().startsWith('[HyperFrames] composition script error'))errors.push(m.text());});
    await page.goto(`http://127.0.0.1:${server.port}/`,{waitUntil:'networkidle0'});
    await page.waitForFunction('window.__player && typeof window.__player.renderSeek === "function"',{timeout:45000});
    await page.evaluate(()=>document.fonts.ready);
    await page.addScriptTag({content:await readFile(join(import.meta.dir,'lint-probe.js'),'utf8')});
    for(const time of times){
      const frame:Frame=await page.evaluate(async({time,castNames}:{time:number;castNames:string[]})=>{
        // HyperFrames produced this window and installed its documented render-seek bridge.
        const win=window as LintWindow;win.__player.renderSeek(time,{exact:true});
        const {promise,resolve}=Promise.withResolvers<void>();
        requestAnimationFrame(()=>resolve());await promise;
        return win.__createVideoLintProbe(castNames);
      },{time,castNames});
      if(boundarySet.has(time)||revealTimes.has(time))findings.push(...lintFrame(frame,time,statusLabels,reveals));
      if(Number.isInteger(time*2))holds.push({time,onlyCast:onlyCast(frame)});
    }
    const cues=await page.evaluate(()=>(window as LintWindow).__createVideoMotionCues());
    for(const cue of cues){
      const pop=await page.evaluate(cue=>(window as LintWindow).__createVideoPopProbe(cue),cue);
      popSamples+=pop.samples;findings.push(...pop.findings);
    }
    const boundaries=await page.evaluate(()=>(window as LintWindow).__createVideoConstancyBoundaries());
    for(const boundary of boundaries){
      const constancy=await page.evaluate(boundary=>(window as LintWindow).__createVideoConstancyProbe(boundary),boundary);
      constancySamples+=constancy.samples;findings.push(...constancy.findings);
    }
    if(errors.length)throw runtimeErrors();
  }catch(error){if(errors.length)throw runtimeErrors();throw error;}
  finally{await browser?.close();await server.stop(true);}
  findings.push(...lintHolds(holds));
  const check=await command(['bash','hyperframes.sh','check','--json','--at',at.join(','),'--no-cache'],true);let hyperframes:unknown;
  try{hyperframes=narratedHyperframesCheck(JSON.parse(check.stdout),validatedNarration);}catch{throw new Error(`HyperFrames check did not return JSON: ${check.stderr}\n${check.stdout}`);}
  await mkdir(join(root,'.cache'),{recursive:true});await writeFile(join(root,'.cache/create-video-hyperframes-check.json'),JSON.stringify(hyperframes,null,2)+'\n');
  if(check.code)findings.push({rule:'hyperframes',time:null,selector:'index.html',message:'hyperframes check --json failed; see .cache/create-video-hyperframes-check.json.'});
  // Report one finding per stable defect, preserving the first sampled time.
  const unique=[...new Map(findings.toReversed().map(f=>[`${f.rule}:${f.selector}:${f.message}`,f])).values()].reverse();
  return {findings:unique,samples:times.length,pop_samples:popSamples,constancy_samples:constancySamples,elapsed_seconds:Number(((performance.now()-started)/1000).toFixed(3)),hyperframes};
}

export type AudioWord = {text:string;start:number;end:number};
export type AudioSentence = AudioWord & {beat:string;sentence:number};
export type AudioFinding = {beat:string;sentence:number;time:number;word:string;issue:string};
export function narrationAuditMessage(findings:readonly AudioFinding[],manifest:Manifest){
  return `${findings.length} narration audit findings`+(findings.length?': '+findings.map(f=>`${f.beat} sentence ${f.sentence} "${manifest.beats.find(b=>b.id===f.beat)!.narration[f.sentence-1]}": ${f.issue}`).join('; '):'');
}
/**
 * Deliberate pauses come from sentence breaks (0.43 s); the voice's own pauses inside a sentence are capped at 0.3 s.
 * A short verdict after a colon or dash ("...community map: validated.") loses its beat and lands rushed. Text-only and
 * deterministic: ASR word timings are too noisy to detect it from audio (a production video 0:53, 2026-11-26).
 */
export function rushedTails(manifest:Pick<Manifest,'beats'>,timeline?:Timeline):AudioFinding[]{
  return manifest.beats.flatMap(beat=>beat.narration.flatMap((text,i)=>{
    const tail=/(?::|\s\p{Pd}\s)\s*((?:[^\s:]+\s+){0,2}[^\s:]+)\s*$/u.exec(text)?.[1]?.replace(/[.!?]+$/,'');
    if(!tail)return [];
    const time=timeline?.beats.find(b=>b.id===beat.id)?.sentences[i]?.start??0;
    return [{beat:beat.id,sentence:i+1,time:Number(time.toFixed(3)),word:tail,issue:`pacing: "${tail}" ends the sentence after a colon or dash, where the voice's pause is capped at 0.3 s, so it lands rushed; end the sentence before it ("...community map." then "That's validated.")`}];
  }));
}
type AudioCalibration = {samples:number;median_seconds_per_unit:number;p99_seconds_per_unit:number;minimum_word_seconds:number;median_multiple:number};
const audioWord = (text:string) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
const wordParts = (text:string) => [...text.matchAll(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu)].map(m=>({text:m[0],start:m.index!,end:m.index!+m[0].length}));

/** The ASR owns timestamps. No silence detection or word-count timing estimates. */
export function detectAudioFindings(sentences:readonly AudioSentence[],words:readonly AudioWord[],pronounce:Record<string,string>={},voiceCalibration?:AudioCalibration,rules:Record<string,PronunciationRule>={}){
  for(const w of words)if(typeof w.text!=='string'||!Number.isFinite(w.start)||!Number.isFinite(w.end)||w.start<0||w.end<w.start)throw new Error('ASR words require text and finite ordered nonnegative timestamps.');
  for(const s of sentences)if(!s.text.trim()||!Number.isFinite(s.start)||!Number.isFinite(s.end)||s.start<0||s.end<=s.start)throw new Error('Audio audit requires measured authored sentence intervals.');
  const keys=Object.keys(pronounce).sort((a,b)=>b.length-a.length||a.localeCompare(b));
  const pattern=keys.length?new RegExp(`(?<![\\p{L}\\p{N}_])(?:${keys.map(k=>k.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('|')})(?![\\p{L}\\p{N}_])`,'gu'):undefined;
  const findings:AudioFinding[]=[],parts=sentences.map(s=>{
    const tokens=wordParts(s.text);
    if(pattern)for(const match of s.text.matchAll(pattern)){
      const canonical=match[0].replace(/[. -]/g,'');
      if(canonical===match[0]||!/^(?:[A-Z][A-Z0-9]+|[0-9]+[A-Z][A-Z0-9]*)s?$/.test(canonical))continue;
      const start=match.index!,end=start+match[0].length,first=tokens.findIndex(t=>t.start>=start&&t.end<=end);
      if(first<0)continue;
      let count=0;while(tokens[first+count]&&tokens[first+count]!.end<=end)count++;
      tokens.splice(first,count,{text:canonical,start,end});
    }
    return tokens;
  });
  const expected=parts.flatMap((tokens,sentence)=>tokens.map((token,part)=>({normal:audioWord(token.text),sentence,part})));
  const recognitionRules=new Map(Object.entries(rules).map(([token,rule])=>[audioWord(token),rule]));
  const matches=(authored:string,heard:string)=>{const rule=recognitionRules.get(authored);return rule?rule.hear.some(form=>audioWord(form)===heard):authored===heard;};
  const acronyms=new Set(Object.keys(pronounce).filter(k=>/^(?:[A-Z][A-Z0-9]+|[0-9]+[A-Z][A-Z0-9]*)s?$/.test(k)&&rules[k]?.kind!=='word').map(audioWord));
  const lexical:({text:string;normal:string;first:number;last:number})[]=[];
  for(let i=0;i<words.length;i++){
    const normal=audioWord(words[i]!.text);if(!normal)continue;
    let last=i,joined=normal;
    for(let j=i+1;j<Math.min(words.length,i+8);j++){
      const part=audioWord(words[j]!.text);if(!part)break;joined+=part;
      if(acronyms.has(joined))last=j;
      if(joined.length>16)break;
    }
    lexical.push({text:words.slice(i,last+1).map(w=>w.text).join(' '),normal:words.slice(i,last+1).map(w=>audioWord(w.text)).join(''),first:i,last});i=last;
  }
  // ASR timestamps can drift over sentence boundaries. Align the complete authored
  // word sequence first, then use timeline proximity only for unaligned ASR words.
  // ponytail: quadratic alignment fits short explainers; align per chapter for long recordings.
  const n=expected.length,m=lexical.length,costs=Array.from({length:n+1},()=>new Uint32Array(m+1));
  for(let i=0;i<=n;i++)costs[i]![0]=i;
  for(let j=0;j<=m;j++)costs[0]![j]=j;
  for(let i=1;i<=n;i++)for(let j=1;j<=m;j++)costs[i]![j]=Math.min(costs[i-1]![j-1]!+(matches(expected[i-1]!.normal,lexical[j-1]!.normal)?0:1),costs[i-1]![j]!+1,costs[i]![j-1]!+1);
  const aligned=new Map<number,number>(),reverse=new Map<number,number>();
  let i=n,j=m;
  while(i||j){
    if(i&&j&&costs[i]![j]===costs[i-1]![j-1]!+(matches(expected[i-1]!.normal,lexical[j-1]!.normal)?0:1)){aligned.set(i-1,j-1);reverse.set(j-1,i-1);i--;j--;}
    else if(i&&costs[i]![j]===costs[i-1]![j]!+1)i--;else j--;
  }
  const assigned=new Int32Array(words.length).fill(-1),groups=sentences.map(()=>[] as number[]);
  const rawLexical=new Int32Array(words.length).fill(-1);
  for(const [index,w] of lexical.entries())for(let raw=w.first;raw<=w.last;raw++)rawLexical[raw]=index;
  for(let raw=1;raw<words.length;raw++)if(rawLexical[raw]===-1&&!audioWord(words[raw]!.text))rawLexical[raw]=rawLexical[raw-1]!;
  for(const [heard,authored] of reverse)for(let raw=lexical[heard]!.first;raw<=lexical[heard]!.last;raw++)assigned[raw]=expected[authored]!.sentence;
  for(let raw=0;raw<words.length;raw++){
    if(assigned[raw]===-1){
      if(!audioWord(words[raw]!.text)&&raw&&assigned[raw-1]!>=0)assigned[raw]=assigned[raw-1]!;
      else{
        let distance=Infinity;
        for(let sentence=0;sentence<sentences.length;sentence++){
          const s=sentences[sentence]!,w=words[raw]!,amount=Math.max(s.start-w.end,w.start-s.end,0);
          if(amount<distance){distance=amount;assigned[raw]=sentence;}
        }
      }
    }
    if(assigned[raw]!>=0)groups[assigned[raw]!]!.push(raw);
  }
  const sourceAfter=(lexicalIndex:number,raw=lexical[lexicalIndex]?.last)=>{
    const at=reverse.get(lexicalIndex);
    if(at===undefined||raw===undefined||raw<lexical[lexicalIndex]!.last)return '';
    const e=expected[at]!,tokens=parts[e.sentence]!;
    return sentences[e.sentence]!.text.slice(tokens[e.part]!.end,tokens[e.part+1]?.start??sentences[e.sentence]!.text.length);
  };
  const clauseBoundary=(separator:string)=>/[,;:.!?]|\s\p{Pd}\s/u.test(separator);
  const acronymLetters=new Map(Object.keys(pronounce).filter(k=>/^(?:[A-Z][A-Z0-9]+|[0-9]+[A-Z][A-Z0-9]*)s?$/.test(k)&&rules[k]?.kind!=='word').map(k=>[audioWord(k),k.replace(/s$/,'').length]));
  const timings=lexical.map((w,index)=>{
    const sentence=sentences[assigned[w.first]!]!;
    // ASR can allocate trailing holds to a word. Only measured sentence PCM is speech evidence.
    const duration=sentence?Math.max(0,Math.min(words[w.last]!.end,sentence.end)-Math.max(words[w.first]!.start,sentence.start)):0;
    const letters=w.normal.replace(/[^\p{L}]/gu,'').length,units=acronymLetters.get(w.normal)??letters;
    return {index,duration,units,rate:units?duration/units:0,kind:acronymLetters.has(w.normal)?'letter':'character'};
  });
  let calibration=voiceCalibration;
  if(!calibration){
    const rates=timings.filter(t=>t.units&&t.duration>0).map(t=>t.rate).sort((a,b)=>a-b);
    const quantile=(p:number)=>{if(!rates.length)return 0;const at=(rates.length-1)*p,low=Math.floor(at);return rates[low]!+(rates[Math.ceil(at)]!-rates[low]!)*(at-low);};
    calibration={samples:rates.length,median_seconds_per_unit:quantile(.5),p99_seconds_per_unit:quantile(.99),minimum_word_seconds:.6,median_multiple:2};
  }
  const median=calibration.median_seconds_per_unit,p99=calibration.p99_seconds_per_unit;
  let base=0;
  for(const [index,s] of sentences.entries()){
    const heard=groups[index]!,authored=parts[index]!;
    const add=(word:string,time:number,issue:string)=>findings.push({beat:s.beat,sentence:s.sentence,time:Number(time.toFixed(3)),word,issue});
    if(!heard.some(raw=>audioWord(words[raw]!.text)))add('',s.start,'recognition: no ASR words align with this authored sentence');
    for(const [position,raw] of heard.entries()){
      const w=words[raw]!,prev=position?words[heard[position-1]!]!:undefined;
      const prior=position?heard[position-1]!:undefined,priorLexical=prior===undefined?-1:rawLexical[prior]!;
      const atClause=priorLexical>=0&&clauseBoundary(sourceAfter(priorLexical));
      const gap=prev&&prev.end>=s.start&&w.start<=s.end?w.start-prev.end:0;
      if(gap>.350001&&(!atClause||gap>.600001))add(w.text,w.start,`gap: ${gap.toFixed(3)}s after "${prev!.text}" exceeds ${atClause?'0.6s at an authored clause boundary':'0.35s inside an authored clause'}`);
    }
    for(const timing of timings){
      const w=lexical[timing.index]!,next=timings[timing.index+1];
      // ASR sometimes moves a word boundary late: the long word then sits beside an impossibly short one
      // ("master," 1.39 s, "association" 0.25 s for 11 letters). That is misalignment, not drag.
      const squeezed=next!==undefined&&assigned[lexical[next.index]!.first]===index&&next.units>=4&&next.rate<.5*median;
      if(assigned[w.first]===index&&!squeezed&&timing.duration>calibration.minimum_word_seconds+.000001&&timing.rate>p99+.000001&&timing.rate>=calibration.median_multiple*median){
        add(w.text,words[w.first]!.start,`drag: ${timing.duration.toFixed(3)}s / ${timing.units} ${timing.kind}s = ${timing.rate.toFixed(3)}s per ${timing.kind}; above voice p99 ${p99.toFixed(3)} and 2x median ${(2*median).toFixed(3)}`);
      }
    }
    for(const [heardIndex,w] of lexical.entries()){
      if(assigned[w.first]!==index)continue;
      for(let atRaw=w.first;atRaw<=w.last;atRaw++){
        if(!heard.some(raw=>raw>atRaw&&audioWord(words[raw]!.text)))continue;
        const raw=words[atRaw]!,punctuation=/[.!?]["'’”)]*$/.test(raw.text)||/^[.!?]+$/.test(words[atRaw+1]?.text??'');
        // Whisper writes spelled letters as "A. I." or "A. I"; a period on a non-final letter is formatting. Real pauses still fail the gap and drag rules.
        const letters=acronymLetters.has(w.normal)&&words.slice(w.first,w.last+1).every(part=>/^[A-Za-z]\.?$/.test(part.text));
        if(!punctuation||/^(?:[A-Za-z]\.){2,}s?\.?$/.test(raw.text)||(letters&&(atRaw<w.last||words.slice(w.first,w.last+1).every(part=>/^[A-Za-z]\.$/.test(part.text)))))continue;
        const source=sourceAfter(heardIndex,atRaw);
        if(!clauseBoundary(source)){
          const next=lexical[heardIndex+1],beforeLetters=atRaw===w.last&&next&&assigned[next.first]===index&&acronymLetters.has(next.normal);
          add(beforeLetters?`${w.text.replace(/[.!?]$/,'')} ${next.text}`:raw.text,words[w.first]!.start,'break: ASR inserted sentence-ending punctuation inside an authored clause');
        }
      }
      const next=lexical[heardIndex+1],raw=words[w.last]!;
      if(next&&assigned[next.first]===index&&acronymLetters.has(next.normal)&&/[,;:]$/.test(raw.text)&&!clauseBoundary(sourceAfter(heardIndex))){
        add(`${w.text.replace(/[,;:]$/,'')} ${next.text}`,words[w.first]!.start,'break: ASR inserted a clause boundary before spelled letters inside an authored phrase');
      }
    }
    if(pattern)for(const match of s.text.matchAll(pattern)){
      const ids=authored.flatMap((w,i)=>w.start<match.index!+match[0].length&&w.end>match.index!?[base+i]:[]);
      if(ids.some(a=>aligned.get(a)===undefined||!matches(expected[a]!.normal,lexical[aligned.get(a)!]!.normal))){
        const heardKeys=ids.flatMap(a=>aligned.has(a)?[lexical[aligned.get(a)!]!]:[]);
        add(match[0],heardKeys.length?words[heardKeys[0]!.first]!.start:s.start,`pronunciation: expected "${match[0]}"; heard "${heardKeys.map(w=>w.text).join(' ')||'[missing]'}"`);
      }
    }
    base+=authored.length;
  }
  // Exact matches only: a substituted ASR word times a different word. Offsets index the authored sentence text.
  const wordTimes=parts.map(()=>[] as WordTime[]);
  for(const [at,e] of expected.entries()){
    const heard=aligned.get(at);
    if(heard===undefined||!matches(e.normal,lexical[heard]!.normal))continue;
    const token=parts[e.sentence]![e.part]!;
    wordTimes[e.sentence]!.push({from:token.start,to:token.end,start:words[lexical[heard]!.first]!.start,end:words[lexical[heard]!.last]!.end});
  }
  return {findings:findings.sort((a,b)=>a.time-b.time||a.issue.localeCompare(b.issue)),calibration,wordTimes};
}

export async function auditProject(root:string,manifest:Manifest,timeline:Timeline,rules:Record<string,PronunciationRule>={}){
  const binary=join(root,'node_modules/.bin/hyperframes');
  const runtime=whisperRuntime(),setup=runtime.setup;
  if(!await Bun.file(binary).exists())throw new VideoError('ASR_UNAVAILABLE','Project HyperFrames is missing; run bun install --frozen-lockfile in the project.',2);
  if(!await Bun.file(runtime.binary).exists())throw new VideoError('ASR_UNAVAILABLE',`Whisper transcriber missing at ${runtime.binary}; audit cannot pass without it.`,2,{setup});
  const started=performance.now(),cache=join(root,'.cache/audio-audit'),audio=join(root,'audio/narration.wav');
  const transcribe=async(file:string,directory:string)=>{
    await mkdir(directory,{recursive:true});
    // --no-runtime-install prevents an audit from installing global optional dependencies.
    const proc=Bun.spawn([binary,'transcribe',file,'--dir',directory,'--engine','whisper','--model','small.en','--language','en','--no-runtime-install','--json'],{cwd:root,env:{...process.env,HYPERFRAMES_WHISPER_PATH:runtime.binary,DO_NOT_TRACK:'1',HYPERFRAMES_NO_TELEMETRY:'1',HYPERFRAMES_NO_UPDATE_CHECK:'1'},stdout:'pipe',stderr:'pipe'});
    const [stdout,stderr,code]=await Promise.all([new Response(proc.stdout).text(),new Response(proc.stderr).text(),proc.exited]);
    await writeFile(join(directory,'transcribe.log'),stderr);
    let result:{ok?:boolean;reason?:string;transcriptPath?:string};
    try{result=JSON.parse(stdout);}catch{throw new Error(`HyperFrames transcription did not return JSON: ${stderr}\n${stdout}`);}
    if(code||!result.ok){
      if(result.reason==='whisper_unavailable'||/whisper.*(?:not found|unavailable)/i.test(stderr))throw new VideoError('ASR_UNAVAILABLE','A local Whisper transcriber is required; audit cannot pass without it.',2,{setup});
      throw new Error(`HyperFrames transcription failed: ${stderr}\n${stdout}`);
    }
    if(!result.transcriptPath)throw new Error('HyperFrames transcription omitted transcriptPath.');
    const words:unknown=JSON.parse(await readFile(result.transcriptPath,'utf8'));
    if(!Array.isArray(words)||!words.length)throw new Error('HyperFrames transcription returned no word timestamps.');
    return words as AudioWord[];
  };
  const words=await transcribe(audio,cache);
  const sentences=timeline.beats.flatMap(beat=>beat.sentences.map((s,i)=>({...s,beat:beat.id,sentence:i+1})));
  const initial=detectAudioFindings(sentences,words,manifest.pronounce,undefined,rules);
  // Export times caption cues from these; the narration digest proves which WAV they describe.
  await writeFile(join(cache,'word-times.json'),JSON.stringify({narration_sha256:hash(await readFile(audio)),engine:'whisper',model:'small.en',sentences:sentences.map((s,i)=>({beat:s.beat,sentence:s.sentence,text:s.text,words:initial.wordTimes[i]}))})+'\n');
  const candidates=new Map(initial.findings.map(f=>[`${f.beat}:${f.sentence}`,sentences.find(s=>s.beat===f.beat&&s.sentence===f.sentence)!]));
  const findings:AudioFinding[]=[];
  for(const sentence of candidates.values()){
    const directory=join(cache,`${sentence.beat}-${sentence.sentence}`);await mkdir(directory,{recursive:true});
    const file=join(directory,'sentence.wav');
    // Phonon's producer pins narration PCM to 24 kHz. Cut actual narration,
    // not a potentially changed sentence cache. Every candidate is checked once.
    const clip=Bun.spawn(['ffmpeg','-nostdin','-v','error','-y','-i',audio,'-af',`atrim=start_sample=${Math.round(sentence.start*24000)}:end_sample=${Math.round(sentence.end*24000)},asetpts=PTS-STARTPTS`,'-c:a','pcm_s16le',file],{cwd:root,stdout:'ignore',stderr:'pipe'});
    const [stderr,code]=await Promise.all([new Response(clip.stderr).text(),clip.exited]);
    if(code)throw new Error(`FFmpeg sentence extraction failed: ${stderr}`);
    const local=await transcribe(file,directory);
    const globalWords=local.map(w=>({...w,start:w.start+sentence.start,end:w.end+sentence.start}));
    // Keep the whole-voice distribution fixed. Short clips must not recalibrate
    // their own worst word into an apparent outlier.
    findings.push(...detectAudioFindings([sentence],globalWords,manifest.pronounce,initial.calibration,rules).findings);
  }
  findings.sort((a,b)=>a.time-b.time||a.issue.localeCompare(b.issue));
  // Advisory, never a gate: a quoted UI label ("Agents differ: check the source.") can be fine as written.
  const pacing=rushedTails(manifest,timeline);
  const report={findings,pacing,calibration:initial.calibration,global_findings:initial.findings.length,confirmed_sentences:candidates.size,sentences:sentences.length,words:words.length,engine:'whisper',model:'small.en',elapsed_seconds:Number(((performance.now()-started)/1000).toFixed(3))};
  await writeFile(join(cache,'report.json'),JSON.stringify(report,null,2)+'\n');
  return report;
}
