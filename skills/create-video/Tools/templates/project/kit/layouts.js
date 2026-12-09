/* Narration-led deterministic layouts. Producer: compose's validated shots and measured VideoKit.cue. */
(function () {
  const K = window.VideoKit, M = window.VideoMotion;
  // Producer-owned identity: author-supplied data attributes cannot exempt an empty card.
  const screenDecorations=new WeakSet(), checklistMarks=new WeakSet(), titleOnlyBlocks=new WeakMap(), laneGroups=new WeakMap();
  function node(parent, tag, text, style = {}, className = '') {
    const el = document.createElement(tag); if (text !== undefined) el.textContent = text;
    el.className = className; Object.assign(el.style, style); parent.append(el); return el;
  }
  function renderChapter({chapterId, shots, cast = {}, subject, parent}) {
    const timeline = gsap.timeline({paused:true}), members = new Map(), cases = new Map(), actions=[], records=new WeakMap();
    let active=new Map(), boardStyles=new Map();
    // Plan motion before committing nodes: retained elements never get a second entrance.
    const tl=new Proxy(timeline,{get(target,key){
      if(['fromTo','to','from','set'].includes(key))return (el,...args)=>{actions.push({kind:key,el,args});return tl;};
      if(key==='add')return (child,at=0)=>{
        if(!child?.getChildren){timeline.add(child,at);return tl;}
        const walk=(piece,offset=at)=>{for(const tween of piece.getChildren(false,true,true)){
          const start=offset+tween.startTime();
          if(tween.getChildren)walk(tween,start);
          else {const {startAt,parent,...vars}=tween.vars;actions.push({kind:startAt?'fromTo':'to',el:tween.targets(),args:startAt?[startAt,vars,start]:[vars,start]});}
        }};
        child.pause();walk(child);return tl;
      };
      return typeof target[key]==='function'?target[key].bind(target):target[key];
    }});
    const directText=el=>el.childNodes?[...el.childNodes].filter(n=>n.nodeType===3).map(n=>n.textContent).join(''):el.textContent;
    const styleVars=el=>Object.fromEntries((typeof el.style[Symbol.iterator]==='function'?[...el.style]:Object.keys(el.style)).filter(key=>!['opacity','transform','translate','visibility'].includes(key)).map(key=>[key.replace(/-([a-z])/g,(_,c)=>c.toUpperCase()),el.style.getPropertyValue?el.style.getPropertyValue(key):el.style[key]]));
    const normalize=root=>{
      const boxes=[];
      const walk=el=>{
        if(el.namespaceURI==='http://www.w3.org/2000/svg')return;
        const r=el.getBoundingClientRect(),p=el.parentElement?.getBoundingClientRect(),border=el.parentElement&&typeof getComputedStyle==='function'?getComputedStyle(el.parentElement):{};
        boxes.push({el,left:p?r.left-p.left-(Number.parseFloat(border.borderLeftWidth)||0):el.offsetLeft,top:p?r.top-p.top-(Number.parseFloat(border.borderTopWidth)||0):el.offsetTop,width:el.offsetWidth,height:el.offsetHeight});
        [...el.children].forEach(walk);
      };
      walk(root);
      boxes.forEach(({el,left,top,width,height})=>Object.assign(el.style,{position:'absolute',left:`${left}px`,top:`${top}px`,right:'auto',bottom:'auto',width:`${width}px`,height:`${height}px`,margin:'0',boxSizing:'border-box',translate:'none'}));
    };
    const flush=map=>{
      for(const action of actions.splice(0)){
        const elements=typeof action.el==='string'?gsap.utils.toArray(action.el):action.el instanceof Element||!action.el?.[Symbol.iterator]?[action.el]:[...action.el];
        for(const original of elements){
          const el=map.get(original)||original, record=records.get(el), args=action.args.map(v=>v&&typeof v==='object'?{...v}:v);
          const from=action.kind==='fromTo'?args[0]:null,vars=args[action.kind==='fromTo'?1:0];
          const entrance=from?.opacity===0&&vars.opacity>0,growth=from?.scaleX===0&&vars.scaleX===1||from?.strokeDashoffset>0&&vars.strokeDashoffset===0;
          if(record?.retained&&(entrance&&record.shown||growth))continue;
          if(record&&action.kind==='fromTo'&&!entrance&&!growth){
            const keys=Object.keys(from);
            for(const key of keys)if(record.motion[key]!==undefined)from[key]=record.motion[key];
            if(keys.length&&keys.every(key=>vars[key]===from[key]))continue;
          }
          timeline[action.kind](el,...args);
          if(record){
            Object.assign(record.motion,Object.fromEntries(Object.entries(vars).filter(([key])=>!['duration','ease','immediateRender'].includes(key))));
            if(vars.opacity!==undefined)record.shown=vars.opacity>0;
          }
        }
      }
    };
    const reconcile=(host,shot,prefix,at)=>{
      const next=new Map(),map=new Map(), planned=actions.flatMap(a=>a.kind==='fromTo'&&a.args[0]?.opacity===0?[{el:a.el,at:a.args[2]}]:[]);
      const cue=el=>{for(let p=el;p&&p!==host;p=p.parentElement){const entry=planned.find(a=>a.el===p);if(entry)return entry.at;}return at;};
      const visit=(candidate,parent,key,parentRetained=false)=>{
        candidate.dataset.videoKey=key;
        const own=directText(candidate),styles=styleVars(candidate),old=active.get(key),children=[...candidate.children];
        const attributes=(candidate.getAttributeNames?.()||[]).filter(name=>name!=='id'&&name!=='style'&&!name.startsWith('data-')&&!name.startsWith('aria-')).sort().map(name=>`${name}=${candidate.getAttribute(name)}`).join('|');
        const same=old&&old.own===own&&old.attributes===attributes&&old.el.localName===candidate.localName&&(old.el.className?.baseVal??old.el.className)===(candidate.className?.baseVal??candidate.className);
        const opacity=candidate.style.opacity===''||candidate.style.opacity===undefined?1:Number(candidate.style.opacity);
        const record=same?old:{el:candidate,key,own,attributes,styles,motion:{...styles,opacity},shown:opacity>0};
        record.retained=!!same;record.parentKey=parent?.dataset.videoKey;
        if(same){
          map.set(candidate,old.el);
          const changed=Object.fromEntries(Object.entries(styles).filter(([name,value])=>old.styles[name]!==value));
          if(Object.keys(changed).length)M.emphasize(tl,old.el,changed,at,Object.fromEntries(Object.keys(changed).map(name=>[name,old.styles[name]])));
          if(candidate.dataset.videoRow){
            const aliases=new Set(JSON.parse(old.el.dataset.videoRows||JSON.stringify([old.el.dataset.videoRow])));aliases.add(candidate.dataset.videoRow);
            old.el.dataset.videoRows=JSON.stringify([...aliases]);
            old.el.dataset.videoReusedRows=JSON.stringify([...new Set([...JSON.parse(old.el.dataset.videoReusedRows||'[]'),candidate.dataset.videoRow])]);
          }
        }else{
          if(old&&key==='screen:media')M.swap(tl,old.el,candidate,at);
          else {
            if(old)M.exit(tl,old.el,at);
            if((old||parentRetained)&&!planned.some(a=>a.el===candidate))M.enter(tl,candidate,cue(candidate)+(old?M.duration.exit*.5:0));
          }
          if(parent&&candidate.parentElement!==parent)parent.append(candidate);
        }
        record.styles=styles;next.set(key,record);records.set(record.el,record);
        children.forEach((child,i)=>visit(child,record.el,child.dataset.videoKey||`${key}/${child.localName||'node'}:${i}`,!!same));
        if(same)candidate.remove();
        return record.el;
      };
      [...host.children].forEach((el,i)=>{
        normalize(el);
        const key=el.dataset.videoKey|| (el.dataset.videoTitle!==undefined?'title':el.dataset.videoHypothetical!==undefined?'banner':el.id?.startsWith(`${prefix}-`)?`${shot.layout}:${el.id.slice(prefix.length+1)}`:`${shot.layout}:part:${i}`);
        visit(el,el.parentElement,key);
      });
      if(shot.title===undefined)for(const [key,record] of active)if(key==='title'||key.startsWith('title/'))next.set(key,record);
      for(const [key,record] of active)if(record.shown&&!next.has(key)&&(!record.parentKey||next.has(record.parentKey)))M.exit(tl,record.el,at);
      active=next;flush(map);
    };
    const chapter=window.videoTimeline.chapters.find(c=>c.id===chapterId), scene=parent.parentElement||parent;
    // Animate the chapter surface before HyperFrames cuts its static host.
    M.enter(tl,scene,0);
    M.exit(tl,scene,Math.max(0,chapter.end-chapter.start-M.duration.exit));
    const time = (shot, cue) => cue === undefined ? K.cue(chapterId, shot.beatId, shot.at) : K.cue(chapterId, shot.beatId, cue);
    const show = (el, at) => M.enter(tl,el,at);
    const hide = (el, at) => M.exit(tl,el,at);
    const card = (host, id, name, label, detail, x, y, width, at, height) => {
      if(width<340)throw new Error(`${id}: cards need at least 340px; split into two shots.`);
      const el = K.entityCard({parent:host,id,name,label:label || 'Object',detail,x,y,width,animate:false}).el;
      if (!label) el.querySelector('.vk-source').remove();
      el.dataset.videoCard = ''; el.style.height = height ? `${height}px` : 'auto';
      show(el, at); return el;
    };
    const caseView = (id, state, at, added = []) => {
      const file=members.get(id),old=cases.get(id),statusKey=JSON.stringify(state.status),evidenceKey=JSON.stringify(state.evidence||[]);
      const statusView=old?.statusView||node(file,'div',undefined,{position:'absolute',left:'24px',top:'144px',width:'428px',height:'128px'});
      const evidenceView=old?.evidenceView||node(file,'div',undefined,{position:'absolute',left:'24px',top:'280px',width:'428px',height:'392px'});
      statusView.dataset.videoCard='';statusView.dataset.caseStatus='';statusView.dataset.videoKey=`case:${id}:status`;evidenceView.dataset.videoKey=`case:${id}:evidence`;
      let statusNodes=old?.statusNodes||{},evidenceNodes=old?.evidenceNodes||new Map();
      if(!old||old.statusKey!==statusKey){
        const leaf=(kind,text,top,style)=>{
          const previous=statusNodes[kind];
          if(text===undefined){if(previous)hide(previous.el,at);return;}
          if(previous?.text===text){
            if(previous.top!==top)M.emphasize(tl,previous.el,{top},at,{top:previous.top});
            return {...previous,top};
          }
          const el=node(statusView,'div',text,{position:'absolute',left:'0',top:`${top}px`,width:'428px',...style});
          el.dataset[kind==='label'?'caseLabel':'caseCode']='';el.dataset.videoKey=`case:${id}:status:${kind}`;
          M.swap(tl,previous?.el,el,at);return {el,text,top,height:el.offsetHeight};
        };
        const label=leaf('label',state.status?.label||'Status not set',0,{fontSize:'32px',lineHeight:'1.2',fontWeight:'500'});
        const statusWord=text=>text?.toLowerCase().replace(/[_\s-]/g,'');
        const code=leaf('code',statusWord(state.status?.code)===statusWord(state.status?.label)?undefined:state.status?.code,label.height+6,{fontSize:'28px',lineHeight:'1.2',fontFamily:'Geist Mono',color:'var(--muted)'});
        if(label.height+(code?6+code.height:0)>128)throw new Error(`${id}: shorten the case-file status label.`);
        statusNodes={label,code};
      }
      if(!old||old.evidenceKey!==evidenceKey){
        const next=new Map(),items=state.evidence||[];let top=0;
        for(const item of items){
          const kind=item.kind||'support',key=JSON.stringify([kind,item.text]),previous=evidenceNodes.get(key);
          if(previous){
            if(previous.top!==top)M.emphasize(tl,previous.el,{top},at,{top:previous.top});
            next.set(key,{...previous,top});top+=previous.height+8;continue;
          }
          const fresh=added.includes(item.text),prefix=kind==='against'?'Against: ':kind==='missing'?'Missing: ':'';
          const el=node(evidenceView,'div',`${prefix}${item.text}`,{position:'absolute',left:'0',top:`${top}px`,width:'428px',fontSize:'28px',lineHeight:'1.3',padding:'8px 10px',border:'2px solid var(--line)',borderRadius:'12px',background:fresh?'#EAF3FD':'var(--canvas)'});
          if(kind==='against')el.style.borderLeft='6px solid var(--warning)';if(kind==='missing')el.style.borderStyle='dashed';
          el.dataset.caseEvidence=item.text;el.dataset.evidenceKind=kind;el.dataset.videoKey=`case:${id}:evidence:${key}`;
          show(el,at);if(fresh)M.emphasize(tl,el,{backgroundColor:'#F5F5F7'},at+M.duration.enter,{backgroundColor:'#EAF3FD'});
          next.set(key,{el,top,height:el.offsetHeight});top+=el.offsetHeight+8;
        }
        if(top-8>392)throw new Error(`${id}: case-file evidence exceeds y=876; remove or consolidate evidence.`);
        for(const [key,previous] of evidenceNodes)if(!next.has(key))hide(previous.el,at);
        evidenceNodes=next;
      }
      cases.set(id,{state,statusKey,evidenceKey,statusView,evidenceView,statusNodes,evidenceNodes});
    };
    const makeCase = (id, left) => {
      const c=cast[id],el=node(parent,'div',undefined,{position:'absolute',left:`${left}px`,top:'180px',width:'480px',height:'696px',padding:'24px',border:'2px solid var(--line)',borderRadius:'16px',background:'var(--surface)'});
      el.id=`${chapterId}-cast-${id}`;el.dataset.videoCast=id;el.dataset.videoCard='';el.dataset.videoCaseFile='';el.dataset.videoKey=`case:${id}`;
      node(el,'div',c.name,{fontSize:'40px',lineHeight:'1.25',fontWeight:'500'}).dataset.videoKey=`case:${id}:name`;
      node(el,'div',c.label||'Home',{fontSize:'28px',lineHeight:'1.3',marginTop:'8px',color:'var(--muted)'}).dataset.videoKey=`case:${id}:label`;
      if([...el.children].reduce((h,child)=>h+child.offsetHeight+(Number.parseFloat(child.style.marginTop)||0),0)>120)throw new Error(`${id}: shorten the case-file name or label to one line each.`);
      members.set(id,el);caseView(id,{status:c.status,evidence:c.evidence||[]},0);return el;
    };
    // A case file stays fixed. Its edge anchor follows the connected row, while routing clears the whole file.
    const settled = (el, y) => ({el:{id:el.id,getBoundingClientRect:()=>{const r=el.getBoundingClientRect();return {left:r.left,top:y??r.top,width:r.width,height:y===undefined?r.height:0};}}});
    const connect = (host, id, a, b, at, vertical = false, obstacles = []) => {
      const forward=vertical?a.offsetTop<b.offsetTop:a.offsetLeft<b.offsetLeft;
      const fromSide=vertical?(forward?'bottom':'top'):(forward?'right':'left'), toSide=vertical?(forward?'top':'bottom'):(forward?'left':'right');
      const caseA=a.dataset.videoCaseFile!==undefined,caseB=b.dataset.videoCaseFile!==undefined;
      // Same rect the router measures for the row card's edge, so the case-file anchor lines up exactly (offsetHeight rounds fractional heights).
      const mid=el=>{const r=el.getBoundingClientRect();return r.top+r.height/2;},center=caseA&&!caseB?mid(b):caseB&&!caseA?mid(a):282;
      const line = K.connector({parent:host,id,from:settled(a,caseA&&!vertical?center:undefined),to:settled(b,caseB&&!vertical?center:undefined),at,animate:false,obstacles:[...obstacles,...(caseA?[a]:[]),...(caseB?[b]:[])].map(el=>settled(el)),fromSide,toSide});
      show(line.el,at);const path=line.el.firstElementChild,length=path.getTotalLength();
      tl.fromTo(path,{strokeDasharray:length,strokeDashoffset:length},{strokeDashoffset:0,duration:M.move,ease:M.ease,immediateRender:false},at);return line;
    };
    let title, activeCast = new Set(), subjectDimmed=!!shots[0]?.hypothetical;
    if(subject){M.enter(tl,makeCase(subject,108),0,{to:{opacity:subjectDimmed?.45:1}});activeCast.add(subject);}
    shots.forEach((shot, index) => {
      const visible=[...new Set([...(subject?[subject]:[]),...(shot.cast||[])])],secondary=visible.filter(id=>id!==subject);
      const at = time(shot), prefix = `${chapterId}-shot-${index}`, x = subject?(secondary.length?1196:652):visible.length?652:108, width = 1812 - x;
      const host = node(parent,'div',undefined,{position:'absolute',inset:'0'}); host.id = prefix; host.dataset.videoLayout = shot.layout; host.dataset.videoShot=shot.shotPath||prefix; host.dataset.videoCue=String(at);host.dataset.videoHypotheticalShot=String(!!shot.hypothetical);
      if(subject && !!shot.hypothetical!==subjectDimmed){
        M.emphasize(tl,members.get(subject),{opacity:shot.hypothetical ? .45 : 1},at,{opacity:subjectDimmed ? .45 : 1});
        subjectDimmed=!!shot.hypothetical;
      }
      // The group has no independent reveal: each complete child arrives at its own narration cue.
      if (shot.title !== undefined) {
        title = K.titleCard({parent:host,id:`${prefix}-title`,title:shot.title,chapter:!shot.hero,x:108,y:60,width:1704,animate:false}).el;
        title.dataset.videoTitle = '';show(title,at);
      }
      if(shot.hypothetical){
        const banner=node(host,'div',shot.hypothetical,{position:'absolute',left:`${subject?652:108}px`,top:'140px',width:`${subject?1160:1704}px`,fontSize:'28px',lineHeight:'1.3',color:'var(--muted)'});
        banner.dataset.videoHypothetical='';if(banner.offsetHeight>37)throw new Error(`${prefix}: shorten the hypothetical banner to one line.`);show(banner,at);
      }
      const current = new Set(visible);
      for (const id of activeCast) if (!current.has(id)) hide(members.get(id),at);
      visible.forEach(id=>{
        let el=members.get(id);if(!el)el=makeCase(id,id===subject||!subject?108:652);
        if(!activeCast.has(id))show(el,at);
      });
      activeCast = current;
      const itemTime = item => time(shot,item.at);
      const calloutMotion = (box, callout, next) => {
        const start=itemTime(callout);
        if(callout.until===undefined){M.enter(tl,box,start,{from:{y:0}});if(next)hide(box,itemTime(next));return;}
        const end=Math.min(time(shot,callout.until),next?itemTime(next):Infinity),fade=Math.min(M.duration.exit,(end-start)/2);
        M.enter(tl,box,start,{from:{y:0},to:{duration:Math.min(M.duration.enter,end-start-fade)}});
        M.exit({fromTo:(el,from,vars,at)=>tl.fromTo(el,from,{...vars,duration:fade},at)},box,end-fade);
      };
      const rowTime = (item,name) => shot.reusedLists?.includes(name)?at:itemTime(item);
      const row = (el,name,i) => {const item=shot[name][i];el.dataset.videoRow=`${shot.shotPath}.${name}[${i}]`;el.dataset.videoKey=`${shot.layout}:${name}:${item.id??item.label??item.text??item.name??JSON.stringify([item.mistake,item.fix])}`;return el;};
      switch (shot.layout) {
        case 'screen': {
          if(!shot.screen)throw new Error(`${prefix}: missing compiled screen; run create-video compose.`);
          const screen=shot.screen, aspect=screen.size[0]/screen.size[1], besideAspect=shot.besideSize?.[0]/shot.besideSize?.[1], documentWidth=shot.beside?(width-40)*Math.max(.35,Math.min(.4,besideAspect*.4)):0, lane=shot.beside?width-40-documentWidth:width, available=shot.beside?640:680, w=shot.beside?lane:Math.min(lane,available*aspect), h=shot.beside?available:w/aspect, top=180+(696-h)/2, clipX=shot.beside?x+documentWidth+40:x;
          if(shot.tone){
            const badge=node(host,'div',undefined,{position:'absolute',left:`${x}px`,top:'148px',width:'360px',height:'40px',fontSize:'28px',lineHeight:'1.3',fontWeight:'500',whiteSpace:'nowrap',color:shot.tone==='mistake'?'var(--warning)':'var(--success)'});
            badge.dataset.videoKey='screen:tone';badge.dataset.screenTone='';
            node(badge,'span',shot.tone==='mistake'?'Common mistake':'Do this instead');show(badge,at);
          }
          if(shot.beside){
            if(!shot.besideSize)throw new Error(`${prefix}: missing source PNG dimensions; run create-video compose.`);
            const beside=shot.beside,[iw,ih]=shot.besideSize,key=`screen:document:${beside.image}`;
            const document=node(host,'div',undefined,{position:'absolute',left:`${x}px`,top:`${top}px`,width:`${documentWidth}px`,height:`${available}px`,background:'var(--surface)',border:'1px solid var(--line)',borderRadius:'16px',overflow:'hidden'});
            document.dataset.videoKey=key;document.dataset.screenDocument=beside.image;screenDecorations.add(document);show(document,at);
            const heading=beside.title?64:0;
            if(beside.title){
              const label=node(document,'div',beside.title,{position:'absolute',left:'24px',top:'16px',width:`${documentWidth-48}px`,fontSize:'28px',lineHeight:'1.3'});
              label.dataset.videoKey=`${key}:title`;show(label,at);
              if(label.offsetHeight>40)throw new Error(`${prefix}: shorten the source title to one line.`);
            }
            const fit=Math.min((documentWidth-2)/iw,(available-heading-2)/ih),ox=(documentWidth-2-iw*fit)/2,oy=heading+(available-heading-2-ih*fit)/2;
            const image=node(document,'img',undefined,{position:'absolute',left:`${ox}px`,top:`${oy}px`,width:`${iw*fit}px`,height:`${ih*fit}px`});
            image.setAttribute('src',beside.image);image.setAttribute('alt',beside.title||'Source document');
            const callouts=[...(beside.callouts||[])].sort((a,b)=>itemTime(a)-itemTime(b));
            callouts.forEach((callout,i)=>{
              const [rx,ry,rw,rh]=callout.rect,box=node(document,'div',undefined,{position:'absolute',left:`${ox+rx*fit}px`,top:`${oy+ry*fit}px`,width:`${rw*fit}px`,height:`${rh*fit}px`,boxSizing:'border-box',outline:'4px solid var(--accent)',outlineOffset:'4px',borderRadius:'8px',pointerEvents:'none'});
              box.dataset.videoKey=`${key}:callout:${index}:${i}`;box.dataset.documentCallout='';screenDecorations.add(box);calloutMotion(box,callout,callouts[i+1]);
            });
          }
          const frame=node(host,'div',undefined,{position:'absolute',left:`${clipX+(lane-w)/2}px`,top:`${top}px`,width:`${w}px`,height:`${h}px`,overflow:'hidden',border:'1px solid var(--line)',borderRadius:'16px',background:'var(--surface)',boxSizing:'border-box'});
          frame.dataset.videoKey='screen:frame';frame.dataset.screenFrame='';screenDecorations.add(frame);show(frame,at);
          const media=node(frame,'div',undefined,{position:'absolute',left:'0px',top:'0px',width:`${w-2}px`,height:`${h-2}px`,transformOrigin:'0 0'},`screen-media-${index}`);
          media.dataset.videoKey='screen:media';
          media.setAttribute('data-layout-allow-overflow','');
          if(shots[index-1]?.layout!=='screen')M.swap(tl,null,media,at);
          // Reparent compose's static node; replacing it would lose the renderer's media identity.
          const video=parent.querySelector('#'+prefix+'-screen-video');
          if(!video)throw new Error(`${prefix}: missing static screen video; run create-video compose.`);
          Object.assign(video.style,{position:'absolute',left:'0px',top:'0px',width:`${w-2}px`,height:`${h-2}px`,objectFit:'contain'});
          media.append(video);video.dataset.videoKey=`screen:video:${index}`;
          const fit=Math.min((w-2)/screen.size[0],(h-2)/screen.size[1]), ox=((w-2)-screen.size[0]*fit)/2, oy=((h-2)-screen.size[1]*fit)/2;
          const callouts=[...(shot.callouts||[])].sort((a,b)=>itemTime(a)-itemTime(b));
          callouts.forEach((callout,i)=>{
            const mark=screen.marks.find(m=>m.name===callout.mark),[rx,ry,rw,rh]=mark.target.rect;
            const box=node(media,'div',undefined,{position:'absolute',left:`${ox+rx*fit}px`,top:`${oy+ry*fit}px`,width:`${rw*fit}px`,height:`${rh*fit}px`,boxSizing:'border-box',border:'3px solid transparent',outline:'4px solid var(--accent)',outlineOffset:'8px',borderRadius:'12px',pointerEvents:'none',zIndex:'2'});
            box.dataset.videoKey=`screen:callout:${index}:${i}`;
            box.dataset.screenCallout=callout.mark;screenDecorations.add(box);calloutMotion(box,callout,callouts[i+1]);
          });
          let transform={scale:1,x:0,y:0};
          [...(shot.zoom||[])].sort((a,b)=>itemTime(a)-itemTime(b)).forEach(zoom=>{
            const scale=zoom.scale,mark=screen.marks.find(m=>m.name===zoom.mark),rect=mark?.target.rect;
            const cx=rect?ox+(rect[0]+rect[2]/2)*fit:(w-2)/2,cy=rect?oy+(rect[1]+rect[3]/2)*fit:(h-2)/2;
            const pan=(frame,start,length,center)=>length*scale<=frame?(frame-length*scale)/2-start*scale:Math.max(frame-(start+length)*scale,Math.min(-start*scale,frame/2-center*scale));
            const next={scale,x:pan(w-2,ox,screen.size[0]*fit,cx),y:pan(h-2,oy,screen.size[1]*fit,cy)};
            M.emphasize({fromTo:(el,from,vars,t)=>tl.fromTo(el,from,{...vars,duration:M.move,ease:M.ease},t)},media,next,itemTime(zoom),transform);transform=next;
          });
          if(shot.step){
            const step=node(host,'div',undefined,{position:'absolute',left:`${1812-280}px`,top:'148px',width:'280px',height:'40px',display:'flex',justifyContent:'flex-end',gap:'8px',whiteSpace:'nowrap',fontSize:'28px',lineHeight:'1.3',color:'var(--muted)'});
            step.dataset.videoKey='screen:step';step.dataset.screenStep='';
            node(step,'span','Step');
            node(step,'span',String(shot.step.n));
            node(step,'span',`of ${shot.step.of}`);show(step,at);
          }
          break;
        }
        case 'mistakes': {
          const gap=48,w=(width-gap)/2,items=[];
          shot.items.forEach((item,i)=>{
            const el=row(node(host,'div',undefined,{position:'absolute',left:`${x}px`,top:'0px',width:`${width}px`}), 'items',i),columns=[];
            [['Mistake',item.mistake,'var(--warning)'],['Instead',item.fix,'var(--success)']].forEach(([badge,text,color],column)=>{
              const cell=node(el,'div',undefined,{position:'absolute',left:`${column*(w+gap)}px`,top:'0px',width:`${w}px`});
              node(cell,'div',badge,{fontSize:'28px',lineHeight:'1.3',fontWeight:'500',color});
              node(cell,'div',text,{fontSize:'40px',lineHeight:'1.25',marginTop:'12px'});
              columns.push(cell);
            });
            const height=Math.max(...columns.map(cell=>cell.offsetHeight));el.style.height=`${height}px`;
            items.push({el,height});show(el,rowTime(item,'items'));
          });
          {
            const cells=items.flatMap(({el})=>[...el.children]);
            cells.forEach(cell=>{cell.lastElementChild.style.width='max-content';});
            const cellWidth=Math.min(w,Math.max(160,Math.ceil(Math.max(...cells.map(cell=>cell.lastElementChild.getBoundingClientRect().width)))));
            items.forEach(item=>{
              item.el.style.width=`${cellWidth*2+gap}px`;
              [...item.el.children].forEach((cell,i)=>{cell.style.width=`${cellWidth}px`;cell.style.left=`${i*(cellWidth+gap)}px`;cell.lastElementChild.style.width=`${cellWidth}px`;});
              item.height=Math.max(...[...item.el.children].map(cell=>cell.offsetHeight));item.el.style.height=`${item.height}px`;
            });
          }
          const total=items.reduce((sum,item)=>sum+item.height,0)+64*(items.length-1);
          if(total>696)throw new Error(`${prefix}: mistakes exceed the safe area; shorten rows or split into two shots.`);
          let y=180+(696-total)/2;
          items.forEach(({el,height})=>{el.style.top=`${y}px`;y+=height+64;});break;
        }
        case 'checklist': {
          const items=[];
          shot.items.forEach((item,i)=>{
            const el=row(node(host,'div',undefined,{position:'absolute',left:`${x}px`,top:'0px',width:`${width}px`}), 'items',i);
            const text=node(el,'div',item.text,{marginLeft:'72px',width:`${width-72}px`,fontSize:'40px',lineHeight:'1.3'});
            const height=Math.max(52,text.offsetHeight);el.style.height=`${height}px`;items.push({el,height});
            const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox','0 0 32 32');svg.setAttribute('aria-hidden','true');Object.assign(svg.style,{position:'absolute',left:'0px',top:'4px',width:'44px',height:'44px'});el.append(svg);
            const check=document.createElementNS('http://www.w3.org/2000/svg','path');check.setAttribute('d','M 5 16 L 12 23 L 27 7');check.setAttribute('fill','none');check.setAttribute('stroke','var(--success)');check.setAttribute('stroke-width','3');check.setAttribute('stroke-linecap','round');check.setAttribute('stroke-linejoin','round');check.setAttribute('pathLength','1');check.style.strokeDasharray='1';check.style.strokeDashoffset='1';svg.append(check);
            checklistMarks.add(check);
            const cue=rowTime(item,'items');show(el,cue);
            M.emphasize(tl,check,{strokeDashoffset:0},cue+M.duration.enter,{strokeDashoffset:1});
          });
          {
            const texts=items.map(({el})=>el.firstElementChild);
            texts.forEach(text=>{text.style.width='max-content';});
            const textWidth=Math.min(width-72,Math.ceil(Math.max(...texts.map(text=>text.getBoundingClientRect().width))));
            texts.forEach(text=>{text.style.width=`${textWidth}px`;});
            items.forEach(item=>{item.el.style.width=`${textWidth+72}px`;item.height=Math.max(52,item.el.firstElementChild.offsetHeight);item.el.style.height=`${item.height}px`;});
          }
          const total=items.reduce((sum,item)=>sum+item.height,0)+48*(items.length-1);
          if(total>696)throw new Error(`${prefix}: checklist exceeds the safe area; shorten rows.`);
          let y=180+(696-total)/2;
          items.forEach(({el,height})=>{el.style.top=`${y}px`;y+=height+48;});break;
        }
        case 'title': if (shot.subtitle) { const p = node(host,'div',shot.subtitle,{position:'absolute',left:`${visible.length?x:108}px`,top:shot.hero?'340px':'220px',width:`${visible.length?width:1500}px`},'vk-body vk-muted'); show(p,at); } break;
        case 'entities': {
          // Keep every entity at least 340px wide; wrap rather than shrink narrow lanes.
          const n = shot.items.length, column = shot.arrange === 'column', gap = 64, capacity=Math.max(1,Math.floor((width+gap)/(340+gap))), cols=Math.min(capacity,column?1:shot.arrange==='grid'?Math.min(2,n):n===4?4:Math.min(3,n)), w=Math.min(480,(width-gap*(cols-1))/cols), rows=Math.ceil(n/cols);
          const objects = new Map(visible.map(id=>[id,members.get(id)]));
          shot.items.forEach((item,i) => {
            const el = row(card(host,`${prefix}-${item.id}`,item.name,item.label,item.detail,x+(i%cols)*(w+gap),180,w,rowTime(item,'items')),'items',i);
            if (item.status) node(el,'div',item.status,{marginTop:'16px',fontSize:'40px',lineHeight:'1.25'});
            if (item.struck) el.style.textDecoration = 'line-through'; objects.set(item.id,el);
          });
          const heights=Array.from({length:rows},(_,row)=>{
            const items=shot.items.slice(row*cols,(row+1)*cols), ids=new Set(items.map(item=>item.id));
            const linkedCast=visible.filter(id=>(shot.links||[]).some(link=>(link.from===id&&ids.has(link.to))||(link.to===id&&ids.has(link.from))));
            return Math.max(...items.map(item=>objects.get(item.id).offsetHeight),...(linkedCast.length?[204]:[]));
          });
          const total=heights.reduce((sum,h)=>sum+h,0), rowGap=rows>1?gap:0, groupHeight=total+rowGap*(rows-1);
          if(total+rowGap*(rows-1)>696)throw new Error(`${prefix}: entity content exceeds the safe area; split into two shots.`);
          let rowY=180+(696-groupHeight)/2;
          heights.forEach((height,row)=>{const items=shot.items.slice(row*cols,(row+1)*cols),rowX=x+(width-(items.length*w+(items.length-1)*gap))/2;items.forEach((item,i)=>{const el=objects.get(item.id);el.style.left=`${rowX+i*(w+gap)}px`;el.style.top=`${rowY}px`;el.style.height=`${height}px`;});rowY+=height+rowGap;});
          (shot.links || []).forEach((link,i) => {
            const a = objects.get(link.from), b = objects.get(link.to), vertical = a.offsetLeft === b.offsetLeft;
            const line = connect(host,`${prefix}-link-${i}`,a,b,itemTime(link),vertical,[...objects.values()].filter(v=>v!==a&&v!==b));
            if (link.label) { const first = line.points[0], last = line.points.at(-1), long=Math.abs(last[0]-first[0])>=352;const label=node(host,'div',link.label,{position:'absolute',left:`${(first[0]+last[0])/2-160}px`,top:`${long?(first[1]+last[1])/2-52:Math.max(a.offsetTop+a.offsetHeight,b.offsetTop+b.offsetHeight)+20}px`,width:'320px',textAlign:'center',background:'var(--canvas)'},'vk-source'); show(label,itemTime(link)); }
          }); break;
        }
        case 'pipeline': {
          const cols = shot.steps.length, gap = 64, w = Math.min(480,(width-gap*(cols-1))/cols), left=x+(width-(cols*w+gap*(cols-1)))/2, objects = [];
          shot.steps.forEach((step,i) => {
            const el = row(card(host,`${prefix}-${step.id}`,step.name,null,step.detail,left+i*(w+gap),180,w,rowTime(step,'steps'),204),'steps',i);
            el.style.padding='24px'; el.style.height='auto'; el.querySelector('.vk-label').style.fontSize='36px'; objects.push(el);
          });
          const height=Math.max(...objects.map(el=>el.offsetHeight),...(shot.from?[204]:[]));
          if(height>696)throw new Error(`${prefix}: pipeline content exceeds the safe area; shorten it or split into two shots.`);
          objects.forEach(el=>{el.style.height=`${height}px`;el.style.top=`${180+(696-height)/2}px`;});
          shot.steps.forEach((step,i) => {
            const prev = i ? objects[i-1] : shot.from ? members.get(shot.from) : null;
            if (prev) connect(host,`${prefix}-route-${i}`,prev,objects[i],rowTime(step,'steps'),false,[...objects,...visible.map(id=>members.get(id))].filter(e=>e!==prev&&e!==objects[i]));
          }); break;
        }
        case 'board': {
          // Cast remains in the fixed left column; equal option slots stay stationary.
          // Inactive text stays full-contrast. Only the accent fill and outline change.
          const options = new Map();
          shot.options.forEach((option,i) => {
            const el = node(host,'div',undefined,{position:'absolute',left:`${x}px`,top:`${180+i*138}px`,width:`${width}px`,height:'126px',padding:'12px 24px',border:'2px solid var(--line)',borderRadius:'16px',background:'var(--surface)',display:'grid',gridTemplateColumns:'440px minmax(0,1fr)',columnGap:'24px',alignItems:'center'});
            el.id=`${prefix}-option-${option.id}`; el.dataset.videoCard='';
            const names=node(el,'div'); node(names,'div',option.label,{fontSize:'40px',lineHeight:'1.15',fontWeight:'500'});
            if(option.code)node(names,'div',option.code,{fontSize:'28px',fontFamily:'Geist Mono',lineHeight:'1.25',marginTop:'6px',color:'var(--muted)'});
            if(option.rule){
              // A rule appears when spoken: at its highlight, or from the start once an earlier shot explained it.
              const rule=node(el,'div',option.rule,{fontSize:'32px',lineHeight:'1.2'}),highlight=shot.highlights.find(h=>h.option===option.id),reused=shot.reusedLists?.includes('options');
              if(shot.explainedRules?.includes(option.id))show(rule,at);
              else if(highlight)show(rule,itemTime(highlight));
              else if(!reused&&!option.at)show(rule,rowTime(option,'options'));
              else gsap.set(rule,{opacity:0});
            }
            options.set(option.id,el); row(el,'options',i); show(el,rowTime(option,'options'));
          });
          const neutral={backgroundColor:'#FFFFFF',borderColor:'#D2D2D7',borderStyle:'solid'}, states=new Map([...options.keys()].map(id=>[id,boardStyles.get(id)||neutral]));
          const focus=(option,t,hypothetical=!!shot.hypothetical)=>{
            for(const [id,el] of options){
              const from=states.get(id),to={backgroundColor:option?.id===id&&!hypothetical?'#EAF3FD':'#FFFFFF',borderColor:option?.id===id?'#0071E3':'#D2D2D7',borderStyle:option?.id===id&&hypothetical?'dashed':'solid'};
              if(Object.keys(to).some(key=>to[key]!==from[key]))M.emphasize(tl,el,to,t,from);
              states.set(id,to);boardStyles.set(id,to);
            }
          };
          const find=code=>shot.options.find(option=>(option.code||option.id)===code), events=[];
          const initial=subject&&cases.get(subject)?.state.status;events.push({at,option:initial&&!shot.hypothetical?find(initial.code):null});
          shot.highlights.forEach(h=>events.push({at:itemTime(h),option:shot.options.find(option=>option.id===h.option)}));
          (shot.castEvents||[]).filter(e=>e.cast===subject&&e.statusChanged).forEach(e=>events.push({at:time(shot,e.at),option:find(e.state.status?.code)}));
          if(shot.recap)events.push({at:time(shot,shot.recap),option:null});
          const next=shots[index+1];
          if(shot.hypothetical&&next&&!next.hypothetical)events.push({at:time(next),option:find(subject&&cases.get(subject)?.state.status?.code),hypothetical:false});
          // The final authoritative event wins a shared cue; never run competing tweens.
          [...new Map(events.map(e=>[e.at,e])).values()].sort((a,b)=>a.at-b.at).forEach(e=>focus(e.option,e.at,e.hypothetical));
          break;
        }
        case 'stat': { const el=K.evidenceCard({parent:host,id:`${prefix}-stat`,value:shot.value,label:shot.label,source:shot.qualifier,x,y:220,width,animate:false}).el;show(el,at);break; }
        case 'bars': {
          const y=shot.subtitle?252:220;
          if(shot.subtitle){const sub=node(host,'div',shot.subtitle,{position:'absolute',left:`${x}px`,top:'180px',width:`${shot.target?width-400:width}px`},'vk-source');show(sub,at);}
          const bars=K.comparisonBars({parent:host,id:`${prefix}-bars`,rows:shot.rows,max:shot.max,unit:shot.unit,x,y,width,animate:false});
          // The static baseline/axis is context; each complete labeled row reveals at its own cue.
          show(bars.el,at); const rowNodes=[...bars.el.children].slice(1);
          const labels=rowNodes.map(el=>el.firstElementChild);
          labels.forEach(label=>{label.style.width='max-content';});
          const labelWidth=Math.min(Math.ceil(Math.max(...labels.map(label=>label.offsetWidth)))+32,Math.min(width*.45,width-510)), plotWidth=width-labelWidth-210;
          labels.forEach(label=>{label.style.width=`${labelWidth-32}px`;if(label.offsetHeight>106)throw new Error(`${prefix}: bar label exceeds two lines; shorten it or split the shot.`);});
          const scale={...bars.scale,x:x+labelWidth,width:plotWidth};bars.el.firstElementChild.style.left=`${labelWidth}px`;
          rowNodes.forEach((el,i)=>{const bar=el.querySelector('.vk-bar');bar.style.left=`${labelWidth}px`;bar.style.width=`${plotWidth*shot.rows[i].value/shot.max}px`;el.lastElementChild.style.left=`${labelWidth+plotWidth+32}px`;el.lastElementChild.style.width='178px';});
          rowNodes.forEach((el,i)=>{ if(shot.rows[i].display)el.lastElementChild.textContent=shot.rows[i].display;row(el,'rows',i);show(el,rowTime(shot.rows[i],'rows'));const bar=el.querySelector('.vk-bar');tl.fromTo(bar,{scaleX:0},{scaleX:1,duration:M.move,ease:M.spring,immediateRender:false},rowTime(shot.rows[i],'rows')); });
          const axis=K.timeAxis({parent:host,id:`${prefix}-axis`,scale,y:y+shot.rows.length*122+24,ticks:shot.ticks,animate:false}).el;show(axis,at);
          const ends=[-16,-16],axisY=y+shot.rows.length*122+24;
          [...axis.children].slice(1).forEach((label,i)=>{
            const left=Math.max(0,Math.min(scale.width-label.offsetWidth,scale.width*shot.ticks[i].value/shot.max-label.offsetWidth/2)), row=left>=ends[0]+16?0:1;
            if(left<ends[row]+16 || axisY+34+row*48+label.offsetHeight>876)throw new Error(`${prefix}: axis labels do not fit; use fewer ticks or split the shot.`);
            label.style.left=`${left}px`;label.style.translate='none';label.style.top=`${34+row*48}px`;ends[row]=left+label.offsetWidth;
          });
          axis.style.height=`${Math.max(110,...[...axis.children].slice(1).map(label=>label.offsetTop+label.offsetHeight))}px`;
          if(shot.target){const tx=scale.x+scale.width*shot.target.value/shot.max;const line=node(host,'div',undefined,{position:'absolute',left:`${tx}px`,top:`${y-12}px`,height:`${shot.rows.length*122}px`,borderLeft:'3px dashed var(--warning)'});const label=node(host,'div',shot.target.label,{position:'absolute',left:`${1812-360}px`,top:`${y-52}px`,width:'360px',textAlign:'right',color:'var(--warning)'},'vk-source');show(line,at);show(label,at);}break;
        }
        case 'code': {
          const firstAt=Math.min(...shot.lines.map(line=>rowTime(line,'lines')));
          const el=K.codeCard({parent:host,id:`${prefix}-code`,title:shot.caption,lines:shot.lines.map(l=>l.text),highlight:shot.highlight?.line??0,highlightAt:0,x,y:180,width,animate:false}).el;
          gsap.set(el.querySelectorAll('.vk-code-line'),{backgroundColor:'#FFFFFF',color:'#1D1D1F'});show(el,firstAt);
          [...el.querySelectorAll('.vk-code-line')].forEach((line,i)=>{row(line,'lines',i);show(line,rowTime(shot.lines[i],'lines'));});
          if(shot.highlight)M.emphasize(tl,el.querySelectorAll('.vk-code-line')[shot.highlight.line],{backgroundColor:'#EAF3FD',color:'#0071E3'},time(shot,shot.highlight.at),{backgroundColor:'#FFFFFF',color:'#1D1D1F'});break;
        }
        case 'conflict': {
          const piece=K.stackedConflict({parent:host,id:`${prefix}-conflict`,first:shot.first.name,second:shot.second.name,x,y:220,width:Math.min(width-32,1000),at,collisionAt:at,animate:false});
          piece.el.querySelector('.vk-body').textContent=shot.label;
          const cards=piece.el.querySelectorAll('.vk-card');[shot.first,shot.second].forEach((v,i)=>{cards[i].style.height='auto';if(v.detail)node(cards[i],'div',v.detail,{fontSize:'28px',marginTop:'16px'});});
          const frontTop=Math.max(150,cards[0].offsetHeight-24);cards[1].style.top=`${frontTop}px`;piece.el.style.height=`${frontTop+cards[1].offsetHeight}px`;
          show(piece.el,at);M.enter(tl,cards[1],at,{from:{y:-30},to:{duration:M.move}});break;
        }
        case 'ranked': {
          const listWidth=shot.notes?.length?Math.min(720,width):width;
          shot.items.forEach((item,i)=>{const el=node(host,'div',`${i+1}.  ${item.name}`,{position:'absolute',left:`${x}px`,top:`${180+i*80+(i>=5?44:0)}px`,width:`${listWidth}px`,height:'72px',padding:'10px 16px',fontSize:'40px',borderBottom:i===4?'3px solid var(--accent)':'1px solid var(--line)'});row(el,'items',i);show(el,rowTime(item,'items'));});
          const cutoff=node(host,'div','Top 5 cutoff',{position:'absolute',left:`${x+listWidth-240}px`,top:'580px',fontSize:'28px',color:'var(--accent)',background:'var(--canvas)'});show(cutoff,at);
          if(shot.outside){const el=node(host,'div',shot.outside.name,{position:'absolute',left:`${x}px`,top:'790px',fontSize:'36px',textDecoration:'line-through'});show(el,itemTime(shot.outside));}
          (shot.notes||[]).forEach((note,i)=>{const el=row(card(host,`${prefix}-note-${i}`,note.title,null,note.text,x+listWidth+48,180+i*260,width-listWidth-48,rowTime(note,'notes')),'notes',i);el.style.height='auto';});break;
        }
        case 'regions': {
          const outer=node(host,'div',undefined,{position:'absolute',left:`${x}px`,top:'180px',width:`${width}px`,height:'660px',border:'3px solid var(--line)',borderRadius:'16px',padding:'24px'});
          node(outer,'div',shot.outer.name,{},'vk-label');if(shot.outer.label)node(outer,'div',shot.outer.label,{},'vk-source');
          const inner=node(outer,'div',undefined,{position:'absolute',left:'48px',top:'160px',width:`${width-96}px`,height:'450px',border:'3px solid var(--accent)',borderRadius:'16px',padding:'24px'});
          node(inner,'div',shot.inner.name,{},'vk-label');if(shot.inner.label)node(inner,'div',shot.inner.label,{},'vk-source');show(outer,at);
          const c=cast[shot.member];card(host,`${prefix}-member`,c.name,c.label||'Home',null,x+96,470,Math.min(480,width-192),at,204);
          break;
        }
        case 'compare': {
          const gap=64,w=(width-gap)/2;
          ['left','right'].forEach((side,i)=>{const v=shot[side],el=card(host,`${prefix}-${side}`,v.title,null,null,x+i*(w+gap),180,w,at);el.style.height='auto';v.lines.forEach(copy=>node(el,'div',copy,{marginTop:'24px'},'vk-body'));});
          if(shot.verdict){const v=node(host,'div',shot.verdict,{position:'absolute',left:`${x}px`,top:'760px',width:`${width}px`},'vk-label');show(v,at);}break;
        }
        case 'custom': {
          if(typeof shot.fragment!=='string')throw new Error(`Missing custom fragment ${shot.file}`);
          const template=document.createElement('template');template.innerHTML=shot.fragment;host.append(template.content.cloneNode(true));
          const scripts=[...host.querySelectorAll('script')]; scripts.forEach(script=>{script.remove();new Function('parent','tl','chapterId','beatId',script.textContent)(host,tl,chapterId,shot.beatId);});
          [...host.children].forEach(el=>show(el,at));break;
        }
        default: throw new Error(`Unknown layout ${shot.layout}`);
      }
      // Center settled card/list groups, not each reveal. Case files stay outside the host.
      if(['board','stat','code','conflict','ranked','compare','checklist','mistakes','bars','regions'].includes(shot.layout)){
        const content=[...host.children].filter(el=>el.dataset.videoTitle===undefined&&el.dataset.videoHypothetical===undefined);
        const left=Math.min(...content.map(el=>el.offsetLeft)),top=Math.min(...content.map(el=>el.offsetTop));
        const right=Math.max(...content.map(el=>el.offsetLeft+el.offsetWidth+(shot.layout==='conflict'?32:0))),bottom=Math.max(...content.map(el=>el.offsetTop+el.offsetHeight));
        if(bottom-top>696)throw new Error(`${prefix}: ${shot.layout} content exceeds the safe area; shorten it or split into two shots.`);
        const dx=x+(width-(right-left))/2-left,dy=180+(696-(bottom-top))/2-top;
        content.forEach(el=>{el.style.left=`${el.offsetLeft+dx}px`;el.style.top=`${el.offsetTop+dy}px`;});
      }
      const titleOnly=shot.layout==='title'&&!visible.length&&!shot.hypothetical;
      if(titleOnly){
        const content=[...host.children];content.forEach(el=>{el.style.left='108px';el.style.width='1704px';el.style.textAlign='center';});
        const top=Math.min(...content.map(el=>el.offsetTop)),bottom=Math.max(...content.map(el=>el.offsetTop+el.offsetHeight));
        content.forEach(el=>{el.style.top=`${el.offsetTop+540-(top+bottom)/2}px`;});
      }else if(shot.title!==undefined){
        // reconcile diffs only styles the candidate sets, so an explicit heading must name its alignment to leave a centered title-only shot.
        title.style.textAlign='left';
      }else if(active.get('title')?.styles.textAlign==='center'){
        const previous=active.get('title'),next={top:'60px',textAlign:'left'};
        M.emphasize(tl,previous.el,next,at,Object.fromEntries(Object.keys(next).map(key=>[key,previous.styles[key]])));Object.assign(previous.styles,next);
      }
      reconcile(host,shot,prefix,at);
      // Retain producer-owned group membership across reconciled hosts and partial reveals.
      let lanePlan=laneGroups.get(parent);
      if(!lanePlan){lanePlan={timeline,states:[]};laneGroups.set(parent,lanePlan);}
      const parts=visible.length&&!['title','custom'].includes(shot.layout)?[...active.values()].filter(record=>!record.parentKey&&!['title','banner','screen:tone','screen:step'].includes(record.key)&&(['entities','pipeline'].includes(shot.layout)?record.el.dataset.videoRow!==undefined:record.el.namespaceURI!=='http://www.w3.org/2000/svg')).map(record=>record.el):[];
      lanePlan.states.push({at,parts,x,width,overflow:shot.layout==='conflict'?32:0});
      const heading=active.get('title')?.el;
      if(heading&&(titleOnly||titleOnlyBlocks.has(heading))){
        let plan=titleOnlyBlocks.get(heading);
        if(!plan){plan={timeline,states:[]};titleOnlyBlocks.set(heading,plan);}
        plan.states.push({at,group:titleOnly?[...active.values()].filter(record=>!record.parentKey).map(record=>record.el):undefined});
      }
      if(shot.layout!=='board')boardStyles.clear();
      if(shot.castUpdate?.length&&!shot.castEvents)throw new Error(`${prefix}: missing compiled case-file state; run create-video compose.`);
      (shot.castEvents||[]).forEach(event=>caseView(event.cast,event.state,time(shot,event.at),event.added));
      flush(new Map());
    });
    return timeline;
  }
  window.VideoLayouts=Object.freeze({renderChapter,isScreenDecoration:el=>screenDecorations.has(el),isChecklistMark:el=>checklistMarks.has(el),laneGroup:el=>{const plan=laneGroups.get(el);return plan?.states.findLast(state=>state.at<=plan.timeline.time()+.001);},titleOnlyBlock:el=>{const plan=titleOnlyBlocks.get(el);return plan?.states.findLast(state=>state.at<=plan.timeline.time()+.001)?.group;}});
})();
