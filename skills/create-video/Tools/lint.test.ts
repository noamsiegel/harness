import { expect, test } from 'bun:test';
import { detectAudioFindings as analyzeAudio, narratedHyperframesCheck, narrationAuditMessage, lintFrame, lintHolds, lintNumericPositions, onlyCast, pathPoints, revealSamples, rushedTails, sentenceSamples, statusLabelsFromManifest, type Frame } from './lint.ts';
import { buildTimeline, parseArgs } from './video-logic.ts';
import { validateCompose } from './compose.ts';
import vm from 'node:vm';

const detectAudioFindings=(...args:Parameters<typeof analyzeAudio>)=>analyzeAudio(...args).findings;
const empty = ():Frame => ({texts:[],cards:[],titles:[],painted:[],paths:[]});
const box = {selector:'#card',x:100,y:180,w:480,h:180};
const text = {selector:'#label',x:130,y:220,w:300,h:40,text:'A plain label',fontSize:28,card:'#card'};
test('lint command accepts only project and help flags',()=>{
  expect(parseArgs(['lint','--project','/tmp/video']).command).toBe('lint');
  expect(()=>parseArgs(['lint','--profile','drive'])).toThrow();
});
test('upstream silence findings require validated external narration before suppression',()=>{
  const report={ok:true,craft:{ok:true,errorCount:0,warningCount:2,infoCount:0,findings:[{code:'film_silent',severity:'warning'},{code:'dead_stretch',severity:'warning'}]},audio:{ok:true,errorCount:1,warningCount:0,infoCount:1,findings:[{code:'audio_none',severity:'info'},{code:'audio_missing',severity:'error'}]}};
  expect(narratedHyperframesCheck(report,false)).toEqual(report);
  expect(narratedHyperframesCheck(report,true)).toEqual({ok:true,craft:{ok:true,errorCount:0,warningCount:1,infoCount:0,findings:[{code:'dead_stretch',severity:'warning'}]},audio:{ok:true,errorCount:1,warningCount:0,infoCount:0,findings:[{code:'audio_missing',severity:'error'}]}});
  expect(report.craft.findings[0]!.code).toBe('film_silent');
});
test('audit word times keep only exact ASR matches, indexed into the authored sentence',()=>{
  const sentences=[{beat:'a',sentence:1,text:'The HOA pays.',start:0,end:1},{beat:'a',sentence:2,text:'Owners vote today.',start:1.2,end:2.5}];
  // Whisper heard "boat" for "vote" and spelled the acronym as letters; drift moved "Owners" before its sentence.
  const {wordTimes}=analyzeAudio(sentences,[{text:'The',start:0,end:.1},{text:'H',start:.1,end:.2},{text:'O',start:.2,end:.3},{text:'A',start:.3,end:.4},{text:'pays.',start:.4,end:.9},{text:'Owners',start:1.1,end:1.5},{text:'boat',start:1.5,end:1.8},{text:'today.',start:1.8,end:2.4}],{HOA:'H O A'});
  expect(wordTimes).toEqual([
    [{from:0,to:3,start:0,end:.1},{from:4,to:7,start:.1,end:.4},{from:8,to:12,start:.4,end:.9}],
    [{from:0,to:6,start:1.1,end:1.5},{from:12,to:17,start:1.8,end:2.4}],
  ]);
});
test('narration feedback names the failing beat and authored sentence',()=>{
  const sentence={beat:'proof',sentence:2,text:'A database ID.',start:1,end:5};
  const findings=detectAudioFindings([sentence],[{text:'A',start:1,end:1.1},{text:'database',start:1.52,end:1.7},{text:'ID.',start:1.7,end:2}],{ID:'ID'});
  const manifest={id:'demo',title:'Demo',audience:'engineers',voice:'trevor' as const,chapters:[{id:'core',title:'Core'}],beats:[{id:'proof',chapter:'core',narration:['A clean opening.',sentence.text],storyboard:'One card.'}]};
  expect(narrationAuditMessage(findings,manifest)).toContain('proof sentence 2 "A database ID.": gap: 0.420s');
  expect(narrationAuditMessage([],manifest)).toBe('0 narration audit findings');
});
test('audio audit detects lexical gaps, dragged words, inserted breaks and acronym mismatches',()=>{
  const sentence={beat:'proof',sentence:2,text:'A database ID.',start:1,end:5};
  const findings=detectAudioFindings([sentence],[{text:'A',start:1,end:1.1},{text:'database',start:1.1,end:1.7},{text:'.',start:1.7,end:2.1},{text:'ID',start:2.1,end:3.1}],{ID:'I D'});
  expect(findings.map(f=>f.issue.split(':')[0])).toEqual(['break','drag']);
  expect(findings[0]).toMatchObject({beat:'proof',sentence:2,time:1.1,word:'database ID'});
  const gap=detectAudioFindings([sentence],[{text:'A',start:1,end:1.1},{text:'database',start:1.46,end:1.7},{text:'idea.',start:1.7,end:2}],{ID:'ID'});
  expect(gap.map(f=>f.issue.split(':')[0])).toEqual(['gap','pronunciation']);
  expect(gap[0]!.issue).toContain('0.360s');
  expect(gap[1]!.issue).toContain('idea.');
  expect(detectAudioFindings([{...sentence,text:'An HOA.',start:0,end:2}],[{text:'An',start:0,end:.2},{text:'H',start:.55,end:.8},{text:'O',start:.8,end:1},{text:'A.',start:1,end:1.3}],{HOA:'H O A'})).toEqual([]);
  expect(detectAudioFindings([{...sentence,text:'A database. ID.'}],[{text:'A',start:1,end:1.1},{text:'database.',start:1.1,end:1.4},{text:'ID.',start:1.4,end:1.7}],{ID:'ID'})).toEqual([]);
  expect(detectAudioFindings([{...sentence,text:'ID.',start:0,end:1},{...sentence,sentence:3,text:'ID.',start:2,end:3}],[{text:'ID.',start:0,end:.6},{text:'ID.',start:2,end:2.6}],{ID:'ID'})).toEqual([]);
  expect(()=>detectAudioFindings([sentence],[{text:'ID',start:NaN,end:1}])).toThrow('ASR words');
  // the reviewer judged "A." then "I" with no gap natural (2026-11-30); a period on the final letter or an audible gap still fails.
  expect(detectAudioFindings([{...sentence,text:'An AI researcher.',start:0,end:2}],[{text:'An',start:0,end:.2},{text:'A.',start:.2,end:.4},{text:'I',start:.4,end:.6},{text:'researcher.',start:.6,end:1}],{AI:'A I'})).toEqual([]);
  expect(detectAudioFindings([{...sentence,text:'An AI researcher.',start:0,end:2}],[{text:'An',start:0,end:.2},{text:'A',start:.2,end:.4},{text:'I.',start:.4,end:.6},{text:'researcher.',start:.6,end:1}],{AI:'A I'})[0]!.issue).toContain('break:');
  expect(detectAudioFindings([{...sentence,text:'An AI researcher.',start:0,end:2}],[{text:'An',start:0,end:.2},{text:'A.',start:.2,end:.4},{text:'I',start:.9,end:1.1},{text:'researcher.',start:1.1,end:1.5}],{AI:'A I'})[0]!.issue).toContain('gap:');
  expect(detectAudioFindings([{...sentence,text:'ID.',start:0,end:1},{...sentence,sentence:3,text:'Research.',start:1.1,end:2}],[{text:'ID.',start:.8,end:1.3},{text:'Research.',start:1.3,end:1.8}],{ID:'ID'})).toEqual([]);
  expect(detectAudioFindings([sentence],[])[0]!.issue).toContain('no ASR words');
});
test('audio calibration normalizes long words, requires a voice-relative outlier and respects clauses',()=>{
  const words=Array.from({length:200},(_,i)=>({text:'community',start:i,end:i+.72}));
  words.push({text:'database',start:200,end:200.73},{text:'home',start:201,end:202.8});
  const sentence={beat:'core',sentence:1,text:words.map(w=>w.text).join(' '),start:0,end:203};
  const report=analyzeAudio([sentence],words);
  expect(report.calibration.median_seconds_per_unit).toBeCloseTo(.08);
  expect(report.findings.filter(f=>f.issue.startsWith('drag:')).map(f=>f.word)).toEqual(['home']);
  const clause={beat:'proof',sentence:1,text:'Evidence, then ID.',start:0,end:3};
  const commaWords=[{text:'Evidence.',start:0,end:.3},{text:'then',start:.8,end:1},{text:'ID.',start:1,end:1.4}];
  expect(detectAudioFindings([clause],commaWords,{ID:'ID'})).toEqual([]);
  expect(detectAudioFindings([clause],[commaWords[0]!,{...commaWords[1]!,start:.91},commaWords[2]!],{ID:'ID'})[0]!.issue).toContain('0.6s at an authored clause boundary');
  const phrase={...clause,text:'A database ID.'};
  expect(detectAudioFindings([phrase],[{text:'A',start:0,end:.1},{text:'database,',start:.1,end:.5},{text:'ID.',start:.5,end:1}],{ID:'I D'})[0]!.issue).toContain('clause boundary before spelled letters');
  expect(detectAudioFindings([{...phrase,end:1}],[{text:'A',start:0,end:.1},{text:'database',start:.1,end:.5},{text:'ID.',start:.5,end:3}],{ID:'ID'})).toEqual([]);
  expect(detectAudioFindings([{...phrase,end:1}],[{text:'A',start:0,end:.1},{text:'database',start:.1,end:.5},{text:'ID.',start:1.3,end:1.8}],{ID:'ID'})).toEqual([]);
  expect(detectAudioFindings([clause],[{text:'Evidence',start:0,end:.2},{text:'.',start:.2,end:.3},{text:'then',start:.8,end:1},{text:'ID.',start:1,end:1.4}],{ID:'ID'})).toEqual([]);
  expect(analyzeAudio([phrase],[{text:'A',start:0,end:.1},{text:'database',start:.1,end:.83},{text:'ID.',start:.83,end:1.3}],{ID:'ID'},report.calibration).findings).toEqual([]);
  // a production video a05: a late ASR boundary makes "master," long only by squeezing "association"; that is misalignment, not drag.
  const umbrella={beat:'a05',sentence:3,text:'or master, association.',start:0,end:3};
  const late=[{text:'or',start:0,end:.2},{text:'master,',start:.2,end:1.59},{text:'association.',start:1.59,end:1.84}];
  expect(analyzeAudio([umbrella],late,{},report.calibration).findings).toEqual([]);
  const real=[late[0]!,late[1]!,{text:'association.',start:1.59,end:2.5}];
  expect(analyzeAudio([umbrella],real,{},report.calibration).findings.map(f=>f.word)).toEqual(['master,']);
});
test('audio audit command accepts no rendering options',()=>{
  expect(parseArgs(['audit']).command).toBe('audit');
  expect(()=>parseArgs(['audit','--profile','drive'])).toThrow('unknown flags');
});
test('title position uses the element box and four-pixel tolerance',()=>{
  const frame=empty();frame.titles=[{...box,x:112,y:56}];expect(lintFrame(frame,1)).toEqual([]);
  frame.titles[0]!.x=113;expect(lintFrame(frame,1).map(f=>f.rule)).toEqual([1]);
});
test('title-only geometry is centered without weakening headings beside other content',()=>{
  const frame=empty();frame.titles=[{...box,x:108,y:460}];
  frame.titleBlock={selector:'#title-block',x:108,y:460,w:1704,h:160,centeredText:true};
  expect(lintFrame(frame,1)).toEqual([]);
  frame.titleBlock.x+=5;expect(lintFrame(frame,1).map(f=>f.rule)).toEqual([1]);
  frame.titleBlock.x-=5;frame.titleBlock.y+=5;expect(lintFrame(frame,1).map(f=>f.rule)).toEqual([1]);
  frame.titleBlock.y-=5;frame.titleBlock.centeredText=false;expect(lintFrame(frame,1).map(f=>f.rule)).toEqual([1]);
  delete frame.titleBlock;frame.cards=[{...box,texts:['Case file'],cast:true}];
  expect(lintFrame(frame,1).map(f=>f.rule)).toEqual([1]);
  frame.titles[0]!.y=60;expect(lintFrame(frame,1)).toEqual([]);
});
test('card groups beside case files center in their lane with a four-pixel tolerance',()=>{
  const frame=empty();
  frame.laneGroups=[{selector:'#shot',x:992,y:426,w:480,h:204,laneX:652,laneWidth:1160}];
  expect(lintFrame(frame,1)).toEqual([]);
  frame.laneGroups[0]!.x+=4;expect(lintFrame(frame,1)).toEqual([]);
  frame.laneGroups[0]!.x+=1;expect(lintFrame(frame,1).map(f=>f.rule)).toEqual([14]);
  frame.laneGroups[0]!.x=652;expect(lintFrame(frame,1).map(f=>f.rule)).toEqual([14]);
  frame.laneGroups[0]!.x=1332;expect(lintFrame(frame,1).map(f=>f.rule)).toEqual([14]);
  frame.laneGroups[0]={selector:'#secondary-shot',x:1264,y:426,w:480,h:204,laneX:1196,laneWidth:616};
  expect(lintFrame(frame,1)).toEqual([]);
});
test('lane probe measures the producer group, including unrevealed cards, not forged metadata',async()=>{
  let shifted=0;
  const make=(id:string,x:number,hidden=false)=>({id,localName:'div',className:'',dataset:{videoLane:'forged'},parentElement:null,childNodes:[],
    getBoundingClientRect:()=>({x:x+(id==='later'?shifted:0),y:426,left:x+(id==='later'?shifted:0),top:426,right:x+480+(id==='later'?shifted:0),bottom:630,width:480,height:204}),
    closest:()=>null,querySelector:()=>null,matches:()=>false,hasAttribute:()=>false,contains:()=>false,hidden});
  const world=make('world',0),first=make('first',720),later=make('later',1264,true),forged=make('forged',1332);
  const elements=[world,first,later,forged],groups=new WeakMap([[world,{parts:[first,later],x:652,width:1160,overflow:0}]]);
  const context=vm.createContext({window:{VideoLayouts:{laneGroup:(el:typeof world)=>groups.get(el),isScreenDecoration:()=>false}},document:{querySelectorAll:()=>elements},CSS:{escape:(s:string)=>s},SVGElement:class {},Node:{TEXT_NODE:3},
    getComputedStyle:(el:typeof world)=>({display:'block',visibility:'visible',opacity:el.hidden?'0':'1',color:'rgb(0, 0, 0)',backgroundColor:'transparent',borderWidth:'0',borderRadius:'0'})});
  vm.runInContext(await Bun.file(new URL('./lint-probe.js',import.meta.url)).text(),context);
  const probe=()=>context.window.__createVideoLintProbe([]);
  expect(probe().laneGroups).toEqual([{selector:'#world',x:720,y:426,w:1024,h:204,laneX:652,laneWidth:1160}]);
  expect(lintFrame(probe(),1)).toEqual([]);
  shifted=10;expect(lintFrame(probe(),1).map(f=>f.rule)).toEqual([14]);
});
test('probe measures trusted title-only blocks and refuses forged attributes or other occupying content',async()=>{
  let trusted=true,occupying=false,offset=0;
  type Bounds={x:number;y:number;left:number;top:number;right:number;bottom:number;width:number;height:number};
  const bounds=(x:number,y:number,width:number,height:number):Bounds=>({x,y,left:x,top:y,right:x+width,bottom:y+height,width,height});
  type TextNode={nodeType:number;textContent:string;owner:{getBoundingClientRect:()=>Bounds}};
  const host={id:'host'},elements=new Map<string,object>();
  const make=(id:string,kind:string,box:Bounds)=>{
    const el={id,localName:kind,parentElement:host,className:'',dataset:{videoTitle:''},childNodes:[] as TextNode[],getBoundingClientRect:()=>box,
      closest:()=>null,querySelector:()=>null,hasAttribute:()=>false,contains:(other:unknown):boolean=>other===el,
      matches:(query:string)=>kind==='h2'&&query==='[data-video-title],h1,h2'||id==='card'&&query==='.vk-card,[data-video-card],[data-video-cast]'};
    if(id!=='card')el.childNodes=[{nodeType:3,textContent:id,owner:el}];
    elements.set(`#${id}`,el);return el;
  };
  const heading=make('heading','h2',bounds(108,440,1704,80)),subtitle=make('subtitle','p',bounds(108,576,1704,64)),card=make('card','div',bounds(108,180,480,696));
  const context=vm.createContext({window:{VideoLayouts:{isScreenDecoration:()=>false,isChecklistMark:()=>false,titleOnlyBlock:(el:unknown)=>trusted&&el===heading?[heading,subtitle]:undefined}},document:{
    querySelectorAll:()=>occupying?[heading,subtitle,card]:[heading,subtitle],querySelector:(query:string)=>elements.get(query),
    createRange:()=>{let node:TextNode;return {selectNodeContents:(value:TextNode)=>{node=value;},getClientRects:()=>{const b=node.owner.getBoundingClientRect();return [bounds(760+(node.owner===heading?offset:0),b.y,400,b.height)];}};}
  },CSS:{escape:(value:string)=>value},SVGElement:class {},Node:{TEXT_NODE:3},getComputedStyle:()=>({display:'block',visibility:'visible',opacity:'1',fontSize:'64',color:'rgb(0, 0, 0)',backgroundColor:'transparent',borderWidth:'0',borderRadius:'0',stroke:'none',fill:'none'})});
  vm.runInContext(await Bun.file(new URL('./lint-probe.js',import.meta.url)).text(),context);
  const probe=()=>context.window.__createVideoLintProbe([]);
  expect(probe().titleBlock).toMatchObject({x:108,y:440,w:1704,h:200,centeredText:true});
  expect(lintFrame(probe(),1)).toEqual([]);
  offset=10;expect(lintFrame(probe(),1).map(f=>f.rule)).toEqual([1]);offset=0;
  trusted=false;expect(probe().titleBlock).toBeUndefined();expect(lintFrame(probe(),1).map(f=>f.rule)).toEqual([1]);
  trusted=true;occupying=true;expect(probe().titleBlock).toBeUndefined();
});
test('rendered navigation labels must fit their duration-proportional segment',async()=>{
  let needed=372,available=181,label='When something goes wrong';
  const bounds=(width:number)=>({x:108,y:982,left:108,top:982,right:108+width,bottom:1016,width,height:34});
  const el={id:'recovery-nav',dataset:{videoChapter:'recovery'},localName:'div',className:'vk-chapter-label',parentElement:null,
    childNodes:[{nodeType:3,get textContent(){return label;}}],getBoundingClientRect:()=>bounds(available),
    closest:(query:string)=>query.includes('.vk-chapter-label')?el:null,querySelector:()=>null,
    matches:(query:string)=>query==='.vk-chapter-label',hasAttribute:()=>false,contains:(other:unknown)=>other===el};
  const context=vm.createContext({window:{},document:{querySelectorAll:()=>[el],querySelector:()=>el,
    createRange:()=>({selectNodeContents:()=>{},getClientRects:()=>[bounds(needed)]})},
    CSS:{escape:(s:string)=>s},SVGElement:class {},Node:{TEXT_NODE:3},
    getComputedStyle:()=>({display:'block',visibility:'visible',opacity:'1',fontSize:'28',color:'rgb(0, 0, 0)',backgroundColor:'transparent',borderWidth:'0',borderRadius:'0'})});
  vm.runInContext(await Bun.file(new URL('./lint-probe.js',import.meta.url)).text(),context);
  const lint=()=>lintFrame(context.window.__createVideoLintProbe([]),1);
  expect(lint()).toEqual([{rule:13,time:1,selector:'#recovery-nav',message:'Chapter recovery navigation label "When something goes wrong" needs 372.0px; segment has 181.0px available. Set a shorter chapters[].nav (or shorten title), then rerun narrate, compose and lint.'}]);
  label='Recovery';needed=120;expect(lint()).toEqual([]);
  needed=181;expect(lint()).toEqual([]);
  available=180.5;expect(lint().map(f=>f.rule)).toEqual([13]);
});
test('visible text minimum excludes only chapter progress labels',()=>{
  const frame=empty();frame.texts=[{...text,fontSize:27}];expect(lintFrame(frame,1)[0]!.rule).toBe(2);
  frame.texts[0]!.progress=true;expect(lintFrame(frame,1)).toEqual([]);
  frame.texts=[text];expect(lintFrame(frame,1)).toEqual([]);
});
test('reserved band catches text and painted boxes, not progress',()=>{
  const frame=empty();frame.texts=[{...text,y:870}];expect(lintFrame(frame,2)[0]!.rule).toBe(3);
  frame.texts=[{...text,y:982}];expect(lintFrame(frame,2)).toEqual([]);
  frame.texts=[{...text,y:900,progress:true}];expect(lintFrame(frame,2)).toEqual([]);
  frame.painted=[{...box,y:875,h:20}];expect(lintFrame(frame,2)[0]!.rule).toBe(3);
});
test('visible card requires visible non-whitespace text',()=>{
  const frame=empty();frame.cards=[{...box,texts:[],cast:false}];expect(lintFrame(frame,3)[0]!.rule).toBe(4);
  frame.cards[0]!.texts=[' '];expect(lintFrame(frame,3)[0]!.rule).toBe(4);
  frame.cards[0]!.texts=['First line'];expect(lintFrame(frame,3)).toEqual([]);
});
test('holds need more than 1.5 seconds of consecutive sampled cast-only state',()=>{
  const sample=(time:number,onlyCast=true)=>({time,onlyCast});
  expect(lintHolds([0,.5,1,1.5].map(t=>sample(t)))).toEqual([]);
  expect(lintHolds([0,.5,1,1.5,2].map(t=>sample(t)))[0]).toMatchObject({rule:5,time:0});
  expect(lintHolds([sample(0),sample(.5),sample(1,false),sample(1.5),sample(2)])).toEqual([]);
  const frame=empty();frame.cards=[{...box,texts:['Home'],cast:true}];frame.texts=[text];
  expect(onlyCast(frame)).toBe(true);
  frame.texts.push({...text,selector:'#claim',x:700});expect(onlyCast(frame)).toBe(false);
  expect(onlyCast(empty())).toBe(false);
});
test('connector lines allow a short single segment, but reject jogs and curves',()=>{
  const frame=empty();frame.paths=[{selector:'#path',d:'M 0 0 L 20 0',matrix:[1,0,0,1,0,0]}];
  expect(lintFrame(frame,4)).toEqual([]);
  frame.paths[0]!.d='M 0 0 L 100 0 L 100 20';expect(lintFrame(frame,4)[0]!.rule).toBe(6);
  frame.paths[0]!.d='M0 0 C 0 20 20 20 20 0';expect(lintFrame(frame,4)[0]!.rule).toBe(6);
  expect(pathPoints('m10 10 h50 v50 l50 0')).toEqual([[10,10],[60,10],[60,60],[110,60]]);
  expect(pathPoints('M0 0 L10 0',[2,0,0,2,100,50])).toEqual([[100,50],[120,50]]);
  expect(pathPoints('M0 0 L10 0 L10 0 L100 0')).toEqual([[0,0],[100,0]]);
  frame.paths[0]!.d='M0 0 L10 0 L100 0';expect(lintFrame(frame,4)).toEqual([]);
});
test('connector segments must remain horizontal or vertical after transforms',()=>{
  const frame=empty();frame.paths=[{selector:'#path',d:'M0 0 L64 120',matrix:[1,0,0,1,0,0]}];
  expect(lintFrame(frame,4).map(f=>f.message)).toEqual(['Connector has a diagonal segment; every segment must be horizontal or vertical.']);
  frame.paths[0]!.d='M0 0 H100 V100';expect(lintFrame(frame,4)).toEqual([]);
  frame.paths[0]!.matrix=[1,1,0,1,0,0];expect(lintFrame(frame,4).some(f=>f.message.includes('diagonal'))).toBe(true);
  frame.paths[0]!.d='M0 0 L10 0';frame.paths[0]!.matrix=[1,0,0,1,0,0];expect(lintFrame(frame,4)).toEqual([]);
});
test('connector intersection handles diagonal crossings and edge-only attachment',()=>{
  const frame=empty();frame.cards=[{...box,texts:['Card'],cast:false}];
  frame.paths=[{selector:'#path',d:'M 0 270 L 100 270',matrix:[1,0,0,1,0,0]}];expect(lintFrame(frame,4)).toEqual([]);
  frame.paths[0]!.d='M0 0 L700 700';expect(lintFrame(frame,4).some(f=>f.message.includes('intersects'))).toBe(true);
  frame.paths[0]!.d='M0 500 L700 500';expect(lintFrame(frame,4)).toEqual([]);
});
test('code-only snake labels require visible plain words in the same card',()=>{
  const frame=empty();frame.texts=[{...text,text:'needs_agent'}];frame.cards=[{...box,texts:['needs_agent'],cast:false}];
  expect(lintFrame(frame,5)[0]!.rule).toBe(8);
  frame.cards[0]!.texts.push('Needs research');expect(lintFrame(frame,5)).toEqual([]);
  frame.cards[0]!.texts=['needs_agent'];frame.texts.push({...text,card:'#elsewhere',text:'Needs research'});
  expect(lintFrame(frame,5).some(f=>f.rule===8)).toBe(true);
  frame.cards[0]!.texts=['Cedar Grove Association','needs_agent'];
  expect(lintFrame(frame,5).some(f=>f.rule===8)).toBe(true);
  frame.cards[0]!.texts.push('Needs AI research');expect(lintFrame(frame,5)).toEqual([]);
  frame.texts=[{...text,text:'custom_status',labelPeers:[]}];frame.cards[0]!.texts=['Entity name','custom_status'];
  expect(lintFrame(frame,5).some(f=>f.rule===8)).toBe(true);
  frame.texts[0]!.labelPeers=['Custom status'];expect(lintFrame(frame,5)).toEqual([]);
});
test('status translations come only from project board declarations, including in code',()=>{
  const labels=statusLabelsFromManifest({beats:[{shots:[{layout:'board',options:[{code:'awaiting_review',label:'Awaiting human review'}]}]}]});
  expect(labels).toEqual({awaiting_review:['Awaiting human review']});
  expect(statusLabelsFromManifest({beats:[{}]})).toEqual({});
  expect(()=>statusLabelsFromManifest({beats:[{shots:[{layout:'board',options:[{code:'awaiting_review'}]}]}]})).toThrow();
  const frame=empty();frame.texts=[{...text,text:'awaiting_review',code:true}];frame.cards=[{...box,texts:['Unrelated name','awaiting_review'],cast:false}];
  expect(lintFrame(frame,1)).toEqual([]);
  expect(lintFrame(frame,1,labels).some(f=>f.rule===8)).toBe(true);
  frame.cards[0]!.texts.push('Awaiting human review');expect(lintFrame(frame,1,labels)).toEqual([]);
});
test('samples use measured global sentence boundaries',()=>{
  expect(sentenceSamples({total_seconds:10,beats:[{sentences:[{start:1,end:3},{start:4,end:7}]}]})).toEqual([1.5,2.8,4.5,6.8]);
});
test('numeric-position heuristic inspects position argument, not tween duration',()=>{
  // Synthetic parser output isolates the pure rule from the project-local Acorn loader.
  const literal={type:'Literal',value:2,start:0,end:1,loc:{start:{line:1}}};
  const call=(method:string,args:object[])=>({type:'CallExpression',callee:{type:'MemberExpression',property:{name:method}},arguments:args});
  const source='<script>2</script>';
  expect(lintNumericPositions(source,'section',()=>call('to',[{}, {duration:2},literal]))[0]!.rule).toBe(7);
  expect(lintNumericPositions(source,'section',()=>call('fromTo',[{},{},{},literal]))[0]!.rule).toBe(7);
  expect(lintNumericPositions(source,'section',()=>call('add',[{},literal]))[0]!.rule).toBe(7);
  expect(lintNumericPositions(source,'section',()=>call('set',[{}, {},{type:'CallExpression',callee:{name:'cue'}}]))).toEqual([]);
  expect(lintNumericPositions('<!-- generated by create-video compose; edit video.json -->'+source,'section',()=>call('add',[{},literal]))).toEqual([]);
});
test('arrow glyphs are forbidden in every visible text context',()=>{
  for(const arrow of ['→','⟶','➔','->','=>','←']){
    const frame=empty();frame.texts=[{...text,text:`Before ${arrow} after`}];
    expect(lintFrame(frame,1).find(f=>f.rule===9)?.message).toContain(arrow);
  }
});
test('markers and custom triangular arrowheads fail, kit shapes and decorative triangles do not',()=>{
  const frame=empty();frame.arrows=[{selector:'#marker',kind:'marker'},{selector:'#line',kind:'marker-attribute'}];
  expect(lintFrame(frame,1).map(f=>f.rule)).toEqual([9,9]);
  frame.arrows=[{selector:'#head',kind:'shape',points:[[100,50],[86,42],[86,58]],routeEndpoints:[[100,50]]}];
  expect(lintFrame(frame,1).map(f=>f.rule)).toEqual([9]);
  frame.arrows[0]!.kit=true;expect(lintFrame(frame,1)).toEqual([]);
  frame.arrows[0]!.kit=false;frame.arrows[0]!.routeEndpoints=[];expect(lintFrame(frame,1)).toEqual([]);
  frame.arrows=[{selector:'#path-head',kind:'shape',d:'M100 50 L86 42 L86 58 Z',routeEndpoints:[[100,50]]}];
  expect(lintFrame(frame,1).map(f=>f.rule)).toEqual([9]);
  frame.arrows=[{selector:'#v-head',kind:'shape',d:'M86 42 L100 50 L86 58',routeEndpoints:[[100,50]]}];
  expect(lintFrame(frame,1).map(f=>f.rule)).toEqual([9]);
});

test('case-file codes need their own visible plain label, even for a non-snake code',()=>{
  const frame=empty();frame.texts=[{...text,text:'lead',caseCode:true,caseLabels:[]}];frame.cards=[{...box,texts:['12 Cedar Grove Lane','Home','lead'],cast:true}];
  expect(lintFrame(frame,1).some(f=>f.rule===8)).toBe(true);
  frame.texts[0]!.caseLabels=['needs_agent'];expect(lintFrame(frame,1).some(f=>f.rule===8)).toBe(true);
  frame.texts[0]!.caseLabels=['Lead'];expect(lintFrame(frame,1)).toEqual([]);
  const labels=statusLabelsFromManifest({cast:{home:{status:{label:'Lead',code:'lead'}}},beats:[{shots:[{layout:'title',castUpdate:[{status:{label:'Validated',code:'validated'}}]}]}]});
  expect(labels).toEqual({lead:['Lead'],validated:['Validated']});
});

test('rendered reveal checks flag a row visible before its cue and missing after settle',()=>{
  const manifest=validateCompose({id:'demo',title:'Demo',audience:'Members',voice:'trevor',chapters:[{id:'intro',title:'Intro'}],beats:[{id:'a01',chapter:'intro',narration:['Lead, then ready.'],storyboard:'Fixed board',shots:[{layout:'board',options:[{id:'lead',label:'Lead',at:{sentence:0,phrase:'Lead'}},{id:'ready',label:'Ready',at:{sentence:0,phrase:'ready'}}],highlights:[]}]}]});
  const timeline=buildTimeline(manifest,[{id:'a01',duration:6,sentences:[{text:'Lead, then ready.',start:1,end:5}]}]),samples=revealSamples(manifest,timeline);
  const before=samples.find(sample=>sample.path.endsWith('options[1]')&&!sample.visible)!,after=samples.find(sample=>sample.path===before.path&&sample.visible)!;
  const frame={...empty(),reveals:[{path:before.path,visible:true}]};
  expect(lintFrame(frame,before.time,{},samples)).toEqual([{rule:10,time:before.time,selector:before.path,message:`Row visible before its cue at ${before.cue.toFixed(3)}s (sample ${before.time.toFixed(3)}s).`}]);
  expect(lintFrame(frame,after.time,{},samples)).toEqual([]);
  frame.reveals[0]!.visible=false;
  expect(lintFrame(frame,before.time,{},samples)).toEqual([]);
  expect(lintFrame(frame,after.time,{},samples)[0]).toMatchObject({rule:10,selector:before.path});
  expect(lintFrame(empty(),after.time,{},samples)[0]).toMatchObject({rule:10,selector:before.path});
  const retained:Frame={...empty(),reveals:[{path:before.path,visible:true,reused:true}]};
  expect(lintFrame(retained,before.time,{},samples)).toEqual([]);
  retained.reveals![0]!.visible=false;
  expect(lintFrame(retained,after.time,{},samples)[0]).toMatchObject({rule:10,selector:before.path});
});

test('repeat list identities use labels without ids and skip reveal checks',()=>{
  const rows=[{label:'Pickup',value:2,at:{sentence:0}},{label:'Loan',value:5,at:{sentence:0,phrase:'loan'}}],chart={layout:'bars',rows,max:5,unit:'days',ticks:[{value:0,label:'0'},{value:5,label:'5'}]};
  const manifest=validateCompose({id:'demo',title:'Demo',audience:'Members',voice:'trevor',chapters:[{id:'intro',title:'Intro'}],beats:[{id:'a01',chapter:'intro',narration:['Pickup and loan.','The same chart.'],storyboard:'Compare',shots:[chart,{...chart,at:{sentence:1},rows:rows.map(({at,...row})=>row)}]}]});
  const timeline=buildTimeline(manifest,[{id:'a01',duration:8,sentences:[{text:'Pickup and loan.',start:1,end:3},{text:'The same chart.',start:4,end:7}]}]);
  expect(revealSamples(manifest,timeline)).toHaveLength(4);
  expect(revealSamples(manifest,timeline).every(sample=>sample.path.startsWith('beats.a01.shots[0].rows'))).toBe(true);
});

test('pop lint samples custom timeline cues and rejects one-frame opacity and color changes',async()=>{
  let time=0,smooth=false,fadePaint=false;
  const host={id:'intro-shot-0',dataset:{videoCue:'0',videoShot:'beats.custom.shots[0]'}};
  const ancestor={parentElement:null},el={id:'custom-card',localName:'div',parentElement:ancestor,childNodes:[{nodeType:3,textContent:'Custom claim'}],getBoundingClientRect:()=>({width:100,height:100})};
  const context=vm.createContext({window:{
    videoTimeline:{total_seconds:4,chapters:[{id:'intro',start:1,end:4}]},
    __timelines:{intro:{getChildren:()=>[{startTime:()=>.25}]}},
    __player:{renderSeek:(t:number)=>{time=t;}}
  },document:{querySelectorAll:(query:string)=>query==='body *'?[el]:[host]},CSS:{escape:(s:string)=>s},
  getComputedStyle:(node:unknown)=>{
    if(node===ancestor)return {display:'block',visibility:'visible',opacity:'.25'};
    const progress=smooth?Math.max(0,Math.min(1,(time-1.25)/.45)):Number(time>=1.25);
    return {display:'block',visibility:'visible',opacity:fadePaint?'1':String(progress),backgroundColor:fadePaint?`rgba(255, 255, 255, ${1-progress})`:`rgb(${255*(1-progress)}, 255, 255)`,borderTopWidth:'0',borderRightWidth:'0',borderBottomWidth:'0',borderLeftWidth:'0'};
  }});
  vm.runInContext(await Bun.file(new URL('./lint-probe.js',import.meta.url)).text(),context);
  const cues=context.window.__createVideoMotionCues();
  expect(cues).toContainEqual({time:1.25,shot:'beats.custom.shots[0]'});
  const popped=context.window.__createVideoPopProbe(cues.find((cue:{time:number})=>cue.time===1.25));
  expect(popped.samples).toBe(20);
  expect(popped.findings).toEqual(expect.arrayContaining([
    expect.objectContaining({rule:11,time:1.25,selector:'#custom-card',message:expect.stringContaining('beats.custom.shots[0]: Opacity')}),
    expect.objectContaining({rule:11,selector:'#custom-card',message:expect.stringContaining('backgroundColor fully changes')})
  ]));
  smooth=true;
  expect(context.window.__createVideoPopProbe({time:1.25,shot:'beats.custom.shots[0]'}).findings).toEqual([]);
  fadePaint=true;el.childNodes.length=0;
  expect(context.window.__createVideoPopProbe({time:1.25,shot:'beats.custom.shots[0]'}).findings).toEqual([]);
  const source=await Bun.file(new URL('./lint.ts',import.meta.url)).text();
  expect(source).toContain('__createVideoMotionCues()');
  expect(source).toContain('__createVideoPopProbe(cue)');
  expect(source).toContain('findings.push(...pop.findings)');
});

test('constancy lint catches per-shot rebuilds and preserves stable atoms and intentional case-file dims',async()=>{
  let time=0,mode='rebuild',keyed=false;
  const progress=()=>Math.max(0,Math.min(1,(time-2)/.45));
  const bounds=(y=200)=>({x:100,y,width:300,height:40});
  const file={id:'case-file',localName:'div',parentElement:null,dataset:{videoCaseFile:''}};
  const hosts=[0,2].map((cue,i)=>({id:`intro-shot-${i}`,get dataset(){return {videoCue:String(cue),videoShot:`beats.a01.shots[${i}]`,videoHypotheticalShot:String(i===1&&mode==='dim')};}}));
  const make=(id:string,next:boolean)=>{
    const el={
      id,localName:'div',parentElement:file,
      get dataset(){return keyed?{videoKey:next?'second-key':'first-key'}:{};},
      get textContent(){return next&&mode==='text'?'Changed row':'Retained rule';},
      get childNodes(){return mode==='shape-dip'||mode==='container-dip'?[]:[{nodeType:3,textContent:el.textContent,owner:el}];},
      getBoundingClientRect:()=>bounds(mode==='move'&&time>=2&&time<2.6?208:next?(mode==='geometry'?240:200+16*(1-progress())):200),
      closest:(query:string)=>query==='[data-video-case-file]'?file:null
    };
    return el;
  };
  const old=make('first-shot-row',false),next=make('second-shot-row',true);
  const context=vm.createContext({window:{
    videoTimeline:{total_seconds:5,chapters:[{id:'intro',start:0,end:5}]},
    __player:{renderSeek:(t:number)=>{time=t;}}
  },document:{
    querySelectorAll:(query:string)=>query==='body *'?(mode==='replace'?[time<2?old:next]:mode==='rebuild'||mode==='text'||mode==='geometry'?[old,next]:[old]):hosts,
    createRange:()=>{let node:{owner:typeof old};return {selectNodeContents:(n:typeof node)=>{node=n;},getClientRects:()=>[node.owner.getBoundingClientRect()]};}
  },CSS:{escape:(s:string)=>s},getComputedStyle:(el:unknown)=>{
    let alpha=1;
    if(el===file)alpha=mode==='dim'?1-.55*progress():(mode==='parent-dip'&&time>=2&&time<2.6 ? .7 : 1);
    else if(mode==='rebuild'||mode==='text'||mode==='geometry')alpha=el===old?1-Math.max(0,Math.min(1,(time-2)/.3)):progress();
    else if((mode==='dip'||mode==='shape-dip'||mode==='container-dip')&&time>=2&&time<2.6)alpha=.2;
    else if(mode==='late-dip'&&time>=2.7&&time<2.8)alpha=.2;
    else if(mode==='replace')alpha=el===old?1:progress();
    return {display:'block',visibility:'visible',opacity:String(alpha),color:'rgb(0, 0, 0)',backgroundColor:mode==='shape-dip'?'rgb(255, 255, 255)':'transparent',borderTopWidth:'0',borderRightWidth:'0',borderBottomWidth:'0',borderLeftWidth:'0'};
  }});
  vm.runInContext(await Bun.file(new URL('./lint-probe.js',import.meta.url)).text(),context);
  const boundary=context.window.__createVideoConstancyBoundaries()[0];
  expect(boundary).toMatchObject({time:2,shot:'beats.a01.shots[1]',end:5,hypotheticalTransition:false});
  const rebuilt=context.window.__createVideoConstancyProbe(boundary);
  expect(rebuilt.samples).toBeGreaterThanOrEqual(27);
  expect(rebuilt.findings).toEqual([expect.objectContaining({rule:12,selector:'#first-shot-row',message:expect.stringContaining('beats.a01.shots[1]: Unchanged text')})]);
  expect(rebuilt.findings[0].time).toBeGreaterThan(2);
  keyed=true;
  expect(context.window.__createVideoConstancyProbe(boundary).findings[0].selector).toBe('[data-video-key="first-key"]');
  for(const changed of ['stable','text','geometry','dim','container-dip']){
    mode=changed;
    const current=context.window.__createVideoConstancyBoundaries()[0];
    expect(context.window.__createVideoConstancyProbe(current).findings).toEqual([]);
  }
  mode='dim';
  expect(context.window.__createVideoConstancyProbe({...boundary,hypotheticalTransition:false}).findings).not.toEqual([]);
  mode='parent-dip';
  expect(context.window.__createVideoConstancyProbe({...boundary,hypotheticalTransition:true}).findings).not.toEqual([]);
  for(const changed of ['dip','late-dip','move','replace','shape-dip']){
    mode=changed;
    expect(context.window.__createVideoConstancyProbe(boundary).findings).not.toEqual([]);
  }
  const source=await Bun.file(new URL('./lint.ts',import.meta.url)).text();
  expect(source).toContain('__createVideoConstancyBoundaries()');
  expect(source).toContain('__createVideoConstancyProbe(boundary)');
  expect(source).toContain('findings.push(...constancy.findings)');
  expect(source).toContain('constancySamples+=constancy.samples');
  expect(source).toContain('constancy_samples:constancySamples');
});

test('reveal probe emits retained row aliases without exempting newly revealed rows',async()=>{
  const initial='beats.a01.shots[0].options[0]',retained='beats.a01.shots[1].options[0]',fresh='beats.a01.shots[1].options[1]';
  const make=(dataset:Record<string,string>)=>({
    dataset,id:dataset.videoRow,localName:'div',className:'',parentElement:null,childNodes:[],
    getBoundingClientRect:()=>({x:100,y:200,left:100,top:200,right:400,bottom:240,width:300,height:40}),
    closest:()=>null,querySelector:()=>null,matches:()=>false
  });
  const elements=[make({videoRow:initial,videoRows:JSON.stringify([initial,retained]),videoReusedRows:JSON.stringify([retained])}),make({videoRow:fresh})];
  const context=vm.createContext({window:{},document:{querySelectorAll:()=>elements},CSS:{escape:(s:string)=>s},SVGElement:class {},Node:{TEXT_NODE:3},
    getComputedStyle:()=>({display:'block',visibility:'visible',opacity:'1',color:'rgb(0, 0, 0)',backgroundColor:'transparent',borderWidth:'0',borderRadius:'0'})
  });
  vm.runInContext(await Bun.file(new URL('./lint-probe.js',import.meta.url)).text(),context);
  expect(context.window.__createVideoLintProbe([]).reveals).toEqual([
    {path:initial,visible:true,reused:false},{path:retained,visible:true,reused:true},{path:fresh,visible:true,reused:false}
  ]);
});

test('screen decoration identity exempts only producer-owned media from text-card checks',async()=>{
  const make=(id:string,clip:object|null=null,height=100)=>({
    id,dataset:{screenFrame:'',screenCallout:'apply'},localName:'div',className:'',parentElement:null,childNodes:[],
    getBoundingClientRect:()=>({x:100,y:200,left:100,top:200,right:400,bottom:200+height,width:300,height}),
    closest:(query:string)=>query==='[data-screen-frame]'?clip:null,querySelector:()=>null,matches:()=>false,hasAttribute:()=>false,contains:()=>false
  });
  const elements=[make('real-frame'),make('real-callout'),make('custom-forged')],produced=new WeakSet(elements.slice(0,2));
  const context=vm.createContext({window:{VideoLayouts:{isScreenDecoration:(el:object)=>produced.has(el as typeof elements[number])}},document:{querySelectorAll:()=>elements},CSS:{escape:(s:string)=>s},SVGElement:class {},Node:{TEXT_NODE:3},
    getComputedStyle:()=>({display:'block',visibility:'visible',opacity:'1',color:'rgb(0, 0, 0)',backgroundColor:'transparent',borderWidth:'3',borderRadius:'8'})
  });
  vm.runInContext(await Bun.file(new URL('./lint-probe.js',import.meta.url)).text(),context);
  const sample=context.window.__createVideoLintProbe([]);
  expect(sample.cards.map((c:{selector:string})=>c.selector)).toEqual(['#custom-forged']);
  expect(sample.painted.map((c:{selector:string})=>c.selector)).toEqual(['#real-frame','#real-callout','#custom-forged']);
  expect(lintFrame(sample,1)).toEqual([{rule:4,time:1,selector:'#custom-forged',message:'Visible card has no visible text.'}]);
  const video=make('zoomed-video',elements[0]!,800);video.localName='video';elements.push(video);
  const clipped=context.window.__createVideoLintProbe([]);
  expect(clipped.painted.find((c:{selector:string})=>c.selector==='#zoomed-video')).toMatchObject({y:200,h:100});
  expect(lintFrame(clipped,1).filter(f=>f.rule===3)).toEqual([]);
});

test('a short verdict after a colon or dash is a pacing finding; longer tails and hyphenated words are not',()=>{
  const narration=["Add eighteen Cedar Grove Lane's separate membership through the community map: validated.","Cedar Grove passes all three: link its organization ID.","The answer \u2014 no HOA found.","About ninety-eight percent were shared.","That's validated."];
  const found=rushedTails({beats:[{id:'a04',chapter:'c',storyboard:'',narration}]});
  expect(found.map(f=>[f.sentence,f.word])).toEqual([[1,'validated'],[3,'no HOA found']]);
  expect(found[0]!.issue).toContain('end the sentence before it');
});

test('illustration paths are exempt from connector geometry; connector paths are not',async()=>{
  const illustration={};
  const path=(id:string,root:object|null)=>({
    id,dataset:{},localName:'path',className:'',parentElement:null,childNodes:[],getAttribute:()=> 'M0 0 C 0 20 20 20 20 0',getScreenCTM:()=>null,getTotalLength:()=>40,
    getBoundingClientRect:()=>({x:100,y:200,left:100,top:200,right:140,bottom:220,width:40,height:20}),
    closest:(query:string)=>query==='[data-video-illustration]'?root:null,querySelector:()=>null,matches:()=>false,hasAttribute:()=>false,contains:()=>false
  });
  const elements=[path('trail',illustration),path('link',null)];
  const context=vm.createContext({window:{},document:{querySelectorAll:()=>elements},CSS:{escape:(s:string)=>s},SVGElement:class {},Node:{TEXT_NODE:3},
    getComputedStyle:()=>({display:'block',visibility:'visible',opacity:'1',color:'rgb(0, 0, 0)',backgroundColor:'transparent',borderWidth:'0',borderRadius:'0',stroke:'rgb(0, 0, 0)',strokeOpacity:'1',strokeDasharray:'none',strokeDashoffset:'0',fill:'none'})
  });
  vm.runInContext(await Bun.file(new URL('./lint-probe.js',import.meta.url)).text(),context);
  const sample=context.window.__createVideoLintProbe([]);
  expect(sample.paths.map((p:{selector:string})=>p.selector)).toEqual(['#link']);
  expect(lintFrame(sample,1).map(f=>[f.rule,f.selector])).toEqual([[6,'#link']]);
});
