import { test, expect } from "bun:test";
import { mkdtemp, mkdir, readFile, writeFile, rm, stat, symlink } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { compose, explainedRules, validateCompose, validateScript } from "./compose.ts";
import { buildTimeline, chapterMetadata, parseArgs } from "./video-logic.ts";
import { spawnSync } from "node:child_process";
import vm from "node:vm";

const base = () => ({ id:"demo",title:"Demo",audience:"Engineers",voice:"trevor",chapters:[{id:"intro",title:"Intro"}],subject:"home",cast:{home:{name:"12 Cedar Grove Lane",label:"Home"}},beats:[{id:"a01",chapter:"intro",narration:["Records then voting.","Read the evidence."],storyboard:"One claim",shots:[{layout:"entities",title:"A complete claim",items:[{id:"claim",name:"A complete claim"}]}] as Record<string, unknown>[]} ] });
function input(shot: Record<string, unknown>) { const m = base(); return {...m,beats:[{...m.beats[0],shots:[shot]}]}; }
test("chapter navigation accepts short labels without changing approved titles",()=>{
  const m=base(),title="When something goes wrong";
  const script={...m,chapters:[{id:"intro",title,nav:"Recovery"}]};
  const validated=validateCompose(script),timeline=buildTimeline(validated,[{id:"a01",duration:8,sentences:m.beats[0]!.narration.map((text,i)=>({text,start:i*4,end:i*4+3}))}]);
  expect(timeline.chapters[0]).toEqual({id:"intro",title,nav:"Recovery",start:0,end:8});
  expect(chapterMetadata(timeline.chapters)).toBe(`;FFMETADATA1\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=0\nEND=8000\ntitle=${title}\n`);
  expect(validateCompose(m).chapters[0]!.nav).toBeUndefined();
  for(const nav of [null,42,"","  ","First\nsecond","Input -> output","AI-generated"]){
    expect(()=>validateCompose({...script,chapters:[{id:"intro",title,nav}]})).toThrow("chapters[0].nav:");
  }
});
test("screen validation requires captured clips, known marks, geometry and increasing sync",async()=>room(async root=>{
  const shot={layout:"screen",clip:"demo",title:"Apply the setting",step:{n:2,of:5},sync:[{mark:"click",at:{sentence:1}}],callouts:[{mark:"click",at:{sentence:1}}],zoom:[{mark:"click",at:{sentence:1},scale:1.6},{at:{sentence:1,edge:"end"},scale:1}]};
  expect(()=>validateCompose(input(shot),root)).toThrow(/capture\/manifest.json.*create-video capture --only demo/);
  await mkdir(join(root,"capture/clips"),{recursive:true});
  const manifest={version:1,states:[{id:"demo",clip:"capture/clips/demo.mp4",kit:3,duration:3,size:[640,360],marks:[{name:"click",t:1,target:{rect:[100,100,160,50],text:"Apply"}}]}]};
  await writeFile(join(root,"capture/manifest.json"),JSON.stringify(manifest));
  // Clips from an older capture pipeline (here kit 3: marks could land on a hover change before the ripple) are refused, never composed.
  expect(()=>validateCompose(input(shot),root)).toThrow(/demo was recorded by an older capture kit.*kit refresh, then run create-video capture --only demo/);
  manifest.states[0]!.kit=4;
  await writeFile(join(root,"capture/manifest.json"),JSON.stringify(manifest));
  expect(()=>validateCompose(input(shot),root)).toThrow(/missing clip.*capture --only demo/);
  await writeFile(join(root,"capture/clips/demo.mp4"),"clip");
  expect(()=>validateCompose(input(shot),root)).not.toThrow();
  for(const field of ["sync","callouts","zoom"])expect(()=>validateCompose(input({...shot,[field]:[{mark:"unknown",at:{sentence:1},...(field==="zoom"?{scale:1.6}:{})}]}),root)).toThrow(`${field}[0].mark: unknown captured mark`);
  expect(()=>validateCompose(input({...shot,sync:[...shot.sync,...shot.sync]}),root)).toThrow("strictly increasing");
  expect(()=>validateCompose(input({...shot,sync:[{mark:"click",at:{sentence:1}},{mark:"click",at:{sentence:0}}]}),root)).toThrow("strictly increasing");
  expect(()=>validateCompose(input({...shot,step:{n:6,of:5}}),root)).toThrow("1 <= n <= of");
  expect(()=>validateCompose(input({...shot,zoom:[{at:{sentence:1},scale:1.6}]}),root)).toThrow("unknown captured mark");
  const callout={mark:"click",at:{sentence:0},until:{sentence:1,phrase:"evidence"}};
  expect(()=>validateCompose(input({...shot,callouts:[callout]}),root)).not.toThrow();
  for(const until of [{sentence:2},{sentence:1,phrase:"missing"},{edge:"later"},null])expect(()=>validateCompose(input({...shot,callouts:[{...callout,until}]}),root)).toThrow(".until");
  for(const until of [{sentence:0},{edge:"start"}])expect(()=>validateCompose(input({...shot,callouts:[{...callout,until}]}),root)).toThrow(".until: must follow the callout's at cue");
  expect(()=>validateCompose(input({...shot,sync:[callout]}),root)).toThrow(".until: unknown property");
  const untitled={...shot,title:undefined};
  expect(()=>validateCompose(input(untitled),root)).toThrow("beats.a01.shots[0].title: a numbered step needs an explicit or inherited chapter heading; add the step's action as title");
  const inherited=input(untitled),first=inherited.beats[0]!;
  inherited.beats=[{...first,shots:[{layout:"title",title:"Apply the setting"}]},{...first,id:"a02",shots:[untitled]}];
  expect(()=>validateCompose(inherited,root)).not.toThrow();
  const sameShot=input(untitled);
  sameShot.beats[0]!.shots=[{layout:"title",title:"Apply the setting"},{...untitled,at:{sentence:1}}];
  expect(()=>validateCompose(sameShot,root)).not.toThrow();
  inherited.chapters.push({id:"next",title:"Next"});
  inherited.beats[1]!.chapter="next";
  expect(()=>validateCompose(inherited,root)).toThrow("beats.a02.shots[0].title: a numbered step needs");
  manifest.states[0]!.marks[0]!.target.rect=[620,100,100,50];
  await writeFile(join(root,"capture/manifest.json"),JSON.stringify(manifest));
  expect(()=>validateCompose(input(shot),root)).toThrow(/captured target rect of mark \S+ \[620,100,100,50\] is outside the \d+x\d+ clip; recapture with h\.move/);
}));
test("compose exposes screen media statically for HyperFrames frame extraction",async()=>room(async root=>{
  await mkdir(join(root,"capture/clips"),{recursive:true});
  const clip=join(root,"capture/clips/demo.mp4");
  const result=spawnSync("ffmpeg",["-v","error","-y","-f","lavfi","-i","color=blue:s=64x36:r=30:d=1","-c:v","libx264",clip],{encoding:"utf8"});
  expect(result.status,result.stderr).toBe(0);
  await writeFile(join(root,"capture/manifest.json"),JSON.stringify({version:1,states:[{id:"demo",clip:"capture/clips/demo.mp4",kit:4,duration:1,size:[64,36],marks:[{name:"view",t:0,target:{rect:[0,0,64,36]}}]}]}));
  const b=base(),m={...b,chapters:[...b.chapters,{id:"next",title:"Next"}],beats:[b.beats[0]!,{...b.beats[0]!,id:"a02",chapter:"next",shots:[{layout:"title",title:"Watch the change"},{layout:"screen",clip:"demo",at:{sentence:1},callouts:[{mark:"view",at:{sentence:1},until:{edge:"end"}}]}]}]};
  await writeFile(join(root,"video.json"),JSON.stringify(m));
  const timeline=buildTimeline(validateCompose(m,root),m.beats.map(beat=>({id:beat.id,duration:8,sentences:beat.narration.map((text,i)=>({text,start:.35+i*3,end:3+i*3}))})));
  await writeFile(join(root,"timeline.json"),JSON.stringify(timeline));
  const early={...b,beats:[{...b.beats[0]!,shots:[{layout:"screen",clip:"demo",callouts:[{mark:"view",at:{sentence:0},until:{sentence:1,edge:"end"}}]},{layout:"entities",at:{sentence:1},items:[{id:"result",name:"Result"}]}]}]};
  await writeFile(join(root,"video.json"),JSON.stringify(early));
  await expect(compose(root)).rejects.toThrow(".until: callout end cue must follow at and fall within its shot");
  await writeFile(join(root,"video.json"),JSON.stringify(m));
  await compose(root);
  const source=await readFile(join(root,"sections/next.html"),"utf8"),tag=source.match(/<video\b[^>]*>/g);
  expect(tag).toHaveLength(1);
  expect(tag![0]).toContain('id="next-shot-1-screen-video"');
  expect(tag![0]).toMatch(/src="screen\/a02-1-[a-f0-9]+\.mp4"/);
  expect(Number(tag![0]!.match(/data-start="([^"]+)"/)![1])).toBeCloseTo(3.35,6);
  expect(tag![0]).toContain('data-media-start="0"');
  expect(Number(tag![0]!.match(/data-duration="([^"]+)"/)![1])).toBeCloseTo(4.65,6);
}));
test("screen tone and beside validate producer PNG geometry, paths and cued callouts",async()=>room(async root=>{
  await mkdir(join(root,"capture/clips"),{recursive:true});await mkdir(join(root,"capture/stills"),{recursive:true});await mkdir(join(root,"sources"));
  await writeFile(join(root,"capture/clips/demo.mp4"),"clip");
  await writeFile(join(root,"capture/manifest.json"),JSON.stringify({version:1,states:[{id:"demo",clip:"capture/clips/demo.mp4",kit:4,duration:3,size:[640,360],marks:[]}]}));
  const png=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jfZkAAAAASUVORK5CYII=","base64");
  await writeFile(join(root,"sources/notice.png"),png);await writeFile(join(root,"capture/stills/demo.png"),png);
  const shot={layout:"screen",clip:"demo",tone:"mistake",beside:{image:"sources/notice.png",title:"Notice",callouts:[{rect:[0,0,1,1],at:{sentence:0}}]}};
  expect(()=>validateCompose(input(shot),root)).not.toThrow();
  expect(()=>validateCompose(input({...shot,beside:{...shot.beside,callouts:[{...shot.beside.callouts[0],until:{sentence:1}}]}}),root)).not.toThrow();
  expect(()=>validateCompose(input({...shot,beside:{...shot.beside,callouts:[{...shot.beside.callouts[0],until:{sentence:0}}]}}),root)).toThrow(".until: must follow the callout's at cue");
  expect(()=>validateCompose(input({...shot,tone:"correct",beside:{image:"capture/stills/demo.png"}}),root)).not.toThrow();
  expect(()=>validateCompose(input({...shot,tone:"warning"}),root)).toThrow(".tone: expected mistake or correct");
  for(const image of ["../notice.png","sources/../notice.png","https://example.com/notice.png","capture/clips/demo.mp4"])expect(()=>validateCompose(input({...shot,beside:{image}}),root)).toThrow(".beside.image: expected sources/");
  expect(()=>validateCompose(input({...shot,beside:{image:"sources/missing.png"}}),root)).toThrow("source PNG is missing");
  await writeFile(join(root,"sources/invalid.png"),"not a PNG");
  expect(()=>validateCompose(input({...shot,beside:{image:"sources/invalid.png"}}),root)).toThrow("expected a PNG");
  await symlink(new URL("./templates/project/kit/fonts/Geist-Regular.ttf",import.meta.url).pathname,join(root,"sources/escape.png"));
  expect(()=>validateCompose(input({...shot,beside:{image:"sources/escape.png"}}),root)).toThrow("escapes project through a symlink");
  for(const rect of [[0,0,2,1],[-1,0,1,1],[0,0,0,1],[0,0,1,2]])expect(()=>validateCompose(input({...shot,beside:{...shot.beside,callouts:[{rect,at:{sentence:0}}]}}),root)).toThrow(/\.rect/);
  expect(()=>validateCompose(input({...shot,beside:{...shot.beside,callouts:[{rect:[0,0,1,1]}]}}),root)).toThrow(".at: requires a narration cue");
  expect(()=>validateCompose(input({...shot,beside:{...shot.beside,unknown:true}}),root)).toThrow(".unknown: unknown property");
}));
test("mistakes and checklist validate words, optional identities, cues and the seven-row ceiling",()=>{
  const mistakes={layout:"mistakes",items:[{mistake:"Save too soon",fix:"Choose the kind first",at:{sentence:0}},{id:"review",mistake:"Skip review",fix:"Read the preview",at:{sentence:1}}]};
  const checklist={layout:"checklist",items:[{id:"choose",text:"Choose the kind",at:{sentence:0}},{text:"Read the preview",at:{sentence:1}}]};
  for(const shot of [mistakes,checklist])expect(()=>validateCompose(input(shot))).not.toThrow();
  for(const shot of [mistakes,checklist])expect(()=>validateCompose(input({...shot,items:shot.items.map(({at,...item})=>item)}))).toThrow("lists with 2+ rows require");
  expect(()=>validateCompose(input({layout:"checklist",items:Array.from({length:8},(_,i)=>({text:`Row ${i}`,at:{sentence:0}}))}))).toThrow("expected 1..7 items");
  expect(()=>validateCompose(input({layout:"mistakes",items:[{mistake:"Save too soon"}]}))).toThrow(".fix: expected nonempty");
  expect(()=>validateCompose(input({layout:"checklist",items:[{text:"Wrong -> right"}]}))).toThrow("arrows are not allowed");
  expect(()=>validateCompose(input({layout:"checklist",items:[{id:"same",text:"One",at:{sentence:0}},{id:"same",text:"Two",at:{sentence:1}}]}))).toThrow(".id: duplicate id");
});
const layouts = [
  {layout:"title",title:"One claim",hero:true},
  {layout:"entities",items:[{id:"one",name:"One",at:{sentence:0}}],links:[],arrange:"row"},
  {layout:"pipeline",cast:["home"],from:"home",steps:[{id:"records",name:"Records",at:{sentence:0,phrase:"Records"}}]},
  {layout:"board",cast:["home"],options:[{id:"lead",label:"Lead",code:"lead",rule:"One source"}],highlights:[{option:"lead",at:{sentence:0}}],recap:{sentence:1}},
  {layout:"stat",value:"97.6%",label:"Shared memberships",qualifier:"Measured November 2026"},
  {layout:"bars",rows:[{label:"Known",value:95.65,display:"95.65%"}],max:100,unit:"%",ticks:[{value:0,label:"0"},{value:100,label:"100%"}],target:{value:95,label:"Target 95%"}},
  {layout:"code",caption:"Lookup",lines:[{text:"community = cedar"}],highlight:{line:0,at:{sentence:1}}},
  {layout:"conflict",first:{name:"Cedar Grove"},second:{name:"Cedar Ridge",detail:"Competing primary"},label:"Conflict"},
  {layout:"ranked",items:[{id:"one",name:"First candidate"}],cutoff:5,outside:{name:"Outside",at:{sentence:1}},notes:[{title:"Cutoff",text:"First five"}]},
  {layout:"regions",cast:["home"],outer:{name:"Community"},inner:{name:"Plat"},member:"home"},
  {layout:"compare",left:{title:"Before",lines:["One source"]},right:{title:"After",lines:["Independent evidence"]},verdict:"Validated"},
  {layout:"mistakes",items:[{mistake:"Skip review",fix:"Read the preview"}]},
  {layout:"checklist",items:[{text:"Read the preview"}]},
  {layout:"custom",file:"custom/a01-1.html"},
];
test("compose accepts every v1 layout and CLI command", () => {
  for (const shot of layouts) expect(validateCompose(input(shot)).beats[0]!.shots[0]!.layout).toBe(shot.layout);
  expect(parseArgs(["compose"]).command).toBe("compose");
});
test("compose rejects malformed layouts with an exact field path", () => {
  const cases: [Record<string, unknown>, RegExp][] = [
    [{layout:"missing"},/beats.a01.shots\[0\].layout/],
    [{layout:"title",title:"Claim",typo:true},/\.typo: unknown property/],
    [{layout:"title",title:"Claim",at:{sentence:0}},/first shot must start/],
    [{layout:"entities",cast:["unknown"],items:[]},/unknown cast member/],
    [{layout:"entities",items:[{id:"one",name:"One"}],links:[{from:"one",to:"missing"}]},/links need distinct/],
    [{layout:"pipeline",steps:Array.from({length:6},(_,i)=>({id:`step${i}`,name:`Step ${i}`}))},/split.*shots/],
    [{layout:"pipeline",cast:["home"],steps:Array.from({length:5},(_,i)=>({id:`step${i}`,name:`Step ${i}`}))},/including cast; split into two shots/],
    [{layout:"code",caption:"Lookup",lines:[{text:"input -> output"}]},/arrows are not allowed/],
    [{layout:"title",title:"Input \u2192 output"},/arrows are not allowed/],
    [{layout:"entities",arrange:"column",items:Array.from({length:4},(_,i)=>({id:`item${i}`,name:`Item ${i}`}))},/column fits at most three/],
    [{layout:"board",options:[{id:"ai",label:"needs_agent"}],highlights:[]},/plain-language label/],
    [{layout:"board",options:[{id:"lead",label:"Lead"}],highlights:[{option:"wrong",at:{sentence:0}}]},/unknown board option/],
    [{layout:"stat",value:"2",label:"Value",qualifier:"report.md:35"},/plain words/],
    [{layout:"bars",rows:[{label:"A",value:101}],max:100,unit:"%",ticks:[]},/bar exceeds max/],
    [{layout:"code",caption:"Lookup",lines:[{text:"one",at:{sentence:0,phrase:"not spoken"}}]},/exact substring/],
    [{layout:"code",caption:"Lookup",lines:[{text:"one"}],highlight:{line:1,at:{sentence:0}}},/line index/],
    [{layout:"regions",outer:{name:"Outer"},inner:{name:"Inner"},member:"home"},/member must be listed/],
    [{layout:"custom",file:"../escape.html"},/expected custom/],
  ];
  for (const [shot,error] of cases) expect(()=>validateCompose(input(shot))).toThrow(error);
});

test("compose refuses production/meta labels case-insensitively with the exact field and fix", () => {
  for (const label of ["Synthetic narration: Phonon", "SYNTHETIC VOICE", "AI-generated", "AI generated voice", "Text-to-speech", "text to speech", "Internal briefing", "Internal operator briefing", "Narrated by Trevor"]) {
    expect(() => validateCompose(input({layout:"title",title:"Subject",subtitle:label}))).toThrow("beats.a01.shots[0].subtitle: remove production/meta labels from on-screen text");
  }
});

test("compose checks nested visible copy, not just title subtitles", () => {
  const cases: [Record<string, unknown>, string][] = [
    [{layout:"title",title:"AI-generated"}, "title"],
    [{layout:"entities",items:[{id:"one",name:"One",detail:"Synthetic voice"}]}, "items[0].detail"],
    [{layout:"entities",items:[{id:"one",name:"One"}],links:[{from:"home",to:"one",label:"Internal briefing"}]}, "links[0].label"],
    [{layout:"code",caption:"Narrated by Trevor",lines:[{text:"One"}]}, "caption"],
    [{layout:"code",caption:"Code",lines:[{text:"Text-to-speech"}]}, "lines[0].text"],
    [{layout:"compare",left:{title:"Before",lines:["Synthetic voice"]},right:{title:"After",lines:["Done"]}}, "left.lines[0]"],
    [{layout:"stat",value:"1",label:"Synthetic narration",qualifier:"Invented example"}, "label"],
    [{layout:"title",title:"Subject",castUpdate:[{cast:"home",at:{sentence:0},add:["Internal operator briefing"]}]}, "castUpdate[0].add[0]"],
    [{layout:"title",title:"Subject",castUpdate:[{cast:"home",at:{sentence:0},status:{label:"Internal briefing",code:"pending"}}]}, "castUpdate[0].status.label"],
  ];
  for (const [shot, field] of cases) expect(() => validateCompose(input(shot))).toThrow(`beats.a01.shots[0].${field}: remove production/meta labels from on-screen text`);
  const m=base();
  expect(() => validateCompose({...m,cast:{home:{...m.cast.home,label:"Synthetic narration"}}})).toThrow("cast.home.label: remove production/meta labels from on-screen text");
  expect(() => validateCompose({...m,cast:{home:{...m.cast.home,detail:"For shared code"}}} as never)).toThrow("cast.home.detail: case files show only name and label; move this fact into evidence");
});

test("ordinary content words, source qualifiers, IDs and narration cues are not meta labels", () => {
  for (const content of ["Draft", " DRAFT ", "Placeholder", "AI draft charge", "Draft a response", "Synthetic data", "Internal records", "Voice settings", "A placeholder in the form", "Invented example"]) {
    expect(() => validateCompose(input({layout:"title",title:content}))).not.toThrow();
  }
  const m=input({layout:"entities",items:[{id:"draft",name:"AI draft charge",at:{sentence:0,phrase:"synthetic narration"}}]});
  m.beats[0]!.narration[0]="Explain synthetic narration as a topic.";
  expect(() => validateCompose(m)).not.toThrow();
});

test("opening title yields to the subject at its measured cue by 6 seconds", async()=>room(async root=>{
  const m=base(),shots=[{layout:"title",title:"A claim"},{layout:"entities",title:"The subject",at:{sentence:1},items:[{id:"claim",name:"A complete claim"}]}];
  const script={...m,beats:[{...m.beats[0],shots}]};
  await writeFile(join(root,"video.json"),JSON.stringify(script));
  for(const cue of [5.9,6,6.5]){
    await writeFile(join(root,"timeline.json"),JSON.stringify(buildTimeline(validateCompose(script),[{id:"a01",duration:8,sentences:[{text:script.beats[0]!.narration[0]!,start:.35,end:5.5},{text:script.beats[0]!.narration[1]!,start:cue,end:7.3}]}])));
    if(cue<=6)expect((await compose(root)).shots).toBe(2);
    else await expect(compose(root)).rejects.toThrow("beats.a01.shots[0]: title holds 6.5 s; show the subject (real page, diagram) by 6 s and let narration explain over it");
  }
}));

test("consecutive opening titles cannot restart the allowance, even across chapters", async()=>room(async root=>{
  const m=base(),script={...m,chapters:[...m.chapters,{id:"next",title:"Next"}],beats:[
    {...m.beats[0],narration:["First title."],shots:[{layout:"title",title:"First"}]},
    {...m.beats[0],id:"a02",chapter:"next",narration:["Second title."],shots:[{layout:"title",title:"Second"}]},
  ]};
  await writeFile(join(root,"video.json"),JSON.stringify(script));
  await writeFile(join(root,"timeline.json"),JSON.stringify(buildTimeline(validateCompose(script),script.beats.map(b=>({id:b.id,duration:4,sentences:[{text:b.narration[0]!,start:.35,end:3.3}]})))));
  await expect(compose(root)).rejects.toThrow("beats.a02.shots[0]: title holds 8 s;");
}));

test("a lone opening title uses its measured end, while a subject shot may hold longer", async()=>room(async root=>{
  const m=input({layout:"title",title:"Only title"});
  await writeFile(join(root,"video.json"),JSON.stringify(m));
  await expect(compose(root)).rejects.toThrow("title holds 8 s;");
  await writeFile(join(root,"video.json"),JSON.stringify(base()));
  expect((await compose(root)).shots).toBe(1);
}));

test("the worked catalog keeps its opening subject and source qualifier without production labels", async()=>{
  const m=validateCompose(JSON.parse(await readFile(new URL("./templates/examples/catalog.video.json",import.meta.url),"utf8")));
  expect(m.beats[0]!.shots[0]!.subtitle).toBe("One invented library reservation");
  expect(m.beats[0]!.shots[1]!).toMatchObject({layout:"entities",at:{sentence:0,phrase:"Nora"}});
});

test("script-only gates use the same measured opening deadline without captured clips", () => {
  const m=base(), b=m.beats[0]!, script={...m,beats:[
    {...b,shots:[{layout:"entities",items:[{id:"claim",name:"Claim"}]}]},
    {...b,id:"a02",shots:[{layout:"screen",clip:"missing",callouts:[{mark:"left",at:{sentence:0}},{mark:"right",at:{sentence:1}}]}]},
    {...b,id:"a03",shots:[{layout:"screen",clip:"missing",title:"Apply",step:{n:1,of:1}}]},
    {...b,id:"a04",shots:[{layout:"mistakes",items:[{mistake:"Skip review",fix:"Check the result"}]}]},
    {...b,id:"a05",shots:[{layout:"checklist",items:[{text:"Saved"}]}]},
  ]};
  expect(()=>validateScript(script)).not.toThrow();
  const timeline=buildTimeline(validateScript(script),script.beats.map(row=>({id:row.id,duration:4,sentences:row.narration.map((text,i)=>({text,start:.1+i*2,end:.5+i*2}))})));
  expect(()=>validateScript(script,timeline)).toThrow("first real app screen starts at 4 s");
  expect(()=>validateScript({...script,beats:[{...script.beats[0]!,shots:[{layout:"title",title:"Synthetic narration"}]},...script.beats.slice(1)]})).toThrow(/production\/meta labels/);
});

test("how-to compose requires orientation before steps and both recovery and recap layouts", async()=>room(async root=>{
  await mkdir(join(root,"capture/clips"),{recursive:true});
  await writeFile(join(root,"capture/clips/demo.mp4"),"clip");
  await writeFile(join(root,"capture/manifest.json"),JSON.stringify({version:1,states:[{id:"demo",clip:"capture/clips/demo.mp4",kit:4,duration:1,size:[64,36],marks:[{name:"left",t:.25,target:{rect:[0,0,20,20]}},{name:"right",t:.5,target:{rect:[30,0,20,20]}}]}]}));
  const m=base(), beat=m.beats[0]!;
  const orientation={layout:"screen",title:"Find the page regions",clip:"demo",callouts:[{mark:"left",at:{sentence:0}},{mark:"right",at:{sentence:1}}]};
  const step={layout:"screen",title:"Apply the setting",clip:"demo",step:{n:1,of:1}};
  const mistakes={layout:"mistakes",items:[{mistake:"Skip review",fix:"Check the result"}]}, checklist={layout:"checklist",items:[{text:"Saved successfully"}]};
  const run=async(shots:Record<string,unknown>[])=>{
    await writeFile(join(root,"video.json"),JSON.stringify({...m,beats:shots.map((shot,i)=>({...beat,id:`a0${i+1}`,shots:[shot]}))}));
    return compose(root);
  };
  await expect(run([{layout:"title",title:"Start"},orientation,step,mistakes,checklist])).rejects.toThrow("remove the standalone opening title card; show the real app screen immediately and overlay its title. See skills/create-video/references/howto-best-practices.md (R1)");
  for(const callouts of [[],orientation.callouts.slice(0,1),Array(5).fill(orientation.callouts[0])]){
    await expect(run([{...orientation,callouts},step,mistakes,checklist])).rejects.toThrow("add an orientation screen shot before the first numbered step");
  }
  await expect(run([{...orientation,sync:[{mark:"left",at:{sentence:0}}]},step,mistakes,checklist])).rejects.toThrow("(R4)");
  await expect(run([step,orientation,mistakes,checklist])).rejects.toThrow("(R4)");
  await expect(run([orientation,step,checklist])).rejects.toThrow("add a mistakes shot with mistake/recovery pairs. See skills/create-video/references/howto-best-practices.md (R8)");
  await expect(run([orientation,step,mistakes])).rejects.toThrow("add a checklist shot for the final recap. See skills/create-video/references/howto-best-practices.md (R8)");
  await expect(run([orientation,step])).rejects.toThrow("add a mistakes shot with mistake/recovery pairs and a checklist shot");
}));

test("how-to first screen uses measured global time with a 3-second inclusive boundary", async()=>room(async root=>{
  await mkdir(join(root,"capture/clips"),{recursive:true});
  const encoded=spawnSync("ffmpeg",["-v","error","-y","-f","lavfi","-i","color=blue:s=64x36:r=30:d=1","-c:v","libx264",join(root,"capture/clips/demo.mp4")],{encoding:"utf8"});
  expect(encoded.status,encoded.stderr).toBe(0);
  await writeFile(join(root,"capture/manifest.json"),JSON.stringify({version:1,states:[{id:"demo",clip:"capture/clips/demo.mp4",kit:4,duration:1,size:[64,36],marks:[{name:"left",t:.25,target:{rect:[0,0,20,20]}},{name:"right",t:.5,target:{rect:[30,0,20,20]}}]}]}));
  const m=base(), first=m.beats[0]!, shots=[
    {layout:"screen",title:"Where to work",clip:"demo",sync:[],callouts:[{mark:"left",at:{sentence:0}},{mark:"right",at:{sentence:1}}]},
    {layout:"screen",title:"Apply the setting",clip:"demo",step:{n:1,of:1}},
    {layout:"mistakes",items:[{mistake:"Skip review",fix:"Check the result"}]},
    {layout:"checklist",items:[{text:"Saved successfully"}]},
  ];
  for(const offset of [0,3,3.01]){
    const script={...m,chapters:[...m.chapters,{id:"next",title:"Task"}],beats:[first,...shots.map((shot,i)=>({...first,id:`a0${i+2}`,chapter:"next",shots:[shot]}))]};
    // Offset zero starts directly on the screen; nonzero crosses a chapter boundary.
    if(offset===0){script.beats.shift();script.chapters.shift();}
    const timeline=buildTimeline(validateCompose(script,root),script.beats.map(b=>({id:b.id,duration:b.id==="a01"?offset:4,sentences:b.narration.map((text,i)=>({text,start:.1+i*(b.id==="a01"?1:2),end:.5+i*(b.id==="a01"?1:2)}))})));
    await writeFile(join(root,"video.json"),JSON.stringify(script));
    await writeFile(join(root,"timeline.json"),JSON.stringify(timeline));
    if(offset<=3)expect((await compose(root)).shots).toBe(script.beats.length);
    else await expect(compose(root)).rejects.toThrow("first real app screen starts at 3.01 s; move it to at most 3 s of measured time and let the title overlay it. See skills/create-video/references/howto-best-practices.md (R1)");
  }
}));

test("every new multi-row list requires cues, including board options but not axis ticks",()=>{
  const shots=[
    {layout:"board",options:[{id:"lead",label:"Lead"},{id:"ready",label:"Ready"}],highlights:[]},
    {layout:"entities",items:[{id:"one",name:"One"},{id:"two",name:"Two"}]},
    {layout:"pipeline",steps:[{id:"one",name:"One"},{id:"two",name:"Two"}]},
    {layout:"bars",rows:[{label:"One",value:1},{label:"Two",value:2}],max:2,unit:"s",ticks:[{value:0,label:"0"},{value:2,label:"2"}]},
    {layout:"code",caption:"Record",lines:[{text:"one"},{text:"two"}]},
    {layout:"ranked",cutoff:5,items:[{id:"one",name:"One"},{id:"two",name:"Two"}]},
    {layout:"ranked",cutoff:5,items:[{id:"one",name:"One"}],notes:[{title:"One",text:"First"},{title:"Two",text:"Second"}]},
  ];
  for(const shot of shots)expect(()=>validateCompose(input(shot))).toThrow(/beats.a01.shots\[0\]\.(options|items|steps|rows|lines|notes)\[0\].at: lists with 2\+ rows require/);
  expect(()=>validateCompose(input({...shots[0],options:[{id:"lead",label:"Lead",at:{sentence:0}},{id:"ready",label:"Ready"}]}))).toThrow(/options\[1\].at/);
  expect(()=>validateCompose(input(layouts[5]!))).not.toThrow();
});

test("board highlights cannot precede an option, including phrase order within one sentence",()=>{
  const options=[{id:"lead",label:"Lead",at:{sentence:0,phrase:"voting"}}];
  expect(()=>validateCompose(input({layout:"board",options,highlights:[{option:"lead",at:{sentence:0,phrase:"Records"}}]}))).toThrow(/highlights\[0\].at: highlight cannot precede/);
  expect(()=>validateCompose(input({layout:"board",options:[{...options[0],at:{sentence:1}}],highlights:[{option:"lead",at:{sentence:0,edge:"end"}}]}))).toThrow(/highlight cannot precede/);
  expect(()=>validateCompose(input({layout:"board",options,highlights:[{option:"lead",at:{}}]}))).toThrow(/highlight cannot precede/);
});

test("a fully revealed ordered list can return without cues across beats",async()=>room(async root=>{
  const b=base(),options=[{id:"lead",label:"Lead",at:{sentence:0}},{id:"ready",label:"Ready",at:{sentence:1}}],repeat=options.map(({at,...option})=>option);
  const m={...b,beats:[{...b.beats[0],shots:[{layout:"board",options,highlights:[]}]},{...b.beats[0],id:"a02",shots:[{layout:"board",options:repeat,highlights:[]}]}]};
  expect(()=>validateCompose(m)).not.toThrow();
  await writeFile(join(root,"video.json"),JSON.stringify(m));
  await writeFile(join(root,"timeline.json"),JSON.stringify(buildTimeline(validateCompose(m),m.beats.map(beat=>({id:beat.id,duration:8,sentences:beat.narration.map((text,i)=>({text,start:.35+i*3,end:3+i*3}))})))));
  await compose(root);
  const source=await readFile(join(root,"sections/intro.html"),"utf8"),shots=JSON.parse(source.match(/shots:(.*),cast:/)![1]!);
  expect(shots[0].reusedLists).toEqual([]);expect(shots[1].reusedLists).toEqual(["options"]);
  m.beats[1]!.shots[0]!.options.reverse();
  expect(()=>validateCompose(m)).toThrow(/beats.a02.shots\[0\].options\[0\].at/);
}));

test("a reused board only carries rules an earlier highlight explained",()=>{
  const options=[{id:"lead",label:"Lead",rule:"One source"},{id:"none",label:"No HOA found",rule:"No candidates"}];
  const first={layout:"board",options,highlights:[{option:"lead",at:{sentence:0}}]},second={layout:"board",options,highlights:[]},changed={layout:"board",options:[{...options[0],rule:"Reworded"},options[1]],highlights:[]};
  const m={beats:[{id:"a01",shots:[first]},{id:"a02",shots:[second,changed]}]} as unknown as Parameters<typeof explainedRules>[0];
  const explained=explainedRules(m);
  expect(explained.get(first)).toEqual([]);expect(explained.get(second)).toEqual(["lead"]);expect(explained.get(changed)).toEqual([]);
});

test("compose preserves option and first-highlight cues for the board runtime",async()=>room(async root=>{
  const options=[{id:"lead",label:"Lead",code:"lead",rule:"Read records",at:{sentence:0,phrase:"Records"}},{id:"ready",label:"Ready",code:"ready",rule:"Start voting",at:{sentence:0,phrase:"voting"}}],highlights=[{option:"lead",at:{sentence:1}}];
  await writeFile(join(root,"video.json"),JSON.stringify(input({layout:"board",options,highlights})));await compose(root);
  const source=await readFile(join(root,"sections/intro.html"),"utf8"),shots=JSON.parse(source.match(/shots:(.*),cast:/)![1]!);
  expect(shots[0]).toMatchObject({shotPath:"beats.a01.shots[0]",options,highlights});
}));
async function room(run: (root: string) => Promise<void>) {
  const root=await mkdtemp(join(tmpdir(),"create-video-compose-test-"));
  try { const m=base();await writeFile(join(root,"video.json"),JSON.stringify(m));await writeFile(join(root,"timeline.json"),JSON.stringify(buildTimeline(validateCompose(m),[{id:"a01",duration:8,sentences:[{text:m.beats[0]!.narration[0]!,start:0.35,end:3},{text:m.beats[0]!.narration[1]!,start:3.35,end:7.3}]}])));await run(root); }
  finally {await rm(root,{recursive:true,force:true});}
}
test("generation is byte-identical, escapes script text and does not rewrite unchanged files", async()=>room(async root=>{
  const m=input({layout:"entities",title:"A </script> & claim",items:[{id:"claim",name:"A claim"}]});await writeFile(join(root,"video.json"),JSON.stringify(m));
  expect(await compose(root)).toEqual({chapters:1,shots:1,changed:1});
  const file=join(root,"sections/intro.html"),first=await readFile(file),before=(await stat(file)).mtimeMs;
  expect(first.toString()).toStartWith("<!-- generated by create-video compose; edit video.json -->");
  expect(first.toString()).toContain("\\u003c/script>");expect(first.toString()).toContain("VideoLayouts.renderChapter");
  expect((await compose(root)).changed).toBe(0);expect(await readFile(file)).toEqual(first);expect((await stat(file)).mtimeMs).toBe(before);
}));
test("compose removes obsolete generated chapters and byte-identical starter sections",async()=>room(async root=>{
  await compose(root);
  const starter=await readFile(join(import.meta.dir,"templates/project/sections/intro.html"));
  await writeFile(join(root,"sections/starter.html"),starter);
  await writeFile(join(root,"sections/notes.txt"),"Not an HTML section");
  const b=base(),m={...b,chapters:[{id:"next",title:"Next"}],beats:[{...b.beats[0],chapter:"next"}]};
  await writeFile(join(root,"video.json"),JSON.stringify(m));
  await writeFile(join(root,"timeline.json"),JSON.stringify(buildTimeline(validateCompose(m),[{id:"a01",duration:8,sentences:m.beats[0]!.narration.map((text,i)=>({text,start:.35+i*3,end:3+i*3}))}])));
  expect(await compose(root)).toEqual({chapters:1,shots:1,changed:3});
  await expect(readFile(join(root,"sections/intro.html"))).rejects.toMatchObject({code:"ENOENT"});
  await expect(readFile(join(root,"sections/starter.html"))).rejects.toMatchObject({code:"ENOENT"});
  expect(await readFile(join(root,"sections/notes.txt"),"utf8")).toBe("Not an HTML section");
  expect(await readFile(join(root,"sections/next.html"),"utf8")).toStartWith("<!-- generated by create-video compose;");
  expect((await compose(root)).changed).toBe(0);
}));
test("compose refuses every unknown authored section before writing or deleting anything",async()=>room(async root=>{
  await compose(root);
  const current=join(root,"sections/intro.html"),before=await readFile(current);
  const obsolete=join(root,"sections/old.html");await writeFile(obsolete,before);
  const m=input({layout:"entities",title:"An updated claim",items:[{id:"claim",name:"An updated claim"}]});await writeFile(join(root,"video.json"),JSON.stringify(m));
  const starter=await readFile(join(import.meta.dir,"templates/project/sections/intro.html"));
  for(const [name,source] of [["manual.html",Buffer.from("<template>Keep this authored scene</template>")],["edited-starter.html",Buffer.concat([starter,Buffer.from("\n")])]] as const){
    const file=join(root,"sections",name);await writeFile(file,source);
    await expect(compose(root)).rejects.toThrow(`sections/${name}: not a current chapter`);
    expect(await readFile(file)).toEqual(source);
    expect(await readFile(current)).toEqual(before);
    expect(await readFile(obsolete)).toEqual(before);
    await rm(file);
  }
}));
test("custom fragments are included, symlink escapes and stale/out-of-shot timings fail before writes",async()=>room(async root=>{
  await mkdir(join(root,"custom"));const fragment='<div id="intro-custom">Custom claim</div><script>tl.set(parent,{opacity:1},VideoKit.cue(chapterId,beatId,{sentence:0}));</script>';
  await writeFile(join(root,"custom/a01-1.html"),fragment);await writeFile(join(root,"video.json"),JSON.stringify(input({layout:"custom",file:"custom/a01-1.html"})));
  await compose(root);const file=join(root,"sections/intro.html"),before=await readFile(file,"utf8");expect(before).toContain("Custom claim");expect(before).toContain(JSON.stringify(fragment).replaceAll("<","\\u003c"));expect(before.match(/<template>/g)).toHaveLength(1);expect(before.match(/<\/template>/g)).toHaveLength(1);
  const outside=`${root}-outside.html`;await symlink(outside,join(root,"custom/escape.html"));await writeFile(outside,"outside");
  try {await writeFile(join(root,"video.json"),JSON.stringify(input({layout:"custom",file:"custom/escape.html"})));await expect(compose(root)).rejects.toThrow(/escapes project/);}
  finally {await rm(outside);}
  const bad=base();bad.beats[0]!.narration[0]="Changed narration";await writeFile(join(root,"video.json"),JSON.stringify(bad));await expect(compose(root)).rejects.toThrow(/stale narration timing/);expect(await readFile(file,"utf8")).toBe(before);
  const m=base();const shots=[{layout:"title",title:"First"},{layout:"entities",at:{sentence:1},items:[{id:"late",name:"Late",at:{sentence:0}}]}];await writeFile(join(root,"video.json"),JSON.stringify({...m,beats:[{...m.beats[0],shots}]}));await expect(compose(root)).rejects.toThrow(/item cue must fall inside/);
}));

test("pipeline and board effects follow narration order", async()=>room(async root=>{
  const shot={layout:"pipeline",steps:[{id:"voting",name:"Voting",at:{sentence:1}},{id:"records",name:"Records",at:{sentence:0}}]};
  await writeFile(join(root,"video.json"),JSON.stringify(input(shot)));
  await expect(compose(root)).rejects.toThrow(/pipeline item cues must be in narration order/);
  const board={layout:"board",options:[{id:"lead",label:"Lead"}],highlights:[{option:"lead",at:{sentence:1}}],recap:{sentence:0}};
  await writeFile(join(root,"video.json"),JSON.stringify(input(board)));
  await expect(compose(root)).rejects.toThrow(/recap must follow every highlight/);
}));

test("item cues omitted in a later shot inherit that shot, not the beat", async()=>room(async root=>{
  const m=base(),shots=[{layout:"title",title:"First claim"},{layout:"code",at:{sentence:1},caption:"Lookup",lines:[{text:"community = cedar"}]}];
  await writeFile(join(root,"video.json"),JSON.stringify({...m,beats:[{...m.beats[0],shots}]}));
  expect((await compose(root)).shots).toBe(2);
}));

test("layout runtime preserves geometry, keyed shot constancy and spoken rule reveals",()=>{
  const result=spawnSync(process.execPath,[new URL("./templates/project/check-kit.mjs",import.meta.url).pathname],{encoding:"utf8"});
  expect(result.stderr).toBe("");
  expect(result.status).toBe(0);
  expect(result.stdout).toContain("keyed object constancy");
  expect(result.stdout).toContain("spoken rule reveals");
  expect(result.stdout).toContain("changed/new/removed objects");
});

test("rise entrance lasts 0.45s and moves the whole element",async()=>{
  const calls:{from:Record<string,number>;vars:Record<string,number>;at:number}[]=[],context=vm.createContext({window:{},gsap:{set(){}}});
  vm.runInContext(await readFile(new URL("./templates/project/kit/motion.js",import.meta.url),"utf8"),context);
  const M=context.window.VideoMotion;
  M.enter({fromTo(_el:unknown,from:Record<string,number>,vars:Record<string,number>,at:number){calls.push({from,vars,at});}}, {}, 2);
  expect(calls).toHaveLength(1);
  expect(calls[0]!.vars.duration).toBeGreaterThanOrEqual(.405);
  expect(calls[0]!.from).toMatchObject({opacity:0,y:16});
  expect(calls[0]!.vars).toMatchObject({opacity:1,y:0,immediateRender:false});
  expect(calls[0]!.at).toBe(2);
});

test("board highlight and every layout use shared animated visible changes",()=>{
  const result=spawnSync(process.execPath,[new URL("./templates/project/check-kit.mjs",import.meta.url).pathname],{encoding:"utf8"});
  expect(result.stderr).toBe("");
  expect(result.status).toBe(0);
});

test("case-file schema validates subject, evidence, updates and hypothetical safety",()=>{
  const m=base();
  expect(()=>validateCompose({...m,subject:undefined})).toThrow(/subject: required/);
  expect(()=>validateCompose({...m,cast:{home:{name:"Home",status:{label:"needs_agent",code:"needs_agent"}}}})).toThrow(/plain-language label/);
  // A status label alone is enough; the code is only needed where a board matches it (the reviewer, 2026-12-02: "reviewing" under "In review" is noise).
  expect(()=>validateCompose({...m,cast:{home:{name:"Home",status:{label:"In review"}}}})).not.toThrow();
  expect(()=>validateCompose({...m,cast:{home:{name:"Home",status:{label:"In review",code:"Bad Code"}}}})).toThrow(/lowercase safe identifier/);
  expect(()=>validateCompose(input({layout:"title",title:"Claim",castUpdate:[{cast:"missing",at:{sentence:0},add:["Record"]}]}))).toThrow(/unknown cast/);
  expect(()=>validateCompose(input({layout:"title",title:"Claim",castUpdate:[{cast:"home",add:["Record"]}]}))).toThrow(/requires a cue/);
  expect(()=>validateCompose(input({layout:"title",title:"Claim",castUpdate:[{cast:"home",at:{sentence:0},add:[{text:"Record",kind:"maybe"}]}]}))).toThrow(/support, against or missing/);
  expect(()=>validateCompose(input({layout:"title",title:"Claim",hypothetical:"If instead no records existed",castUpdate:[{cast:"home",at:{sentence:0},status:{label:"No HOA found",code:"no_hoa_found"}}]}))).toThrow(/hypothetical cannot change the subject/);
  const other={...m,cast:{...m.cast,other:{name:"Another home",label:"Home"}},beats:[{...m.beats[0],shots:[{layout:"title",title:"Alternative",cast:["other"],hypothetical:"If instead another home had no records",castUpdate:[{cast:"other",at:{sentence:0},status:{label:"No HOA found",code:"no_hoa_found"}}]}]}]};
  expect(validateCompose(other).subject).toBe("home");
  expect(()=>validateCompose({...other,beats:[{...m.beats[0],shots:[{layout:"board",cast:["other"],options:[{id:"lead",label:"Lead"}],highlights:[]}]}]})).toThrow(/hypothetical banner/);
});

test("case-file state accumulates across shots and chapters with deterministic reset",async()=>room(async root=>{
  const b=base(),m={...b,chapters:[{id:"intro",title:"Intro"},{id:"next",title:"Next"},{id:"end",title:"End"}],cast:{home:{...b.cast.home,status:{label:"Collecting evidence",code:"collecting"},evidence:["Address received"]}},beats:[
    {...b.beats[0],shots:[{layout:"entities",title:"Intake",items:[{id:"intake",name:"Intake"}],castUpdate:[{cast:"home",at:{sentence:0},add:["Tax parcel"]},{cast:"home",at:{sentence:1},status:{label:"Lead",code:"lead"},add:[{text:"Official proof absent",kind:"missing"}]}]}]},
    {id:"a02",chapter:"next",storyboard:"One claim",narration:["An official record proves it.","Begin again."],shots:[{layout:"title",title:"Proof",castUpdate:[{cast:"home",at:{sentence:0},remove:["Official proof absent"],add:["Official proof"],status:{label:"Validated",code:"validated"}},{cast:"home",at:{sentence:1},reset:true}]}]},
    {id:"a03",chapter:"end",storyboard:"One claim",narration:["A fresh case."],shots:[{layout:"title",title:"Fresh",castUpdate:[{cast:"home",at:{sentence:0},add:[{text:"Different source",kind:"against"}]}]}]}
  ]};
  await writeFile(join(root,"video.json"),JSON.stringify(m));
  await writeFile(join(root,"timeline.json"),JSON.stringify(buildTimeline(validateCompose(m),m.beats.map(beat=>({id:beat.id,duration:8,sentences:beat.narration.map((text,i)=>({text,start:.35+i*3,end:3+i*3}))})))));
  expect((await compose(root)).changed).toBe(3);
  const sources=await Promise.all(["intro","next","end"].map(id=>readFile(join(root,`sections/${id}.html`),"utf8")));
  const initial=sources.map(source=>JSON.parse(source.match(/,cast:(.*),subject:/)![1]!));
  expect(initial[0].home.evidence).toEqual([{text:"Address received",kind:"support"}]);
  expect(initial[1].home).toMatchObject({status:{label:"Lead",code:"lead"},evidence:[{text:"Address received",kind:"support"},{text:"Tax parcel",kind:"support"},{text:"Official proof absent",kind:"missing"}]});
  expect(initial[2].home.evidence).toEqual([]);expect(initial[2].home.status).toBeUndefined();
  expect(sources[0]).toContain('"castEvents"');expect(sources[1]).toContain('"code":"validated"');
  expect((await compose(root)).changed).toBe(0);
  expect(await Promise.all(["intro","next","end"].map(id=>readFile(join(root,`sections/${id}.html`),"utf8")))).toEqual(sources);
}));

test("case-file mutations reject absent removals, duplicate evidence, overflow and unordered cues",async()=>room(async root=>{
  for(const [updates,error] of [
    [[{cast:"home",at:{sentence:0},remove:["Missing"]}],/evidence is not present/],
    [[{cast:"home",at:{sentence:0},add:["Same"]},{cast:"home",at:{sentence:1},add:["Same"]}],/already present/],
    [[{cast:"home",at:{sentence:0},add:["One","Two","Three","Four","Five","Six"]},{cast:"home",at:{sentence:1},add:["Seven"]}],/at most six/],
    [[{cast:"home",at:{sentence:1},add:["Later"]},{cast:"home",at:{sentence:0},add:["Earlier"]}],/narration order/],
  ] as const){
    await writeFile(join(root,"video.json"),JSON.stringify(input({layout:"entities",title:"Claim",items:[{id:"claim",name:"Claim"}],castUpdate:updates})));
    await expect(compose(root)).rejects.toThrow(error);
  }
}));
