/* Rendered geometry producer for create-video lint. Runs only in headless Chrome. */
(() => {
  function selector(el) {
    if (el.id) return `#${CSS.escape(el.id)}`;
    const parent = el.parentElement;
    return parent ? `${selector(parent)} > ${el.localName}:nth-child(${Array.prototype.indexOf.call(parent.children, el) + 1})` : el.localName;
  }
  function opacity(el) {
    let alpha = 1;
    for (let p = el; p; p = p.parentElement) {
      const s = getComputedStyle(p);
      if (s.display === 'none' || s.visibility !== 'visible') return 0;
      alpha *= Number(s.opacity);
    }
    return alpha;
  }
  function colorAlpha(color) {
    if (color === 'transparent') return 0;
    const match = color.match(/rgba\([^,]+,[^,]+,[^,]+,\s*([\d.]+)\)/);
    return match ? Number(match[1]) : 1;
  }
  function rect(b) { return {x:b.x,y:b.y,w:b.width,h:b.height}; }
  window.__createVideoLintProbe = function(castNames) {
    const elements = [...document.querySelectorAll('body *')];
    const visible = el => {
      const b = el.getBoundingClientRect();
      const hasGeometry = el instanceof SVGElement ? b.width > 0 || b.height > 0 : b.width > 0 && b.height > 0;
      if(el.localName==='path'){
        const s=getComputedStyle(el),dash=parseFloat(s.strokeDasharray),offset=Math.abs(parseFloat(s.strokeDashoffset));
        if(dash>0&&offset>=el.getTotalLength()-.01)return false;
      }
      return opacity(el) > .01 && hasGeometry && b.right >= 0 && b.bottom >= 0 && b.left < 1920 && b.top < 1080;
    };
    const progress = el => !!el.closest('[data-video-progress], #chapter-progress') || !!el.querySelector('.vk-chapter-track') || !!el.closest('.vk-chapter-label,.vk-chapter-track');
    const cards = elements.filter(el => {
      if (!visible(el) || progress(el)) return false;
      if (window.VideoLayouts?.isScreenDecoration(el)) return false;
      if (el.matches('.vk-card,[data-video-card],[data-video-cast]')) return true;
      const s = getComputedStyle(el), b = el.getBoundingClientRect();
      return b.width >= 80 && b.height >= 40 && parseFloat(s.borderRadius) > 0 && (parseFloat(s.borderWidth) > 0 || colorAlpha(s.backgroundColor) > 0);
    });
    const texts = [];
    for (const el of elements) {
      if (!visible(el)) continue;
      const s = getComputedStyle(el);
      if (colorAlpha(s.color) * opacity(el) <= .01) continue;
      for (const child of el.childNodes) {
        if (child.nodeType !== Node.TEXT_NODE || !child.textContent.trim()) continue;
        const range = document.createRange(); range.selectNodeContents(child);
        for (const box of range.getClientRects()) {
          if (!box.width || !box.height) continue;
          const card=cards.filter(c=>c.contains(el)).at(-1);
          const navigation=el.matches('.vk-chapter-label')?{chapter:el.dataset.videoChapter??child.textContent.trim(),available:el.getBoundingClientRect().width}:undefined;
          texts.push({selector:selector(el), text:child.textContent.trim(), fontSize:parseFloat(s.fontSize), ...rect(box), progress:progress(el), navigation, card:card?selector(card):null});
        }
      }
    }
    const cardData = cards.map(el => {
      const ownTexts = texts.filter(t => el.contains(document.querySelector(t.selector)));
      const explicit = el.hasAttribute('data-video-cast');
      // Legacy agent sections predate cast metadata. Identity comes from the manifest,
      // or the kit's explicit Home identity label, never a guessed id substring.
      const cast = explicit || ownTexts.some(t => castNames.includes(t.text)) || ownTexts.some(t => t.text === 'Home');
      return {selector:selector(el), ...rect(el.getBoundingClientRect()), texts:ownTexts.map(t=>t.text), cast};
    });
    for(const t of texts){
      const el=document.querySelector(t.selector),card=cards.filter(c=>c.contains(el)).at(-1);
      t.caseCode=el.matches('[data-case-code]');
      if(t.caseCode)t.caseLabels=texts.filter(other=>{const label=document.querySelector(other.selector);return label.matches('[data-case-label]')&&label.closest('[data-case-status]')===el.closest('[data-case-status]');}).map(other=>other.text);
      t.code=!!el.closest('pre,code,.vk-mono');
      t.labelPeers=texts.filter(other=>{
        const sibling=document.querySelector(other.selector);
        const cardName=card && sibling?.parentElement===card && other.selector===texts.find(item=>card.contains(document.querySelector(item.selector)))?.selector;
        return sibling!==el && sibling?.parentElement===el.parentElement && !sibling.matches('h1,h2,h3,.vk-label,[data-video-name]') && !cardName;
      }).map(other=>other.text);
    }
    const titleElements = elements.filter(el => visible(el) && !cards.some(c=>c.contains(el)) && (el.matches('[data-video-title],h1,h2') || /(?:^|\s)[\w-]*heading(?:\s|$)/.test(el.className?.baseVal ?? el.className)));
    const titles = titleElements.map(el => ({selector:selector(el), ...rect(el.getBoundingClientRect())}));
    const painted = elements.filter(el => {
      if (!visible(el) || progress(el) || el.localName === 'svg') return false;
      const s=getComputedStyle(el), b=el.getBoundingClientRect();
      const svgPaint = el instanceof SVGElement && (s.stroke !== 'none' && colorAlpha(s.stroke) > 0 || s.fill !== 'none' && colorAlpha(s.fill) > 0);
      return b.width < 1920 && b.height < 1080 && (svgPaint || el.matches('img,canvas,video') || colorAlpha(s.backgroundColor) > 0 || parseFloat(s.borderWidth) > 0);
    }).map(el=>{
      const box=el.getBoundingClientRect(),frame=el.closest('[data-screen-frame]');
      if(!frame||!window.VideoLayouts?.isScreenDecoration(frame))return {selector:selector(el),...rect(box)};
      // The rounded frame clips zoomed video. Measure its visible paint, not hidden overflow.
      const clip=frame.getBoundingClientRect(),x=Math.max(box.left,clip.left),y=Math.max(box.top,clip.top);
      return {selector:selector(el),x,y,w:Math.max(0,Math.min(box.right,clip.right)-x),h:Math.max(0,Math.min(box.bottom,clip.bottom)-y)};
    });
    // The kit owns title-only identity. An unrevealed card is still planned content,
    // and author-controlled attributes cannot turn its heading into an exemption.
    const titleRoots=titleElements.filter(el=>!titleElements.some(parent=>parent!==el&&parent.contains(el)));
    const titleGroup=titleRoots.length===1?window.VideoLayouts?.titleOnlyBlock?.(titleRoots[0]):undefined,titleTexts=texts.filter(t=>!t.progress);
    let titleBlock;
    if(titleGroup?.length&&!cards.length&&!painted.length&&titleTexts.length&&titleTexts.every(t=>titleGroup.some(el=>el.contains(document.querySelector(t.selector))))){
      const boxes=titleGroup.map(el=>el.getBoundingClientRect()),left=Math.min(...boxes.map(b=>b.left)),top=Math.min(...boxes.map(b=>b.top));
      titleBlock={selector:selector(titleRoots[0]),x:left,y:top,w:Math.max(...boxes.map(b=>b.right))-left,h:Math.max(...boxes.map(b=>b.bottom))-top,centeredText:titleTexts.every(t=>Math.abs(t.x+t.w/2-960)<=4)};
    }
    const paths = elements.filter(el => {
      // An authored illustration (data-video-illustration on its root) draws curves on purpose; connector geometry
      // applies only to links between cards. Its paths still count as paint for band, collision and pop checks.
      if(el.localName!=='path' || !visible(el) || window.VideoLayouts?.isChecklistMark(el) || el.closest('[data-video-illustration]'))return false;
      const s=getComputedStyle(el);
      if(s.stroke==='none'||colorAlpha(s.stroke)<=.01||Number(s.strokeOpacity)<=.01)return false;
      const dash=parseFloat(s.strokeDasharray), offset=Math.abs(parseFloat(s.strokeDashoffset));
      return !(dash>0 && offset>=el.getTotalLength()-.01);
    }).map(el => {
      const matrix=el.getScreenCTM();
      return {selector:selector(el), d:el.getAttribute('d') || '', matrix:matrix ? [matrix.a,matrix.b,matrix.c,matrix.d,matrix.e,matrix.f] : [1,0,0,1,0,0], box:rect(el.getBoundingClientRect())};
    });
    const arrows=[];
    for(const el of elements){
      if(el.localName==='marker'){
        const svg=el.closest('svg');
        if(svg&&opacity(svg)>.01)arrows.push({selector:selector(el),kind:'marker'});
        continue;
      }
      if(!(el instanceof SVGElement)||!visible(el))continue;
      const s=getComputedStyle(el);
      if([s.markerStart,s.markerMid,s.markerEnd].some(value=>value&&value!=='none'))arrows.push({selector:selector(el),kind:'marker-attribute'});
      if(!['polygon','path'].includes(el.localName))continue;
      const matrix=el.getScreenCTM();
      const transform=p=>{const q=new DOMPoint(p.x,p.y).matrixTransform(matrix);return [q.x,q.y];};
      const endpoints=[...el.closest('svg').querySelectorAll('path')].filter(path=>path!==el&&visible(path)&&getComputedStyle(path).stroke!=='none').flatMap(path=>{
        const length=path.getTotalLength(),m=path.getScreenCTM();
        return [path.getPointAtLength(0),path.getPointAtLength(length)].map(p=>{const q=new DOMPoint(p.x,p.y).matrixTransform(m);return [q.x,q.y];});
      });
      arrows.push({selector:selector(el),kind:'shape',kit:!!el.closest('.vk-component,[data-video-kit]'),points:el.localName==='polygon'?[...el.points].map(transform):undefined,d:el.getAttribute('d')??undefined,matrix:matrix?[matrix.a,matrix.b,matrix.c,matrix.d,matrix.e,matrix.f]:undefined,routeEndpoints:endpoints});
    }
    const reveals=elements.filter(el=>el.dataset.videoRow!==undefined||el.dataset.videoRows!==undefined).flatMap(el=>{
      const paths=el.dataset.videoRows===undefined?[el.dataset.videoRow]:JSON.parse(el.dataset.videoRows),reused=new Set(JSON.parse(el.dataset.videoReusedRows||'[]'));
      return paths.map(path=>({path,visible:visible(el),reused:reused.has(path)}));
    });
    const laneGroups=elements.flatMap(el=>{
      const group=window.VideoLayouts?.laneGroup?.(el);
      if(!group?.parts.length||!visible(el)||!group.parts.some(visible))return [];
      const boxes=group.parts.map(part=>part.getBoundingClientRect()),left=Math.min(...boxes.map(b=>b.left)),top=Math.min(...boxes.map(b=>b.top));
      return [{selector:selector(el),x:left,y:top,w:Math.max(...boxes.map(b=>b.right))+group.overflow-left,h:Math.max(...boxes.map(b=>b.bottom))-top,laneX:group.x,laneWidth:group.width}];
    });
    return {texts, cards:cardData, titles, titleBlock, laneGroups, painted, paths, arrows, reveals};
  };
  // The registered GSAP timelines produce cues, including trusted custom fragments.
  window.__createVideoMotionCues = function() {
    const cues=new Map(), chapters=window.videoTimeline.chapters;
    for(const chapter of chapters){
      const timeline=window.__timelines?.[chapter.id];
      if(!timeline?.getChildren)throw new Error(`Missing rendered timeline for ${chapter.id}.`);
      const hosts=[...document.querySelectorAll('[data-video-layout][data-video-cue]')].filter(el=>el.id.startsWith(`${chapter.id}-shot-`));
      const add=local=>{
        const time=Number((chapter.start+local).toFixed(6));
        if(time<chapter.start||time>=chapter.end)return;
        const host=hosts.filter(el=>Number(el.dataset.videoCue)<=local+.000001).at(-1);
        cues.set(time,{time,shot:host?.dataset.videoShot||`sections/${chapter.id}.html`});
      };
      const walk=(tl,offset=0,scale=1)=>{
        for(const child of tl.getChildren(false,true,true)){
          const start=offset+child.startTime()/scale;add(start);
          if(child.getChildren)walk(child,start,scale*child.timeScale());
        }
      };
      add(0);hosts.forEach(el=>add(Number(el.dataset.videoCue)));walk(timeline);
    }
    return [...cues.values()].sort((a,b)=>a.time-b.time);
  };
  window.__createVideoConstancyBoundaries = function() {
    const boundaries=[];
    for(const chapter of window.videoTimeline.chapters){
      const hosts=[...document.querySelectorAll('[data-video-layout][data-video-shot][data-video-cue]')]
        .filter(el=>el.id.startsWith(`${chapter.id}-shot-`))
        .sort((a,b)=>Number(a.dataset.videoCue)-Number(b.dataset.videoCue));
      for(let i=1;i<hosts.length;i++){
        const time=chapter.start+Number(hosts[i].dataset.videoCue);
        if(time<=chapter.start||time>=chapter.end)continue;
        boundaries.push({time,shot:hosts[i].dataset.videoShot,end:Math.min(chapter.end,i+1<hosts.length?chapter.start+Number(hosts[i+1].dataset.videoCue):chapter.end),
          hypotheticalTransition:(hosts[i-1].dataset.videoHypotheticalShot==='true')!==(hosts[i].dataset.videoHypotheticalShot==='true')});
      }
    }
    return boundaries;
  };
  window.__createVideoConstancyProbe = function(boundary) {
    const frames=[], step=1/30, end=Math.min(boundary.time+.9,boundary.end-.001);
    const times=[Math.max(0,boundary.time-step)];
    for(let time=boundary.time;time<end;time+=step)times.push(time);
    times.push(end);
    const distance=(a,b)=>Math.max(Math.abs(a.x-b.x),Math.abs(a.y-b.y),Math.abs(a.w-b.w),Math.abs(a.h-b.h));
    const normalize=text=>text.replace(/\s+/g,' ').trim();
    for(const at of times){
      const time=Number(at.toFixed(6));window.__player.renderSeek(time,{exact:true});
      const elements=[];
      for(const el of document.querySelectorAll('body *')){
        if(['script','style','link','template','meta','head','title'].includes(el.localName)||el.closest('[data-video-progress],#chapter-progress'))continue;
        const s=getComputedStyle(el), box=el.getBoundingClientRect();
        if(!box.width||!box.height)continue;
        const alpha=opacity(el),file=el.closest('[data-video-case-file]');
        const caseFile=file?selector(file):null,caseOpacity=file?Number(getComputedStyle(file).opacity):1;
        const key=el.dataset.videoKey, target=key?`[data-video-key=${JSON.stringify(key)}]`:selector(el);
        const add=(kind,content,b,paintAlpha=1)=>elements.push({key,selector:target,kind,content,...rect(b),opacity:alpha*paintAlpha,caseFile,caseOpacity});
        // Direct text nodes and their line boxes avoid duplicate ancestor blobs.
        let atom=0;
        for(const child of el.childNodes){
          if(child.nodeType!==3||!normalize(child.textContent))continue;
          const range=document.createRange();range.selectNodeContents(child);
          for(const b of range.getClientRects())if(b.width&&b.height)add(`text:${atom++}`,normalize(child.textContent),b,colorAlpha(s.color));
        }
        const background=colorAlpha(s.backgroundColor),border=['Top','Right','Bottom','Left'].some(side=>parseFloat(s[`border${side}Width`])>0&&s[`border${side}Style`]!=='none'&&colorAlpha(s[`border${side}Color`])>0);
        const svg=['path','line','rect','circle','ellipse','polygon','polyline'].includes(el.localName);
        if(background>0||border||svg){
          const geometry=svg?['d','points','x1','y1','x2','y2','cx','cy','r'].map(name=>el.getAttribute(name)||'').join('|'):'';
          add(`shape:${el.localName}`,`${normalize(el.textContent||'')}|${geometry}`,box,Math.max(background,border?1:0,svg?Math.max(s.fill==='none'?0:colorAlpha(s.fill),s.stroke==='none'?0:colorAlpha(s.stroke)):0));
        }
      }
      frames.push({time,elements});
    }
    const findings=[],before=frames[0].elements,after=frames.at(-1).elements,used=new Set();
    for(const initial of before){
      if(initial.opacity<=.01)continue;
      const same=el=>el.kind===initial.kind&&el.content===initial.content;
      const candidates=after.filter(el=>!used.has(el)&&el.opacity>.01&&same(el)&&distance(initial,el)<=1);
      const settled=candidates.find(el=>initial.key&&el.key===initial.key)||candidates[0];
      if(!settled)continue;
      used.add(settled);
      // Exempt only the documented 1 <-> .45 transition on this same case
      // file, never arbitrary ancestor fades or its child status entrances.
      const dim=boundary.hypotheticalTransition&&initial.caseFile&&initial.caseFile===settled.caseFile&&
        (Math.abs(initial.caseOpacity-1)<.001&&Math.abs(settled.caseOpacity-.45)<.001||Math.abs(initial.caseOpacity-.45)<.001&&Math.abs(settled.caseOpacity-1)<.001);
      const baseline=initial.opacity/(dim?initial.caseOpacity:1);
      for(const frame of frames.slice(1)){
        const matches=frame.elements.filter(same);
        const identities=matches.filter(el=>initial.key&&el.key===initial.key||settled.key&&el.key===settled.key||el.selector===initial.selector||el.selector===settled.selector);
        const pool=identities.length?identities:matches.filter(el=>distance(initial,el)<=1);
        // Rebuilt hosts coexist in the DOM. Follow the strongest visible copy,
        // not the old hidden node or an id that only exists in the first shot.
        const current=pool.reduce((best,el)=>!best||el.opacity>best.opacity+.001||Math.abs(el.opacity-best.opacity)<=.001&&distance(initial,el)<distance(initial,best)?el:best,null);
        const currentOpacity=current?current.opacity/(dim&&current.caseFile===initial.caseFile&&current.caseOpacity>=.449&&current.caseOpacity<=1?current.caseOpacity:1):0;
        const faded=!current||currentOpacity<baseline-.04;
        const moved=current&&current.opacity>.01&&distance(initial,current)>1;
        if(faded||moved){
          findings.push({rule:12,time:frame.time,selector:initial.selector,message:`${boundary.shot}: Unchanged ${initial.kind.startsWith('text:')?'text':'shape'} ${JSON.stringify(initial.content)} ${faded?'dips in opacity':'moves'} across shot boundary at ${boundary.time}s.`});
          break;
        }
      }
    }
    return {samples:frames.length,findings};
  };
  window.__createVideoPopChanges = function(frames,shot) {
    const findings=[], seen=new Set();
    const distance=(a,b)=>Math.max(...a.map((v,i)=>Math.abs(v-b[i])));
    for(let i=1;i<frames.length;i++){
      const before=new Map(frames[i-1].elements.map(el=>[el.selector,el]));
      const earlier=new Map((frames[i-2]?.elements||[]).map(el=>[el.selector,el]));
      const later=new Map((frames[i+1]?.elements||[]).map(el=>[el.selector,el]));
      const current=new Map(frames[i].elements.map(el=>[el.selector,el]));
      for(const el of [...current.values(),...frames[i-1].elements.filter(el=>!current.has(el.selector)).map(el=>({...el,opacity:0,visibleOpacity:0}))]){
        const prev=before.get(el.selector)||{...el,opacity:0,visibleOpacity:0};
        if(!el.painted&&!prev.painted)continue;
        const add=message=>{const key=`${el.selector}:${message}`;if(!seen.has(key)){seen.add(key);findings.push({rule:11,time:frames[i].time,selector:el.selector,message:`${shot}: ${message}`});}};
        if(Math.abs(el.opacity-prev.opacity)>.5||Math.abs(el.visibleOpacity-prev.visibleOpacity)>.5)add('Opacity changes by more than 0.5 in one 30fps frame.');
        if(Math.max(el.visibleOpacity,prev.visibleOpacity)<=.01)continue;
        for(const prop of ['backgroundColor','borderTopColor','borderRightColor','borderBottomColor','borderLeftColor']){
          const a=prev[prop],b=el[prop],left=earlier.get(el.selector),right=later.get(el.selector);
          if(distance(a,b)>1&&(!left||distance(left[prop],a)<.01)&&right&&distance(right[prop],b)<.01)add(`${prop} fully changes in one 30fps frame.`);
        }
      }
    }
    return findings;
  };
  window.__createVideoPopProbe = function(cue) {
    const frames=[], colors=new Map(), total=window.videoTimeline.total_seconds;
    let canvas;
    const color=value=>{
      if(!colors.has(value)){
        let channels;
        if(/^rgba?\(/.test(value))channels=value.match(/[\d.]+/g).map(Number);
        else if(value==='transparent')channels=[0,0,0,0];
        else {
          canvas??=new OffscreenCanvas(1,1).getContext('2d',{willReadFrequently:true});
          if(!canvas)throw new Error('Cannot resolve computed motion colors.');
          canvas.clearRect(0,0,1,1);canvas.fillStyle=value;canvas.fillRect(0,0,1,1);
          const pixel=canvas.getImageData(0,0,1,1).data;channels=[pixel[0],pixel[1],pixel[2],pixel[3]/255];
        }
        // Premultiplied channels ignore invisible RGB changes.
        const alpha=channels[3]??1;colors.set(value,[...channels.slice(0,3).map(v=>v*alpha),alpha*255]);
      }
      return colors.get(value);
    };
    for(let frame=-1;frame<=18;frame++){
      const time=Number((cue.time+frame/30).toFixed(6));if(time<0||time>=total)continue;
      window.__player.renderSeek(time,{exact:true});
      const elements=[];
      for(const el of document.querySelectorAll('body *')){
        if(['script','style','link','template','meta','head','title'].includes(el.localName))continue;
        const s=getComputedStyle(el);
        const backgroundColor=color(s.backgroundColor), borders=['Top','Right','Bottom','Left'].map(side=>Number.parseFloat(s[`border${side}Width`])>0&&s[`border${side}Style`]!=='none'?color(s[`border${side}Color`]):[0,0,0,0]);
        const painted=!!backgroundColor[3]||borders.some(c=>c[3])||[...el.childNodes].some(n=>n.nodeType===3&&n.textContent.trim())||['path','line','rect','circle','polygon','polyline'].includes(el.localName);
        elements.push({selector:selector(el),painted,opacity:Number(s.opacity),visibleOpacity:opacity(el),backgroundColor,borderTopColor:borders[0],borderRightColor:borders[1],borderBottomColor:borders[2],borderLeftColor:borders[3]});
      }
      frames.push({time,elements});
    }
    return {samples:frames.length,findings:window.__createVideoPopChanges(frames,cue.shot)};
  };
})();
