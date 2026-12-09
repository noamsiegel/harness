// Fast regression checks for kit geometry/guards and the static-host producer.
import assert from 'node:assert/strict';
import {readFile, writeFile, mkdtemp, mkdir, rm, stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import vm from 'node:vm';
const root=fileURLToPath(new URL('.',import.meta.url));
class Element {
  constructor(tag='div',namespaceURI='http://www.w3.org/1999/xhtml'){this.localName=tag;this.namespaceURI=namespaceURI;this.tagName=tag.toUpperCase();this.nodeType=1;this.style={};this.children=[];this.attributes={};this.dataset={};this._textContent='';this.className='';}
  append(...children){children.forEach(child=>{child.remove();child.parentElement=this;this.children.push(child);});}
  remove(){if(this.parentElement)this.parentElement.children=this.parentElement.children.filter(child=>child!==this);this.parentElement=null;}
  get parentNode(){return this.parentElement;}
  get childNodes(){return [...(this._textContent?[{nodeType:3,textContent:this._textContent}]:[]),...this.children];}
  appendChild(child){this.append(child);return child;}
  removeChild(child){assert.equal(child.parentElement,this);child.remove();return child;}
  insertBefore(child,before){if(before===null){this.append(child);return child;}assert.equal(before.parentElement,this);if(child===before)return child;child.remove();child.parentElement=this;this.children.splice(this.children.indexOf(before),0,child);return child;}
  replaceChild(child,old){this.insertBefore(child,old);this.removeChild(old);return old;}
  replaceWith(...children){const parent=this.parentElement;if(!parent)return;children.forEach(child=>parent.insertBefore(child,this));this.remove();}
  replaceChildren(...children){this.children.slice().forEach(child=>child.remove());this._textContent='';this.append(...children);}
  get textContent(){return this._textContent+this.children.map(child=>child.textContent).join('');}
  set textContent(value){this._textContent=String(value);for(const child of this.children)child.parentElement=null;this.children=[];}
  setAttribute(key,value){
    value=String(value);this.attributes[key]=value;
    if(key==='id')this.id=value;
    else if(key==='class')this.className=value;
    else if(key.startsWith('data-'))this.dataset[key.slice(5).replace(/-([a-z])/g,(_,c)=>c.toUpperCase())]=value;
  }
  getAttribute(key){
    if(key==='id')return this.id??null;
    if(key==='class')return this.className||null;
    if(key.startsWith('data-'))return this.dataset[key.slice(5).replace(/-([a-z])/g,(_,c)=>c.toUpperCase())]??null;
    return this.attributes[key]??null;
  }
  hasAttribute(key){return this.getAttribute(key)!==null;}
  getAttributeNames(){return [...new Set([...Object.keys(this.attributes),...(this.id?['id']:[]),...(this.className?['class']:[]),...Object.keys(this.dataset).map(key=>'data-'+key.replace(/[A-Z]/g,c=>'-'+c.toLowerCase()))])];}
  removeAttribute(key){delete this.attributes[key];if(key==='id')delete this.id;else if(key==='class')this.className='';else if(key.startsWith('data-'))delete this.dataset[key.slice(5).replace(/-([a-z])/g,(_,c)=>c.toUpperCase())];}
  matches(selector){
    return selector.split(',').some(part=>{
      const attrs=[...part.matchAll(/\[([^\]=]+)(?:=["']?([^"'\]]*)["']?)?\]/g)];
      const simple=part.replace(/\[[^\]]*\]/g,'').trim(),id=simple.match(/#([\w-]+)/),classes=[...simple.matchAll(/\.([\w-]+)/g)],tag=simple.match(/^[\w-]+/);
      return (!id||this.id===id[1])&&classes.every(([,name])=>this.className.split(' ').includes(name))&&(!tag||this.tagName===tag[0].toUpperCase())&&attrs.every(([,key,value])=>value===undefined?this.hasAttribute(key):this.getAttribute(key)===value);
    });
  }
  querySelector(selector){return this.querySelectorAll(selector)[0]??null;}
  querySelectorAll(selector){return this.children.flatMap(child=>[...(child.matches(selector)?[child]:[]),...child.querySelectorAll(selector)]);}
  get firstElementChild(){return this.children[0];}
  get lastElementChild(){return this.children.at(-1);}
  get fontSize(){return Number.parseFloat(this.style.fontSize)||(this.className.includes('vk-label')?40:this.className.includes('vk-source')?28:36);}
  get offsetLeft(){return Number.parseFloat(this.style.left)||0;}
  get offsetTop(){return Number.parseFloat(this.style.top)||0;}
  get offsetWidth(){
    if(this.rect)return this.rect.width;
    if(this.style.width==='max-content')return Math.ceil(this.textContent.length*this.fontSize*.55);
    if(this.className.includes('vk-tick-label'))return Math.ceil(this.textContent.length*32*.55);
    return Number.parseFloat(this.style.width)||(this.parentElement?this.parentElement.offsetWidth-2*(Number.parseFloat(this.parentElement.style.padding)||0):1920);
  }
  get offsetHeight(){
    if(this.rect)return this.rect.height;
    if(this.style.height&&this.style.height!=='auto')return Number.parseFloat(this.style.height);
    const padding=2*(Number.parseFloat(this.style.padding)||0), border=this.className.includes('vk-card')?4:0;
    if(this._textContent)return Math.ceil(Math.max(1,Math.ceil(this._textContent.length*this.fontSize*.55/Math.max(1,this.offsetWidth)))*this.fontSize*(Number.parseFloat(this.style.lineHeight)||1.4)+(Number.parseFloat(this.style.paddingTop)||0));
    return padding+border+this.children.reduce((height,child)=>height+child.offsetHeight+(Number.parseFloat(child.style.marginTop)||0),0);
  }
  getBoundingClientRect(){
    if(this.rect)return this.rect;
    const parent=this.parentElement,p=parent?.getBoundingClientRect()||{left:0,top:0},padding=Number.parseFloat(parent?.style.padding)||0;
    const siblings=parent?parent.children.slice(0,parent.children.indexOf(this)):[];
    const left=p.left+(this.style.left===undefined?padding:this.offsetLeft),top=p.top+(this.style.top===undefined?padding+siblings.filter(el=>el.style.position!=='absolute').reduce((sum,el)=>sum+el.offsetHeight+(Number.parseFloat(el.style.marginTop)||0)+(Number.parseFloat(el.style.marginBottom)||0),0)+(Number.parseFloat(this.style.marginTop)||0):this.offsetTop);
    return {left,top,x:left,y:top,width:this.offsetWidth,height:this.offsetHeight,right:left+this.offsetWidth,bottom:top+this.offsetHeight};
  }
  getTotalLength(){return 100;}
}
const document={createElement:tag=>tag==='template'?{content:{cloneNode:()=>new Element()}}:new Element(tag),createElementNS:(namespace,tag)=>new Element(tag,namespace)};
const calls=[];
const tween=()=>({clock:0,time(){return this.clock;},fromTo(target,from,vars,at){calls.push({target,from,vars,at,kind:'fromTo'});return this;},to(target,vars,at){calls.push({target,vars,at,kind:'to'});return this;},set(target,vars,at){calls.push({target,vars,at,kind:'set'});return this;},add(){return this;}});
const context=vm.createContext({window:{},document,Element,getComputedStyle:el=>({borderLeftWidth:'0px',borderTopWidth:'0px',getPropertyValue:key=>el.style[key]||''}),gsap:{timeline:tween,set(target,vars){calls.push({target,vars,initial:true});for(const el of target instanceof Element?[target]:Array.from(target||[]))for(const [key,value] of Object.entries(vars))el.style[key]=String(value);}}});
vm.runInContext(await readFile(join(root,'kit/motion.js'),'utf8'),context);
vm.runInContext(await readFile(join(root,'kit/components/index.js'),'utf8'),context);
const K=context.window.VideoKit,parent=new Element();
const card=(left,top,width,height)=>{const e=new Element();e.rect={left,top,width,height};return e;};
const from=card(120,350,300,200),to=card(1480,350,300,200),obstacle={x:760,y:320,w:400,h:260};
const points=K.connector({parent,id:'test-route',from,to,obstacles:[obstacle]}).points;
assert.deepEqual(Array.from(points[0]),[420,450]);
assert.deepEqual(Array.from(points.at(-1)),[1480,450]);
for(let i=1;i<points.length;i++) {
  const a=points[i-1],b=points[i];
  assert.ok(a[0]===b[0] || a[1]===b[1],'route must be orthogonal');
  const crosses=a[0]===b[0]
    ? a[0]>obstacle.x-28 && a[0]<obstacle.x+obstacle.w+28 && Math.max(a[1],b[1])>obstacle.y-28 && Math.min(a[1],b[1])<obstacle.y+obstacle.h+28
    : a[1]>obstacle.y-28 && a[1]<obstacle.y+obstacle.h+28 && Math.max(a[0],b[0])>obstacle.x-28 && Math.min(a[0],b[0])<obstacle.x+obstacle.w+28;
  assert.equal(crosses,false,'route must clear the obstacle');
}
assert.throws(()=>K.connector({parent,id:'blocked',from,to,obstacles:[{x:700,y:0,w:500,h:1080}]}),/No safe connector route/);
assert.throws(()=>K.evidenceCard({parent,id:'no-source',value:'2',label:'Ratio',x:0,y:0}),/source qualifier/);
assert.throws(()=>K.comparisonBars({parent,id:'bad-bar',rows:[{label:'A',value:11}],max:10,unit:'min',x:0,y:0}),/shared maximum/);
assert.throws(()=>K.timeAxis({parent,id:'bad-axis',ticks:[{value:0,label:'0'},{value:2,label:'2 s'}],max:4,x:0,y:0}),/increasing ticks/);
const axis=K.timeAxis({parent,id:'axis',ticks:[{value:0,label:'0'},{value:1,label:'1 s'},{value:4,label:'4 s'}],max:4,x:0,y:0});
assert.equal(axis.el.children[2].style.left,'25%');
const navigationChapters=[{id:'recovery',title:'When something goes wrong',nav:'Recovery',start:0,end:10},{id:'next',title:'Next item',start:10,end:100}];
const navigation=K.chapterProgress({parent,id:'navigation',timeline:{total_seconds:100,chapters:navigationChapters}}).el.children[0].children;
assert.equal(navigation[0].textContent,'Recovery','navigation uses the optional short label');
assert.equal(navigation[1].textContent,'Next item','navigation falls back to the approved title');
assert.equal(navigation[0].dataset.videoChapter,'recovery','rendered lint can name the chapter');
assert.equal(navigation[0].style.width,'10%','navigation segments remain duration-proportional');
const bars=K.comparisonBars({parent,id:'shared-bars',rows:[{label:'A',value:18},{label:'B',value:36}],max:36,unit:'min',x:130,y:390,width:1000});
const sharedAxis=K.timeAxis({parent,id:'shared-axis',scale:bars.scale,ticks:[{value:0,label:'0'},{value:18,label:'18 min'},{value:36,label:'36 min'}],y:740});
assert.equal(bars.scale.unit,'min');
assert.equal(Number.parseFloat(sharedAxis.el.style.left),130+Number.parseFloat(bars.el.children[0].style.left),'axis zero must align with bar baseline');
for(let i=0;i<2;i++) {
  const bar=bars.el.children[i+1].children[1],tickLabel=sharedAxis.el.children[i+2];
  const barEnd=130+Number.parseFloat(bar.style.left)+Number.parseFloat(bar.style.width);
  const tickPosition=Number.parseFloat(sharedAxis.el.style.left)+Number.parseFloat(tickLabel.style.left)/100*Number.parseFloat(sharedAxis.el.style.width);
  assert.equal(barEnd,tickPosition,'each value must end at its axis tick');
}
assert.throws(()=>K.timeAxis({parent,id:'wrong-scale',scale:bars.scale,x:0,ticks:[],y:740}),/cannot be overridden/);
assert.equal(context.window.VideoMotion.spring(0),0);
assert.equal(context.window.VideoMotion.spring(1),1);
// Exercise the layout producer too, using deterministic DOM measurements rather than a browser dependency.
vm.runInContext(await readFile(join(root,'kit/layouts.js'),'utf8'),context);
context.window.videoTimeline={chapters:[{id:'demo',start:0,end:100}],beats:[{id:'a01',chapter:'demo',start:0,sentences:[]}]};
const render=shot=>{const parent=new Element();context.window.VideoLayouts.renderChapter({chapterId:'demo',subject:shot.cast?.includes('home')?'home':undefined,shots:[{beatId:'a01',...shot}],cast:{home:{name:'12 Cedar Grove Lane',label:'Home'}},parent});return parent;};
const donor=render({layout:'entities',cast:['home'],items:[{id:'donor',name:'A long donor association name',detail:'Fetched government page tied to this property; no association conflict'}],links:[{from:'donor',to:'home'}]});
const donorCard=donor.querySelector('#demo-shot-0-donor'),donorPath=donor.querySelector('#demo-shot-0-link-0').firstElementChild.attributes.d;
assert.ok(donorCard.offsetHeight>204,'entity card must grow to contain wrapped name and detail');
assert.ok(donorPath.startsWith(`M${donorCard.offsetLeft} `),'a right-hand source must leave its facing left edge');
assert.ok(donorPath.endsWith(`588 ${donorCard.offsetTop+donorCard.offsetHeight/2}`),'cast shares the taller donor centerline');
assert.equal(new Set([...donorPath.matchAll(/[ML][\d.]+ ([\d.]+)/g)].map(match=>match[1])).size,1,'the connected donor and cast have one straight horizontal route');
const compact=render({layout:'entities',cast:['home'],items:[{id:'one',name:'Short name'}],links:[{from:'home',to:'one'}]});
assert.equal(compact.querySelector('#demo-shot-0-one').offsetHeight,204,'connected short card shares the cast height');
assert.equal(new Set([...compact.querySelector('#demo-shot-0-link-0').firstElementChild.attributes.d.matchAll(/[ML][\d.]+ ([\d.]+)/g)].map(match=>match[1])).size,1,'short cards cannot introduce a small connector jog');
const pipeline=render({layout:'pipeline',cast:['home'],from:'home',steps:[{id:'records',name:'Property records',detail:'A detailed source with more than a single line of evidence'},{id:'vote',name:'Candidate vote',detail:'A second detailed step'},{id:'web',name:'Web research',detail:'Check independent sources'}]});
const firstStep=pipeline.querySelector('#demo-shot-0-records'),pipelineCast=pipeline.querySelector('#demo-cast-home');
assert.ok(firstStep.offsetHeight>204,'content-rich pipeline exercises a taller row');
assert.equal(firstStep.offsetTop,180+(696-firstStep.offsetHeight)/2,'pipeline row is centered in its safe content lane');
assert.equal(pipelineCast.offsetTop,180,'case file stays fixed while tall pipeline content remains below the title');
assert.equal(new Set([...pipeline.querySelector('#demo-shot-0-route-0').firstElementChild.attributes.d.matchAll(/[ML][\d.]+ ([\d.]+)/g)].map(match=>match[1])).size,1,'pipeline cast connector stays straight');
const equal=render({layout:'entities',items:[{id:'short',name:'Short'},{id:'long',name:'A longer name',detail:'More detail makes this card taller than its neighbor'}]});
assert.equal(equal.querySelector('#demo-shot-0-short').offsetHeight,equal.querySelector('#demo-shot-0-long').offsetHeight,'entity row shares measured content height');
assert.equal(equal.querySelector('#demo-shot-0-short').offsetTop,180+(696-equal.querySelector('#demo-shot-0-short').offsetHeight)/2,'entity row is vertically centered');
const fourItems=Array.from({length:4},(_,i)=>({id:`card${i}`,name:`Card ${i+1}`}));
const four=render({layout:'entities',items:fourItems}),fourCards=fourItems.map(item=>four.querySelector(`#demo-shot-0-${item.id}`));
assert.equal(new Set(fourCards.map(el=>el.offsetTop)).size,1,'four readable entities occupy one row');
assert.equal(fourCards[0].offsetWidth,378,'four cards exceed the component 340px readable default');
assert.equal((fourCards[0].offsetLeft+fourCards.at(-1).offsetLeft+fourCards.at(-1).offsetWidth)/2,960,'four-card row is horizontally centered');
const besideFour=render({layout:'entities',cast:['home'],items:fourItems}),besideCards=fourItems.map(item=>besideFour.querySelector(`#demo-shot-0-${item.id}`));
assert.equal(new Set(besideCards.map(el=>el.offsetTop)).size,2,'four beside a case file wrap rather than shrink to unreadable 242px cards');
assert.equal(besideFour.querySelector('#demo-cast-home').offsetTop,180,'case file stays fixed beside wrapped cards');
const gridFour=render({layout:'entities',arrange:'grid',items:fourItems});
assert.equal(new Set(fourItems.map(item=>gridFour.querySelector(`#demo-shot-0-${item.id}`).offsetTop)).size,2,'explicit grid still takes precedence');
const five=render({layout:'entities',items:[...fourItems,{id:'card4',name:'Card 5'}]});
assert.equal(new Set([...fourItems,{id:'card4'}].map(item=>five.querySelector(`#demo-shot-0-${item.id}`).offsetTop)).size,2,'five keeps the three-column arrangement');
const solo=render({layout:'entities',items:[{id:'solo',name:'One card'}]}).querySelector('#demo-shot-0-solo');
assert.equal(solo.offsetLeft+solo.offsetWidth/2,960,'single card is horizontally centered without a case file');
assert.equal(solo.offsetTop+solo.offsetHeight/2,528,'single card is vertically centered');
const laneSamples=[
  {layout:'entities',items:[{id:'solo',name:'One card'}]},
  {layout:'entities',items:fourItems},
  {layout:'entities',arrange:'column',items:fourItems.slice(0,2)},
  {layout:'entities',arrange:'grid',items:fourItems},
  {layout:'pipeline',steps:[{id:'only',name:'One step'}]},
  {layout:'pipeline',steps:fourItems.slice(0,2)},
  {layout:'conflict',first:{name:'First'},second:{name:'Second'},label:'Two claims'},
  {layout:'checklist',items:[{text:'Read the preview'}]},
  {layout:'mistakes',items:[{mistake:'Skip review',fix:'Read first'}]},
  {layout:'bars',rows:[{label:'First',value:1},{label:'Second',value:2}],max:9,unit:'min',ticks:Array.from({length:10},(_,i)=>({value:i,label:`${i} min`}))},
  {layout:'regions',outer:{name:'Outer'},inner:{name:'Inner'},member:'home'}
];
for(const sample of laneSamples){
  const result=render({...sample,cast:['home']}),parts=result.querySelector('[data-video-layout]').children.filter(el=>el.namespaceURI!=='http://www.w3.org/2000/svg');
  const group=context.window.VideoLayouts.laneGroup(result);
  assert.deepEqual(Array.from(group.parts),parts,'rendered lint measures the actual planned cards, including unrevealed rows');
  const left=Math.min(...parts.map(el=>el.offsetLeft)),right=Math.max(...parts.map(el=>el.offsetLeft+el.offsetWidth+(sample.layout==='conflict'?32:0)));
  const top=Math.min(...parts.map(el=>el.offsetTop)),bottom=Math.max(...parts.map(el=>el.offsetTop+el.offsetHeight));
  assert.equal((left+right)/2,1232,`${sample.layout} ${sample.arrange||sample.items?.length||sample.steps?.length||''} centers horizontally beside a case file`);
  assert.equal((top+bottom)/2,528,`${sample.layout} centers vertically beside a case file`);
  if(sample.layout==='bars'){
    const axis=result.querySelector('#demo-shot-0-axis');
    assert.ok(axis.children.slice(1).every(label=>label.offsetTop+label.offsetHeight<=axis.offsetHeight),'staggered axis labels fit inside the centered chart group');
  }
}
for(const [label,code] of [['Proposed','proposed'],['Needs review','needs_review'],['Needs review','NEEDS-review']]){
  const parent=new Element();
  context.window.VideoLayouts.renderChapter({chapterId:'demo',subject:'home',cast:{home:{name:'Case file',status:{label,code}}},shots:[{beatId:'a01',layout:'entities',items:[{id:'one',name:'One'}]}],parent});
  assert.equal(parent.querySelectorAll('[data-case-code]').length,0,'redundant case status code is omitted after case/separator normalization');
  assert.equal(parent.querySelectorAll('[data-case-evidence]').length,0,'empty evidence has no placeholder');
}
const narrowParent=new Element();
context.window.VideoLayouts.renderChapter({chapterId:'demo',subject:'home',cast:{home:{name:'Subject'},other:{name:'Secondary'}},shots:[{beatId:'a01',layout:'entities',cast:['other'],items:fourItems.slice(0,2)}],parent:narrowParent});
const narrowCards=fourItems.slice(0,2).map(item=>narrowParent.querySelector(`#demo-shot-0-${item.id}`));
assert.ok(narrowCards.every(el=>el.offsetWidth>=340),'secondary lane wraps entities instead of shrinking below 340px');
assert.equal((Math.min(...narrowCards.map(el=>el.offsetLeft))+Math.max(...narrowCards.map(el=>el.offsetLeft+el.offsetWidth)))/2,1504,'secondary-lane group centers between x=1196 and x=1812');
assert.throws(()=>render({layout:'pipeline',cast:['home'],steps:fourItems}),/at least 340px/,'pipelines split rather than wrapping or shrinking cards');
for(const shot of [
  {layout:'compare',left:{title:'Before',lines:['Old']},right:{title:'After',lines:['New']}},
  {layout:'ranked',items:[{id:'rank',name:'Rank'}],notes:[{title:'Note',text:'Context'}]}
])assert.throws(()=>context.window.VideoLayouts.renderChapter({chapterId:'demo',subject:'home',cast:{home:{name:'Subject'},other:{name:'Secondary'}},shots:[{beatId:'a01',...shot,cast:['other']}],parent:new Element()}),/at least 340px/,'multi-column cards refuse unreadable secondary lanes');
const tall=render({layout:'pipeline',steps:[{id:'tall',name:'Tall safe content',detail:'x'.repeat(200)}]}).querySelector('#demo-shot-0-tall');
assert.ok(tall.offsetTop>=180&&tall.offsetTop+tall.offsetHeight<=876,'tall content remains inside the safe area');
const upward=render({layout:'entities',arrange:'column',items:[{id:'top',name:'Top'},{id:'bottom',name:'Bottom'}],links:[{from:'bottom',to:'top'}]});
const lower=upward.querySelector('#demo-shot-0-bottom'),upPath=upward.querySelector('#demo-shot-0-link-0').firstElementChild.attributes.d;
assert.ok(upPath.startsWith(`M${lower.offsetLeft+lower.offsetWidth/2} ${lower.offsetTop} `),'an upward source must leave its top edge');
const opener=render({layout:'title',title:'Benchmark',subtitle:'Does adding more names help this home?',cast:['home']});
assert.equal(opener.querySelector('.vk-body').style.left,'652px','cast subtitle stays out of the left column');
const chart=render({layout:'bars',cast:['home'],rows:[{label:'Feeds',value:20},{label:'Feeds + ATTOM: 403/437',value:40}],max:100,unit:'%',ticks:[{value:0,label:'0%'},{value:25,label:'25%'},{value:50,label:'50%'},{value:75,label:'75%'},{value:100,label:'100%'}]});
const chartCard=chart.querySelector('#demo-shot-0-bars'),label=chartCard.children[2].firstElementChild,bar=chartCard.children[2].children[1],axisCard=chart.querySelector('#demo-shot-0-axis');
assert.ok(Number.parseFloat(bar.style.left)>320,'long labels expand the plot gutter');
assert.ok(Number.parseFloat(label.style.width)+32<=Number.parseFloat(bar.style.left),'labels never cross into the plot');
assert.equal(Number.parseFloat(axisCard.style.left),652+Number.parseFloat(bar.style.left),'axis follows the measured plot baseline');
assert.equal(Number.parseFloat(bar.style.width),Number.parseFloat(axisCard.style.width)*.4,'bar remains proportional to the shared axis maximum');
const axisLabels=axisCard.children.slice(1);
for(let i=0;i<axisLabels.length;i++)for(let j=i+1;j<axisLabels.length;j++)if(axisLabels[i].style.top===axisLabels[j].style.top)assert.ok(Number.parseFloat(axisLabels[i].style.left)+axisLabels[i].offsetWidth+16<=Number.parseFloat(axisLabels[j].style.left),'tick text has a readable gap or a separate row');
assert.throws(()=>render({layout:'bars',cast:['home'],rows:[{label:'A very long label '.repeat(15),value:40}],max:40,unit:'%',ticks:[{value:0,label:'0'},{value:40,label:'40%'}]}),/exceeds two lines/);
context.window.videoTimeline.beats[0].sentences=[{start:1,end:2,text:'Validated evidence.'},{start:3,end:4,text:'A later scene.'}];
const spokenCalls=calls.length,spoken=render({layout:'board',shotPath:'beats.a01.shots[0]',options:[{id:'lead',label:'Lead',code:'lead',rule:'Read records',at:{sentence:0}},{id:'ready',label:'Ready',code:'ready',rule:'Visit desk',at:{sentence:1}}],highlights:[{option:'lead',at:{sentence:1}}]});
const lead=spoken.querySelector('#demo-shot-0-option-lead'),ready=spoken.querySelector('#demo-shot-0-option-ready'),spokenTweens=calls.slice(spokenCalls);
assert.equal(lead.offsetTop,180+(696-(2*126+12))/2);assert.equal(ready.offsetTop-lead.offsetTop,138,'unrevealed options reserve their centered fixed slots');
for(const [el,at] of [[lead,1],[ready,3]]){
  assert.ok(spokenTweens.some(call=>call.target===el&&call.initial&&call.vars.opacity===0),'unrevealed slot has no visible border, box or copy');
  assert.ok(spokenTweens.some(call=>call.target===el&&call.at===at&&call.from?.opacity===0&&call.vars.opacity===1),'option reveals at its spoken cue');
}
assert.equal(lead.dataset.videoRow,'beats.a01.shots[0].options[0]');
assert.ok(spokenTweens.some(call=>call.target===lead.children[1]&&call.at===3&&call.vars.opacity===1),'rule reveals at the first highlight, not the label cue');
assert.ok(spokenTweens.some(call=>call.target===ready.children[1]&&call.initial&&call.vars.opacity===0),'unhighlighted rule stays hidden');
assert.ok(!spokenTweens.some(call=>call.target===ready.children[1]&&call.vars.opacity===1),'unhighlighted option never reveals a rule');
const repeatedCalls=calls.length,repeated=render({layout:'board',reusedLists:['options'],explainedRules:['lead'],options:[{id:'lead',label:'Lead',rule:'Read records',at:{sentence:1}},{id:'ready',label:'Ready',rule:'Visit desk',at:{sentence:1}}],highlights:[]});
for(const option of ['lead','ready']){
  const el=repeated.querySelector(`#demo-shot-0-option-${option}`);
  assert.ok(calls.slice(repeatedCalls).some(call=>call.target===el&&call.at===0&&call.vars.opacity===1),'repeat board ignores old cues and starts fully visible');
}
const [repeatLead,repeatReady]=['lead','ready'].map(option=>repeated.querySelector(`#demo-shot-0-option-${option}`).children[1]);
assert.ok(calls.slice(repeatedCalls).some(call=>call.target===repeatLead&&call.at===0&&call.vars.opacity===1),'repeat board shows rules an earlier shot explained');
assert.ok(!calls.slice(repeatedCalls).some(call=>call.target===repeatReady&&call.vars.opacity===1),'repeat board hides rules never explained');
const caseParent=new Element(),beforeCalls=calls.length;
context.window.VideoLayouts.renderChapter({chapterId:'demo',subject:'home',cast:{home:{name:'12 Cedar Grove Lane',label:'Home',status:{label:'Lead',code:'lead'},evidence:[{text:'Tax parcel',kind:'support'}]}},shots:[
  {beatId:'a01',layout:'board',options:[{id:'lead',label:'Lead',code:'lead'},{id:'validated',label:'Validated',code:'validated'}],highlights:[],castEvents:[{cast:'home',at:{sentence:0},state:{status:{label:'Validated',code:'validated'},evidence:[{text:'Tax parcel',kind:'support'},{text:'Official proof',kind:'support'}]},added:['Official proof'],statusChanged:true}]},
  {beatId:'a01',layout:'title',title:'Later scene',at:{sentence:1},hypothetical:'If instead another source disagreed'}
],parent:caseParent});
const caseFile=caseParent.querySelector('#demo-cast-home');
assert.equal(caseFile.style.height,'696px');assert.equal(caseFile.style.left,'108px');assert.equal(caseParent.querySelectorAll('#demo-cast-home').length,1,'subject case file survives even when the next shot omits cast');
assert.ok(caseFile.children.some(el=>el.dataset.caseStatus!==undefined),'case status has its own label/code row');
assert.ok(calls.slice(beforeCalls).some(call=>call.target.id==='demo-shot-0-option-validated'&&call.at===1&&call.vars.backgroundColor==='#EAF3FD'),'board focus follows the measured case status cue');
assert.ok(calls.slice(beforeCalls).some(call=>call.target.dataset?.caseEvidence==='Official proof'&&call.at===1.45&&call.vars.backgroundColor==='#F5F5F7'&&call.vars.duration===context.window.VideoMotion.duration.emphasis),'new evidence gets a brief accent tint at its cue');
assert.equal(caseParent.querySelector('[data-video-hypothetical]').textContent,'If instead another source disagreed','hypothetical banner is visible without changing subject state');
assert.equal(caseParent.querySelector('[data-video-hypothetical]').style.color,'var(--muted)','hypothetical banner uses neutral secondary ink');
assert.ok(caseFile.children.flatMap(el=>el.children).some(el=>el.textContent==='Tax parcel'),'support chips show plain text without a repeated prefix');
const alternative=new Element();
context.window.VideoLayouts.renderChapter({chapterId:'demo',subject:'home',cast:{home:{name:'12 Cedar Grove Lane',label:'Home',status:{label:'Validated',code:'validated'},evidence:[]},other:{name:'18 Cedar Grove Lane',label:'Home',evidence:[]}},shots:[
  {beatId:'a01',layout:'entities',cast:['other'],hypothetical:'If another home lacked proof',items:[{id:'record',name:'Official evidence absent'}],links:[{from:'other',to:'record'}],castEvents:[{cast:'other',at:{sentence:0},state:{status:{label:'Needs AI research',code:'needs_agent'},evidence:[{text:'Official evidence',kind:'missing'},{text:'Competing association',kind:'against'}]},added:['Official evidence','Competing association'],statusChanged:true}]}
],parent:alternative});
assert.equal(alternative.querySelector('#demo-cast-home').style.left,'108px');
assert.equal(alternative.querySelector('#demo-cast-other').style.left,'652px','secondary case file has its own content column');
assert.equal(alternative.querySelector('#demo-cast-home').children.filter(el=>el.dataset.caseStatus!==undefined).length,1,'secondary updates never replace the subject status');
assert.equal(alternative.querySelector('#demo-cast-other').children.filter(el=>el.dataset.caseStatus!==undefined).length,1,'secondary cast updates its independent persistent status view');
assert.equal(alternative.querySelector('#demo-cast-home').querySelector('[data-case-label]').textContent,'Validated','secondary updates do not change the subject label');
assert.ok(alternative.querySelector('#demo-cast-other').querySelectorAll('[data-case-label]').some(el=>el.textContent==='Needs AI research'),'secondary cast updates its own status label');
assert.ok(alternative.querySelector('#demo-cast-other').querySelectorAll('[data-case-code]').some(el=>el.textContent==='needs_agent'),'secondary cast updates its own status code');
const alternativeChips=alternative.querySelector('#demo-cast-other').children.flatMap(el=>el.children);
assert.ok(alternativeChips.some(el=>el.textContent==='Missing: Official evidence'&&el.style.borderStyle==='dashed'),'missing evidence has a dashed chip and an explicit word');
assert.ok(alternativeChips.some(el=>el.textContent==='Against: Competing association'&&el.style.borderLeft==='6px solid var(--warning)'),'contrary evidence has a warning left border and an explicit word');
const hypotheticalBoard=new Element(),hypotheticalCalls=calls.length,boardOptions=[{id:'lead',label:'Lead',code:'lead'},{id:'validated',label:'Validated',code:'validated'}];
context.window.VideoLayouts.renderChapter({chapterId:'demo',subject:'home',cast:{home:{name:'12 Cedar Grove Lane',status:{label:'Validated',code:'validated'},evidence:[]}},shots:[
  {beatId:'a01',layout:'board',options:boardOptions,highlights:[{option:'lead',at:{sentence:0}}],hypothetical:'If a different home had a client hint'},
  {beatId:'a01',layout:'board',options:boardOptions,highlights:[],at:{sentence:1}}
],parent:hypotheticalBoard});
const hypotheticalTweens=calls.slice(hypotheticalCalls),hypotheticalFile=hypotheticalBoard.querySelector('#demo-cast-home');
assert.ok(hypotheticalTweens.some(call=>call.target===hypotheticalFile&&call.at===0&&call.vars.opacity===.45),'hypothetical scene dims the canonical case file');
assert.ok(hypotheticalTweens.some(call=>call.target===hypotheticalFile&&call.at===3&&call.vars.opacity===1),'real scene restores the canonical case file');
assert.equal(hypotheticalTweens.filter(call=>call.target===hypotheticalFile&&call.at===0&&!call.initial).length,1,'a hypothetical chapter has one dimmed entrance, not an overlapping full-opacity entrance and dim tween');
assert.ok(hypotheticalTweens.some(call=>call.target===hypotheticalFile&&call.at===0&&call.from?.opacity===0&&call.vars.opacity===.45),'hypothetical subject enters directly at dimmed opacity');
assert.ok(hypotheticalTweens.some(call=>call.target===hypotheticalFile&&call.at===3&&call.from?.opacity===.45&&call.vars.opacity===1),'subject restoration has an explicit dimmed start for backward seeks');
assert.ok(!hypotheticalTweens.some(call=>call.target.id==='demo-shot-0-option-validated'&&call.at===0&&call.vars.borderColor==='#0071E3'),'hypothetical board starts unfocused, never inheriting canonical status');
assert.ok(hypotheticalTweens.some(call=>call.target.id==='demo-shot-0-option-lead'&&call.at===1&&call.vars.borderStyle==='dashed'&&call.vars.backgroundColor==='#FFFFFF'),'hypothetical focus uses a dashed outline without fill at its manual cue');
assert.ok(hypotheticalTweens.some(call=>call.target.id==='demo-shot-0-option-validated'&&call.at===3&&call.vars.borderStyle==='solid'&&call.vars.backgroundColor==='#EAF3FD'),'real board restores the actual status on the retained row with solid outline and pale fill');
const evidenceOnly=new Element(),evidenceCalls=calls.length;
context.window.VideoLayouts.renderChapter({chapterId:'demo',subject:'home',cast:{home:{name:'12 Cedar Grove Lane',label:'Home',status:{label:'Validated',code:'validated'},evidence:[]}},shots:[
  {beatId:'a01',layout:'board',options:[{id:'lead',label:'Lead',code:'lead'},{id:'validated',label:'Validated',code:'validated'}],highlights:[{option:'lead',at:{sentence:0}}],castEvents:[{cast:'home',at:{sentence:0},state:{status:{label:'Validated',code:'validated'},evidence:[{text:'Tax parcel',kind:'support'}]},added:['Tax parcel'],statusChanged:false}]}
],parent:evidenceOnly});
assert.ok(!calls.slice(evidenceCalls).some(call=>call.target.id==='demo-shot-0-option-validated'&&call.at===1&&call.vars.backgroundColor==='#EAF3FD'),'evidence-only updates do not override explicit board focus');
const coincidentBoard=new Element(),coincidentCalls=calls.length;
context.window.VideoLayouts.renderChapter({chapterId:'demo',subject:'home',cast:{home:{name:'Case file',status:{label:'Validated',code:'validated'},evidence:[]}},shots:[
  {beatId:'a01',layout:'board',options:boardOptions,highlights:[{option:'lead',at:{sentence:0}},{option:'validated',at:{sentence:0}},{option:'validated',at:{sentence:1}}],castEvents:[
    {cast:'home',at:{sentence:0},state:{status:{label:'Lead',code:'lead'},evidence:[]},statusChanged:true},
    {cast:'home',at:{sentence:1},state:{status:{label:'Validated',code:'validated'},evidence:[]},statusChanged:true}
  ]}
],parent:coincidentBoard});
const coincidentTweens=calls.slice(coincidentCalls).filter(call=>call.vars.borderColor);
for(const option of ['lead','validated'])for(const at of [1,3]){
  const changes=coincidentTweens.filter(call=>call.target.id===`demo-shot-0-option-${option}`&&call.at===at);
  assert.equal(changes.length,1,'coincident manual and status events produce one board tween per element');
  assert.equal(changes[0].kind,'fromTo','board emphasis cannot capture its starting colors lazily');
}
const leadReset=coincidentTweens.find(call=>call.target.id==='demo-shot-0-option-lead'&&call.at===3);
assert.equal(leadReset.from.backgroundColor,'#EAF3FD','board reset starts at its previously scheduled fill');
assert.equal(leadReset.from.borderColor,'#0071E3','board reset starts at its previously scheduled border');
// Consecutive shots reconcile visible objects, not their per-shot metadata hosts.
const originalTimeline=context.window.videoTimeline;
context.window.videoTimeline={chapters:[{id:'demo',start:100,end:118}],beats:[{id:'a01',chapter:'demo',start:100,sentences:Array.from({length:6},(_,i)=>({start:101+i*2,end:102+i*2,text:'A spoken claim.'}))}]};
const entrances=(tweens,el)=>tweens.filter(call=>call.target===el&&call.from?.opacity===0&&call.vars.opacity===1);
const exitsAt=(tweens,el,at)=>tweens.some(call=>call.target===el&&call.at===at&&call.vars.opacity===0&&!call.initial);
const keyedTree=el=>[el,...el.querySelectorAll('*')];
const assertKeys=el=>{
  const nodes=keyedTree(el),keys=nodes.map(node=>node.dataset.videoKey);
  assert.ok(keys.every(key=>typeof key==='string'&&key.length),'persistent elements and descendants expose stable data-video-key values');
};
const constancyParent=new Element(),constancyStart=calls.length;
const constantOptions=[{id:'lead',label:'Lead',code:'lead',rule:'Read records',at:{sentence:0}},{id:'ready',label:'Ready',code:'ready',rule:'Visit desk',at:{sentence:1}}];
context.window.VideoLayouts.renderChapter({chapterId:'demo',subject:'home',cast:{home:{name:'Case file',status:{label:'Lead',code:'lead'}}},shots:[
  {beatId:'a01',shotPath:'beats.a01.shots[0]',layout:'board',title:'One stable board',options:constantOptions,highlights:[{option:'lead',at:{sentence:1}}]},
  {beatId:'a01',shotPath:'beats.a01.shots[1]',layout:'board',title:'One stable board',at:{sentence:2},options:constantOptions,reusedLists:['options'],explainedRules:['lead'],hypothetical:'If another home needed research',highlights:[{option:'ready',at:{sentence:3}}]},
  {beatId:'a01',shotPath:'beats.a01.shots[2]',layout:'board',at:{sentence:4},options:constantOptions,reusedLists:['options'],explainedRules:['lead','ready'],highlights:[{option:'lead',at:{sentence:5}}]}
],parent:constancyParent});
const constancyTweens=calls.slice(constancyStart),constantRows=['lead','ready'].map(id=>constancyParent.querySelector(`#demo-shot-0-option-${id}`));
assert.equal(constancyParent.querySelectorAll('[data-video-row]').length,2,'a normal/hypothetical/normal board has exactly one set of option DOM nodes');
for(const [i,el] of constantRows.entries()){
  assert.ok(el,'retained options keep their first-shot ids');assertKeys(el);
  assert.equal(entrances(constancyTweens,el).length,1,'each board option has exactly one lifetime entrance');
  assert.equal(entrances(constancyTweens,el)[0].at,1+i*2,'first board labels still enter at their spoken cues');
  assert.ok(!constancyTweens.some(call=>call.target===el&&call.at>=5&&('y' in call.vars||call.vars.opacity!==undefined)),'later board shots neither fade nor replay the rise of retained rows');
  assert.equal(constancyTweens.filter(call=>call.target===el&&call.initial&&call.vars.opacity===0).length,1,'a retained row is initialized hidden exactly once');
  assert.equal(el.children.length,2,'reconciliation does not duplicate the retained names or rule');
  assert.equal(el.children[0].children.length,2,'retained label and code descendants are not rebuilt');
  const names=keyedTree(el.children[0]);
  assert.ok(!constancyTweens.some(call=>names.includes(call.target)&&call.at>=5&&(call.vars.opacity!==undefined||'y' in call.vars)),'unchanged label/code descendants never replay an entrance');
}
const [constantLead,constantReady]=constantRows,leadRule=constantLead.children[1],readyRule=constantReady.children[1];
assert.deepEqual(entrances(constancyTweens,leadRule).map(call=>call.at),[3],'an explained rule is revealed once, at the original spoken highlight');
assert.deepEqual(entrances(constancyTweens,readyRule).map(call=>call.at),[7],'a newly explained rule still enters at its later spoken highlight on the retained row');
assert.ok(!constancyTweens.some(call=>[leadRule,readyRule].includes(call.target)&&call.at>=9&&(call.vars.opacity!==undefined||'y' in call.vars)),'already explained rules do not replay or disappear on the real-board return');
assert.ok(constancyTweens.some(call=>call.target===constantReady&&call.at===7&&call.vars.borderStyle==='dashed'&&call.vars.backgroundColor==='#FFFFFF'),'retained rows still tween hypothetical focus');
assert.ok(constancyTweens.some(call=>call.target===constantLead&&call.at===9&&call.vars.borderStyle==='solid'&&call.vars.backgroundColor==='#EAF3FD'),'retained rows still tween back to canonical focus');
const constantTitle=constancyParent.querySelector('#demo-shot-0-title');
assertKeys(constantTitle);
assertKeys(constancyParent.querySelector('#demo-cast-home'));
assert.equal(constancyParent.querySelectorAll('[data-video-title]').length,1,'identical repeated titles are not rebuilt, and an omitted title persists');
assert.equal(entrances(constancyTweens,constantTitle).length,1,'identical title has one lifetime entrance');
assert.ok(!constancyTweens.some(call=>call.target===constantTitle&&call.at>=5&&call.at<17),'repeated or omitted title has no shot-boundary tween');
for(const [i,at] of [0,5,9].entries()){
  const host=constancyParent.querySelector(`#demo-shot-${i}`);
  assert.equal(host.dataset.videoLayout,'board');assert.equal(host.dataset.videoShot,`beats.a01.shots[${i}]`);assert.equal(host.dataset.videoCue,String(at),'metadata cues remain chapter-local even when their host has no content');
}
assert.ok(!constancyTweens.some(call=>!call.initial&&/^demo-shot-[12]-option-/.test(call.target?.id||'')),'no planned tween targets a discarded replacement option');
const entityParent=new Element(),entityStart=calls.length,entityItems=[{id:'kept',name:'Stable record',detail:'Original detail'},{id:'removed',name:'Removed record'}],changedItems=[{id:'kept',name:'Stable record',detail:'Changed detail'},{id:'new',name:'New record'}];
context.window.VideoLayouts.renderChapter({chapterId:'demo',cast:{},shots:[
  {beatId:'a01',layout:'entities',title:'Stable entities',items:entityItems},
  {beatId:'a01',layout:'entities',title:'Stable entities',at:{sentence:0},items:entityItems,reusedLists:['items']},
  {beatId:'a01',layout:'entities',at:{sentence:2},items:changedItems},
  {beatId:'a01',layout:'entities',title:'Changed title',at:{sentence:3},items:[changedItems[1]]}
],parent:entityParent});
const entityTweens=calls.slice(entityStart),keptEntity=entityParent.querySelector('#demo-shot-0-kept'),removedEntity=entityParent.querySelector('#demo-shot-0-removed');
for(const el of [keptEntity,removedEntity]){
  assertKeys(el);assert.equal(entrances(entityTweens,el).length,1,'repeated non-board content has one lifetime entrance');
  assert.ok(!entityTweens.some(call=>call.target===el&&call.at===1),'identical non-board content has no entrance, exit or movement at the repeated shot');
}
assert.equal(entityParent.querySelector('#demo-shot-1-kept'),null,'the repeated entity keeps the original DOM node instead of a second-shot clone');
assert.equal(entityParent.querySelector('#demo-shot-1-removed'),null,'the repeated entity pair is not rebuilt');
assert.equal(entityParent.querySelector('#demo-shot-2-kept'),null,'a changed detail retains its structural card and unchanged label');
assert.equal(keptEntity.querySelectorAll('.vk-label').length,1,'changing a detail never rebuilds the unchanged name');
assert.ok(!entityTweens.some(call=>call.target===keptEntity&&call.at===5&&call.vars.opacity!==undefined),'changing one detail does not fade the whole card');
const originalDetail=keptEntity.querySelectorAll('.vk-body').find(el=>el.textContent==='Original detail'),changedDetail=keptEntity.querySelectorAll('.vk-body').find(el=>el.textContent==='Changed detail');
assert.ok(exitsAt(entityTweens,originalDetail,5),'changed text animates its previous leaf out at the replacement cue');
assert.ok(entrances(entityTweens,changedDetail).some(call=>call.at>=5&&call.at<=5.45),'changed text animates its new leaf in at the replacement cue');
assert.ok(exitsAt(entityTweens,removedEntity,5),'removed entity animates out at the removal cue');
const newEntity=entityParent.querySelector('#demo-shot-2-new');assertKeys(newEntity);
assert.ok(entrances(entityTweens,newEntity).some(call=>call.at>=5&&call.at<=5.45),'new entity animates in at its shot cue');
assert.equal(entityParent.querySelector('#demo-shot-3-new'),null,'geometry-only changes retain the same structural node');
assert.equal(entrances(entityTweens,newEntity).length,1,'geometry changes do not replay the whole-card entrance');
assert.ok(entityTweens.some(call=>call.target===newEntity&&call.at===7&&['left','top','width','height','x','y'].some(key=>key in call.vars)&&call.from?.opacity!==0),'geometry changes tween the retained card to its new footprint');
const entityTitle=entityParent.querySelector('#demo-shot-0-title'),oldTitle=entityTitle.querySelectorAll('h2').find(el=>el.textContent==='Stable entities'),newTitle=entityTitle.querySelectorAll('h2').find(el=>el.textContent==='Changed title');
assert.equal(entrances(entityTweens,entityTitle).length,1,'repeated and omitted titles retain their structural node');
assert.equal(entityParent.querySelector('#demo-shot-3-title'),null,'a changed title retains its container');
assert.ok(exitsAt(entityTweens,oldTitle,7),'changed title animates the previous text leaf out');
assert.ok(entrances(entityTweens,newTitle).some(call=>call.at>=7&&call.at<=7.45),'changed title animates the new text leaf in');
const hiddenParent=new Element(),hiddenStart=calls.length;
context.window.VideoLayouts.renderChapter({chapterId:'demo',cast:{},shots:[
  {beatId:'a01',layout:'board',options:[{id:'lead',label:'Lead',rule:'Never explained',at:{sentence:0}}],highlights:[]},
  {beatId:'a01',layout:'board',at:{sentence:1},options:[{id:'lead',label:'Lead'}],highlights:[]}
],parent:hiddenParent});
const hiddenRule=hiddenParent.querySelector('#demo-shot-0-option-lead').children[1];
assert.ok(!calls.slice(hiddenStart).some(call=>call.target===hiddenRule&&!call.initial),'removing a never-explained rule must not flash it visible through an exit tween');
context.window.videoTimeline=originalTimeline;
// Screen geometry is captured in clip pixels and shares one fitted/zoomed surface.
const screenParent=new Element(),screenStart=calls.length,screenState={src:'.cache/screen/a.mp4',start:0,duration:3,size:[640,360],marks:[{name:'apply',t:1,target:{rect:[100,100,160,50],text:'Apply'}}]};
const staticVideos=(parent,states)=>states.map((state,index)=>{
  const video=new Element('video');video.id=`demo-shot-${index}-screen-video`;
  video.setAttribute('src',state.src);video.setAttribute('muted','');video.setAttribute('playsinline','');video.setAttribute('preload','auto');
  video.dataset.start=String(state.start);video.dataset.duration=String(state.duration);video.dataset.mediaStart='0';video.dataset.trackIndex=String(index);video.dataset.screenClip='demo';
  parent.append(video);return video;
});
const authoredVideos=staticVideos(screenParent,[screenState,{...screenState,src:'.cache/screen/b.mp4',start:3}]);
context.window.VideoLayouts.renderChapter({chapterId:'demo',cast:{},shots:[
  {beatId:'a01',layout:'screen',screen:screenState,clip:'demo',title:'Apply setting',step:{n:1,of:3},callouts:[{mark:'apply',at:{sentence:0}}],zoom:[{mark:'apply',at:{sentence:0},scale:1.6}]},
  {beatId:'a01',layout:'screen',at:{sentence:1},screen:{...screenState,src:'.cache/screen/b.mp4',start:3},clip:'demo',title:'Apply setting',step:{n:2,of:3}}
],parent:screenParent});
const screenTweens=calls.slice(screenStart),screenFrame=screenParent.querySelector('[data-screen-frame]'),screenVideos=screenParent.querySelectorAll('video'),outline=screenParent.querySelector('[data-screen-callout]');
assert.equal(screenParent.querySelectorAll('[data-screen-frame]').length,1,'consecutive screens retain the frame');
assert.equal(screenParent.querySelectorAll('[data-screen-step]').length,1,'step counter shell persists');
assert.equal(screenVideos.length,2,'changed media gets a new video without discarding the old seekable node');
assert.deepEqual(screenVideos,authoredVideos,'layouts must preserve the exact static media nodes discovered by HyperFrames');
assert.ok(screenVideos.every(video=>video.id),'HyperFrames frame extraction requires a stable media id');
assert.equal(screenVideos[0].dataset.start,'0');assert.equal(screenVideos[1].dataset.start,'3');
assert.equal(screenVideos[0].dataset.mediaStart,'0');assert.equal(screenVideos[0].dataset.duration,'3');
assert.equal(screenVideos[0].getAttribute('src'),'.cache/screen/a.mp4');
assert.ok(Math.abs(screenFrame.offsetWidth/screenFrame.offsetHeight-640/360)<1e-12,'frame preserves captured aspect');
const fit=Math.min((screenFrame.offsetWidth-2)/640,(screenFrame.offsetHeight-2)/360),fitX=((screenFrame.offsetWidth-2)-640*fit)/2,fitY=((screenFrame.offsetHeight-2)-360*fit)/2;
for(const [actual,expected] of [[outline.offsetLeft,fitX+100*fit],[outline.offsetTop,fitY+100*fit],[outline.offsetWidth,160*fit],[outline.offsetHeight,50*fit]])assert.ok(Math.abs(actual-expected)<1e-9,'outline maps the captured rect through the fitted clip');
assert.equal(screenFrame.offsetTop+screenFrame.offsetHeight/2,528,'captured panel centers vertically within its content lane');
assert.equal(outline.parentElement,screenVideos[0].parentElement,'callout and video share their zoom transform');
const zoomTween=screenTweens.find(call=>call.target===outline.parentElement&&call.vars.scale===1.6);
assert.match(outline.style.outline,/solid var\(--accent\)$/,'accent outline remains distinct from an accent-colored captured control');
assert.ok(Number.parseFloat(outline.style.outlineOffset)>=4,'a visible gap separates the outline from the captured target edge');
const outlineEntrance=entrances(screenTweens,outline)[0];
assert.ok(outlineEntrance);assert.equal(outlineEntrance.from.y,0,'callouts fade at their measured target instead of rising onto it');
assert.equal(outlineEntrance.vars.y,0);
assert.ok(zoomTween);assert.equal(zoomTween.vars.duration,context.window.VideoMotion.move);
assert.ok(zoomTween.vars.x<=0&&zoomTween.vars.y<=0,'zoom cannot expose empty canvas');
assert.equal(entrances(screenTweens,screenFrame).length,1,'frame never re-enters on media replacement');
assert.ok(screenTweens.some(call=>call.target===screenVideos[1].parentElement&&call.at===3.15&&call.from?.opacity===0),'new media uses shared swap timing');
assert.ok(screenParent.querySelector('[data-screen-step]').children.some(el=>el.textContent==='2'),'only the step number replaces its leaf');
assert.equal(context.window.VideoLayouts.isScreenDecoration(screenFrame),true);
assert.equal(context.window.VideoLayouts.isScreenDecoration(outline),true);
const forgedScreen=new Element();forgedScreen.dataset.screenFrame='';forgedScreen.dataset.screenCallout='apply';
assert.equal(context.window.VideoLayouts.isScreenDecoration(forgedScreen),false,'custom fragments cannot forge producer-owned identity with attributes');
// Source stills occupy the left lane; captured controls retain their own fit and zoom.
const besideParent=new Element(),besideStart=calls.length,beside={image:'sources/notice.png',title:'Notice',callouts:[{rect:[20,30,100,40],at:{sentence:0}}]};
staticVideos(besideParent,[screenState,{...screenState,src:'.cache/screen/b.mp4',start:3},{...screenState,src:'.cache/screen/c.mp4',start:4}]);
context.window.VideoLayouts.renderChapter({chapterId:'demo',cast:{},shots:[
  {beatId:'a01',layout:'screen',tone:'mistake',beside,besideSize:[400,600],screen:screenState,clip:'demo',callouts:[{mark:'apply',at:{sentence:0}}],zoom:[{mark:'apply',at:{sentence:0},scale:1.6}]},
  {beatId:'a01',layout:'screen',at:{sentence:1},tone:'correct',beside:{image:beside.image,title:'Notice'},besideSize:[400,600],screen:{...screenState,src:'.cache/screen/b.mp4',start:3},clip:'demo'},
  {beatId:'a01',layout:'screen',at:{sentence:1,edge:'end'},tone:'correct',beside:{image:beside.image,title:'Notice'},besideSize:[400,600],screen:{...screenState,size:[640,640],src:'.cache/screen/c.mp4',start:4},clip:'demo'}
],parent:besideParent});
const besideTweens=calls.slice(besideStart),source=besideParent.querySelector('[data-screen-document]'),sourceImage=source.querySelector('img'),sourceOutline=source.querySelector('[data-document-callout]'),rightFrame=besideParent.querySelector('[data-screen-frame]'),tone=besideParent.querySelector('[data-screen-tone]');
assert.equal(besideParent.querySelectorAll('[data-screen-document]').length,1,'unchanged source still persists across screen shots');
assert.equal(besideParent.querySelectorAll('img').length,1,'unchanged source image is not rebuilt');
assert.ok(source.offsetLeft+source.offsetWidth<rightFrame.offsetLeft,'source document reads before the form, left to right');
assert.equal(source.offsetTop,rightFrame.offsetTop,'source and screen lanes share a fixed top');
assert.ok(source.offsetTop+source.offsetHeight<=876&&rightFrame.offsetTop+rightFrame.offsetHeight<=876,'both lanes fit the content area');
assert.equal(source.offsetHeight,rightFrame.offsetHeight,'both panels reserve the same full-height content box');
assert.equal(source.offsetTop+source.offsetHeight/2,(180+876)/2,'panels are vertically centered in the content area');
assert.ok(source.offsetWidth/(1704-40)>=.35&&source.offsetWidth/(1704-40)<=.4,'source aspect chooses a narrower 35 to 40 percent lane');
assert.equal(source.querySelector('[data-video-key="screen:document:sources/notice.png:title"]').parentElement,source,'source heading belongs inside its panel');
const sourceFit=Math.min((source.offsetWidth-2)/400,(source.offsetHeight-64-2)/600),sourceX=(source.offsetWidth-2-400*sourceFit)/2,sourceY=64+(source.offsetHeight-64-2-600*sourceFit)/2;
for(const [actual,expected] of [[sourceImage.offsetWidth,400*sourceFit],[sourceImage.offsetHeight,600*sourceFit],[sourceOutline.offsetLeft,sourceX+20*sourceFit],[sourceOutline.offsetTop,sourceY+30*sourceFit],[sourceOutline.offsetWidth,100*sourceFit],[sourceOutline.offsetHeight,40*sourceFit]])assert.ok(Math.abs(actual-expected)<1e-9,'source geometry comes from the PNG pixel dimensions');
assert.equal(entrances(besideTweens,source).length,1,'persistent document has one lifetime entrance');
assert.ok(!besideTweens.some(call=>call.target===source&&call.at>=3&&['left','top','width','height'].some(key=>key in call.vars)),'source geometry stays fixed when the next captured clip changes aspect');
assert.equal(besideParent.querySelectorAll('[data-screen-tone]').length,1,'changing tone retains the badge shell');
assert.equal(tone.style.whiteSpace,'nowrap','tone cannot wrap into the source title after integer DOM width normalization');
assert.ok(tone.children.some(el=>el.textContent==='Common mistake')&&tone.children.some(el=>el.textContent==='Do this instead'),'tone always carries explicit words');
const mistakeTone=tone.children.find(el=>el.textContent==='Common mistake'),correctTone=tone.children.find(el=>el.textContent==='Do this instead');
assert.ok(exitsAt(besideTweens,mistakeTone,3),'old tone text animates out');
assert.deepEqual(entrances(besideTweens,correctTone).map(call=>call.at),[3.15],'correct tone swaps once and persists on the next shot');
assert.ok(besideTweens.some(call=>call.target===besideParent.querySelector('[data-screen-callout]').parentElement&&call.vars.scale===1.6),'clip-side zoom still works beside a source');
const besideClip=besideParent.querySelector('[data-screen-callout]'),besideZoom=besideTweens.find(call=>call.target===besideClip.parentElement&&call.vars.scale===1.6).vars;
assert.ok(besideClip.offsetLeft*besideZoom.scale+besideZoom.x>=0&&besideClip.offsetTop*besideZoom.scale+besideZoom.y>=0&&(besideClip.offsetLeft+besideClip.offsetWidth)*besideZoom.scale+besideZoom.x<=rightFrame.offsetWidth-2&&(besideClip.offsetTop+besideClip.offsetHeight)*besideZoom.scale+besideZoom.y<=rightFrame.offsetHeight-2,'zoom keeps the entire captured target inside the panel');
// An explicit end is fully invisible before a save/navigation replaces the target.
const endedParent=new Element(),endedStart=calls.length;
staticVideos(endedParent,[screenState,{...screenState,start:3}]);
context.window.VideoLayouts.renderChapter({chapterId:'demo',cast:{},shots:[
  {beatId:'a01',layout:'screen',screen:screenState,clip:'demo',beside:{...beside,callouts:[{rect:[20,30,100,40],at:{sentence:0},until:{sentence:1}}]},besideSize:[400,600],callouts:[{mark:'apply',at:{sentence:0},until:{sentence:1}}]},
  {beatId:'a01',layout:'screen',screen:{...screenState,start:3},clip:'demo',at:{sentence:1}}
],parent:endedParent});
const endedTweens=calls.slice(endedStart);
for(const selector of ['[data-screen-callout]','[data-document-callout]']){
  const el=endedParent.querySelector(selector),exits=endedTweens.filter(call=>call.target===el&&call.vars.opacity===0&&!call.initial);
  assert.equal(exits.length,1,'an ended callout must not flash back at the next shot');
  assert.ok(Math.abs(exits[0].at+exits[0].vars.duration-3)<1e-9,'until completes the outline fade at the invalidating cue');
}
const shortParent=new Element(),shortStart=calls.length;
staticVideos(shortParent,[screenState]);
context.window.VideoLayouts.renderChapter({chapterId:'demo',cast:{},shots:[
  {beatId:'a01',layout:'screen',screen:screenState,clip:'demo',callouts:[{mark:'apply',at:{sentence:0},until:{sentence:0,phrase:'a'}},{mark:'apply',at:{sentence:1},until:{sentence:1,edge:'end'}},{mark:'apply',at:{sentence:1,phrase:'later'}}]}
],parent:shortParent});
const shortTweens=calls.slice(shortStart),shortOutline=shortParent.querySelector('[data-screen-callout]'),shortEntrance=entrances(shortTweens,shortOutline)[0],shortExit=shortTweens.find(call=>call.target===shortOutline&&call.vars.opacity===0&&!call.initial);
assert.ok(shortEntrance.at+shortEntrance.vars.duration<=shortExit.at,'short callout windows never overlap entrance and exit');
assert.ok(Math.abs(shortExit.at+shortExit.vars.duration-K.cue('demo','a01',{sentence:0,phrase:'a'}))<1e-9,'a short window still ends exactly at until');
const cappedOutline=shortParent.querySelectorAll('[data-screen-callout]')[1],cappedExit=shortTweens.find(call=>call.target===cappedOutline&&call.vars.opacity===0&&!call.initial);
assert.ok(Math.abs(cappedExit.at+cappedExit.vars.duration-K.cue('demo','a01',{sentence:1,phrase:'later'}))<1e-9,'the next callout ends an outline earlier than until');
const mistakeStart=calls.length,mistakes=render({layout:'mistakes',shotPath:'beats.a01.shots[0]',items:[{mistake:'Save before choosing',fix:'Choose the kind first',at:{sentence:0}},{id:'preview',mistake:'Skip review',fix:'Read the preview',at:{sentence:1}}]});
const mistakeRows=mistakes.querySelectorAll('[data-video-row]'),mistakeTweens=calls.slice(mistakeStart);
assert.equal(mistakeRows.length,2);
assert.equal((mistakeRows[0].offsetTop+mistakeRows[1].offsetTop+mistakeRows[1].offsetHeight)/2,(180+876)/2,'all mistake slots form one vertically centered block before reveal');
assert.ok(mistakeRows[1].offsetTop-mistakeRows[0].offsetTop-mistakeRows[0].offsetHeight>=64,'mistake rows reserve a generous stationary gap');
mistakeRows.forEach((el,i)=>{
  assert.deepEqual(entrances(mistakeTweens,el).map(call=>call.at),[i?3:1],'mistake and fix reveal together at their narration cue');
  assert.equal(el.children[0].children[0].textContent,'Mistake');assert.equal(el.children[1].children[0].textContent,'Instead');
  assert.ok(el.children[0].offsetLeft<el.children[1].offsetLeft,'mistake precedes its fix in two columns');
  assert.equal(el.children[0].children[1].style.fontSize,'40px','mistake labels match the board teaching-label scale');
});
const checklistStart=calls.length,checklist=render({layout:'checklist',shotPath:'beats.a01.shots[0]',items:[{text:'Choose the kind',at:{sentence:0}},{text:'Read the preview',at:{sentence:1}}]});
const checklistRows=checklist.querySelectorAll('[data-video-row]');
assert.equal((checklistRows[0].offsetTop+checklistRows[1].offsetTop+checklistRows[1].offsetHeight)/2,(180+876)/2,'all checklist slots form one vertically centered block before reveal');
assert.ok(checklistRows[1].offsetTop-checklistRows[0].offsetTop-checklistRows[0].offsetHeight>=48,'checklist rows reserve a generous stationary gap');
assert.equal(checklistRows[0].offsetLeft+checklistRows[0].offsetWidth/2,960,'short checklist is horizontally centered, not a full-width empty row');
assert.equal(mistakeRows[0].offsetLeft+mistakeRows[0].offsetWidth/2,960,'mistake pairs are horizontally centered together');
const centeredSamples=[
  {layout:'board',options:[{id:'one',label:'One option'}],highlights:[]},
  {layout:'stat',value:'2',label:'Candidates',qualifier:'Synthetic example'},
  {layout:'code',caption:'Example',lines:[{text:'return result;'}]},
  {layout:'conflict',first:{name:'First'},second:{name:'Second'},label:'Two claims'},
  {layout:'compare',left:{title:'Before',lines:['Old claim']},right:{title:'After',lines:['New claim']}},
  {layout:'ranked',items:Array.from({length:5},(_,i)=>({id:`r${i}`,name:`Rank ${i+1}`})),cutoff:5}
];
for(const sample of centeredSamples)for(const cast of [[],['home']]){
  const result=render({...sample,cast}),parts=result.querySelector('[data-video-layout]').children;
  const left=Math.min(...parts.map(el=>el.offsetLeft)),right=Math.max(...parts.map(el=>el.offsetLeft+el.offsetWidth+(sample.layout==='conflict'?32:0)));
  const top=Math.min(...parts.map(el=>el.offsetTop)),bottom=Math.max(...parts.map(el=>el.offsetTop+el.offsetHeight));
  assert.equal((left+right)/2,cast.length?1232:960,`${sample.layout} group is horizontally centered`);
  assert.equal((top+bottom)/2,528,`${sample.layout} group is vertically centered`);
}
for(const subtitle of [undefined,'A supporting line']){
  const titleOnly=render({layout:'title',title:'Only the title',...(subtitle?{subtitle}:{})}),parts=titleOnly.querySelector('[data-video-layout]').children;
  assert.equal((Math.min(...parts.map(el=>el.offsetTop))+Math.max(...parts.map(el=>el.offsetTop+el.offsetHeight)))/2,540,'title-only block is centered on the frame');
  assert.ok(parts.every(el=>el.style.textAlign==='center'&&el.offsetLeft+el.offsetWidth/2===960),'title and subtitle share the horizontal center');
  assert.equal(context.window.VideoLayouts.titleOnlyBlock(parts[0]).length,parts.length,'only producer-owned title blocks receive centered-title geometry checks');
}
const forgedTitle=new Element();forgedTitle.dataset.videoTitle='';
assert.equal(context.window.VideoLayouts.titleOnlyBlock(forgedTitle),undefined,'authored title attributes cannot forge producer identity');
const headingParent=new Element(),headingCalls=calls.length;
const headingTimeline=context.window.VideoLayouts.renderChapter({chapterId:'demo',cast:{},shots:[
  {beatId:'a01',layout:'title',title:'A retained heading'},
  {beatId:'a01',layout:'entities',at:{sentence:1},items:[{id:'one',name:'New content'}]}
],parent:headingParent});
const retainedHeading=headingParent.querySelector('[data-video-title]');
assert.ok(context.window.VideoLayouts.titleOnlyBlock(retainedHeading),'backward seeks preserve the initial title-only identity');
headingTimeline.clock=3;
assert.equal(context.window.VideoLayouts.titleOnlyBlock(retainedHeading),undefined,'a retained title is not title-only when cards share its shot');
assert.ok(calls.slice(headingCalls).some(call=>call.target===retainedHeading&&call.vars.top==='60px'&&call.vars.textAlign==='left'),'inherited title returns to the heading band when content arrives');
const explicitParent=new Element(),explicitCalls=calls.length;
context.window.VideoLayouts.renderChapter({chapterId:'demo',cast:{},shots:[
  {beatId:'a01',layout:'title',title:'A retained heading'},
  {beatId:'a01',layout:'entities',at:{sentence:1},title:'A retained heading',items:[{id:'one',name:'New content'}]}
],parent:explicitParent});
const explicitHeading=explicitParent.querySelector('[data-video-title]');
assert.ok(calls.slice(explicitCalls).some(call=>call.target===explicitHeading&&call.vars.textAlign==='left'),'a repeated explicit title leaves title-only centering');
checklist.querySelectorAll('[data-video-row]').forEach((el,i)=>{
  const cue=i?3:1,path=el.querySelector('path'),tweens=calls.slice(checklistStart);
  assert.equal(el.firstElementChild.style.fontSize,'40px','checklist text matches board labels');
  assert.equal(el.querySelector('svg').style.width,'44px','checks scale with their 40px labels');
  assert.equal(context.window.VideoLayouts.isChecklistMark(path),true,'only the layout producer identifies check marks outside connector-only geometry rules');
  assert.deepEqual(entrances(tweens,el).map(call=>call.at),[cue],'checklist row enters when spoken');
  assert.ok(tweens.some(call=>call.target===path&&call.at===cue+.45&&call.from?.strokeDashoffset===1&&call.vars.strokeDashoffset===0),'check mark draws after the row entrance through shared motion');
});
assert.equal(context.window.VideoLayouts.isChecklistMark(new Element('path','http://www.w3.org/2000/svg')),false,'authored SVG cannot forge a checklist mark identity');
const tokens=await readFile(join(root,'kit/tokens.css'),'utf8'),success=tokens.match(/--success:(#[0-9a-f]{6})/i)?.[1];
assert.ok(success,'success color has a shared token');
const luminance=hex=>{const rgb=hex.slice(1).match(/../g).map(v=>Number.parseInt(v,16)/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);return rgb[0]*.2126+rgb[1]*.7152+rgb[2]*.0722;};
for(const background of ['#f5f5f7','#ffffff'])assert.ok((luminance(background)+.05)/(luminance(success)+.05)>=4.5,'success text meets AA on canvas and surface');
// One rendered chapter covers every layout and both visible-state mutation seams.
const chapterShots=[
  {layout:'title',title:'Start',subtitle:'One complete claim'},
  {layout:'entities',items:[{id:'a',name:'Entity'}]},
  {layout:'pipeline',steps:[{id:'a',name:'Pipeline'}]},
  {layout:'board',options:[{id:'a',label:'Option',rule:'A rule'}],highlights:[{option:'a',at:{sentence:0}}]},
  {layout:'stat',value:'2',label:'Count',qualifier:'Invented example'},
  {layout:'bars',rows:[{label:'Bar',value:2}],max:2,unit:'s',ticks:[{value:0,label:'0'},{value:2,label:'2 s'}]},
  {layout:'code',caption:'Code',lines:[{text:'const value = 2;'}],highlight:{line:0,at:{sentence:0}}},
  {layout:'conflict',first:{name:'First'},second:{name:'Second'},label:'Overlap'},
  {layout:'ranked',items:[{name:'Candidate'}]},
  {layout:'regions',outer:{name:'Outer'},inner:{name:'Inner'},member:'home'},
  {layout:'compare',left:{title:'Before',lines:['One']},right:{title:'After',lines:['Two']}},
  {layout:'custom',fragment:'<div>Custom claim</div>'}
].map((shot,i)=>({...shot,beatId:'a01',shotPath:`beats.a01.shots[${i}]`,at:{sentence:i},...(shot.highlights?{highlights:shot.highlights.map(h=>({...h,at:{sentence:i}}))}:{}),...(shot.highlight?{highlight:{...shot.highlight,at:{sentence:i}}}:{})}));
context.window.videoTimeline.beats[0].sentences=chapterShots.map((_,i)=>({start:i*2,end:i*2+1,text:'A claim.'}));
context.window.videoTimeline.chapters[0].end=24;
const motionStart=calls.length;
context.window.VideoLayouts.renderChapter({chapterId:'demo',subject:'home',cast:{home:{name:'Case file'}},shots:chapterShots,parent:new Element()});
const visibleProperties=['opacity','backgroundColor','borderColor','color'],motionCalls=calls.slice(motionStart);
for(const call of motionCalls){
  if(!call.initial&&visibleProperties.some(key=>key in call.vars))assert.notEqual(call.kind,'set','visible changes must tween, never tl.set');
  if(call.vars.opacity===1&&call.from?.opacity===0){
    assert.ok(call.vars.duration>=context.window.VideoMotion.duration.enter*.9,'entrances must last at least 0.9 * M.duration.enter');
    assert.ok(Number.isFinite(call.from.y)&&call.from.y!==call.vars.y,'entrances must rise, not just fade');
  }
}
assert.ok(motionCalls.some(call=>call.target.id==='demo-shot-3-option-a'&&call.vars.borderColor==='#0071E3'&&call.kind==='fromTo'&&call.vars.duration>=.3),'board highlights must tween');
assert.ok(motionCalls.some(call=>call.target.className==='vk-code-line'&&call.vars.color==='#0071E3'&&call.kind==='fromTo'),'code highlights must tween');
assert.ok(motionCalls.some(call=>call.at===24-context.window.VideoMotion.duration.exit&&call.vars.opacity===0),'chapter content and canvas exit before the static host cuts away');
assert.ok(!motionCalls.some(call=>call.kind==='fromTo'&&call.vars.opacity===1&&call.from?.opacity===0&&call.vars.duration<.405),'rise entrances cannot regress to 0.2s');
const temp=await mkdtemp(join(tmpdir(),'create-video-kit-'));
try {
  await writeFile(join(temp,'prepare.mjs'),await readFile(join(root,'prepare.mjs')));
  await writeFile(join(temp,'video.json'),JSON.stringify({title:'A < B'}));
  await mkdir(join(temp,'sections')); await writeFile(join(temp,'sections/intro.html'),'<template></template>');
  const data={fps:30,width:1920,height:1080,total_seconds:4,chapters:[{id:'intro',title:'Intro',start:0,end:4}],beats:[{id:'a01',chapter:'intro',start:0,duration:4}]};
  await writeFile(join(temp,'timeline.json'),JSON.stringify(data));
  const prepare=()=>spawnSync(process.execPath,['prepare.mjs','--require-timeline'],{cwd:temp,encoding:'utf8'});
  assert.equal(prepare().status,0);
  const html=await readFile(join(temp,'index.html'),'utf8'),before=await stat(join(temp,'index.html'));
  assert.match(html,/data-composition-src="sections\/intro.html" data-start="0" data-duration="4"/);
  assert.match(html,/<title>A &lt; B<\/title>/);
  assert.equal(prepare().status,0);
  assert.equal((await stat(join(temp,'index.html'))).mtimeMs,before.mtimeMs,'prepare must not rewrite identical output');
  data.chapters[0].id='intro_a'; data.beats[0].chapter='intro_a'; data.beats[0].id='a_01';
  await writeFile(join(temp,'sections/intro_a.html'),'<template></template>');
  await writeFile(join(temp,'timeline.json'),JSON.stringify(data));
  assert.equal(prepare().status,0,'underscore ids must match the CLI contract');
  data.chapters[0].id='../escape'; await writeFile(join(temp,'timeline.json'),JSON.stringify(data));
  assert.notEqual(prepare().status,0,'unsafe chapter paths must fail closed');
  data.chapters[0].id='core'; data.beats[0].chapter='core'; await writeFile(join(temp,'timeline.json'),JSON.stringify(data));
  const uncomposed=prepare();
  assert.equal(uncomposed.status,1,'a chapter without a composed section must fail');
  assert.equal(uncomposed.stderr.trim(),'Missing sections/core.html for chapter core. Run create-video compose after narrate, before lint, check or render.','missing sections must name compose, not print a stack');
} finally { await rm(temp,{recursive:true,force:true}); }
console.log('kit checks passed: edge attachment, obstacle routing, blocked-route refusal, source/value guards, proportional axis, spring endpoints, keyed object constancy, spoken rule reveals, changed/new/removed objects, static-host timing, escaping, idempotence, unsafe-id refusal');
