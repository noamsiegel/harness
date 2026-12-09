/* House components. Load after GSAP and kit/motion.js. All copy uses textContent. */
(function () {
  const M = window.VideoMotion;
  function node(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined) el.textContent = text;
    return el;
  }
  function mount(parent, id, x, y, width, className = '') {
    if (!id || !parent) throw new Error('A component needs a stable id and parent.');
    const el = node('div', `vk-component ${className}`);
    el.id = id;
    Object.assign(el.style, {left: `${x}px`, top: `${y}px`, width: `${width}px`});
    parent.append(el);
    return el;
  }
  function piece(el, at = 0, animate = true) {
    const timeline = gsap.timeline();
    if(animate)M.enter(timeline,el,at);
    return {el, timeline};
  }
  function required(value, name) {
    if (typeof value !== 'string' || !value.trim()) throw new Error(`${name} is required.`);
    return value;
  }

  /** One complete, static claim per card. Use chapter=true for a 64px section
   * heading, otherwise 112px hero type. Supply subtitle only when it teaches
   * something not already in title; never animate words independently. */
  function titleCard({parent, id, title, subtitle, chapter = false, x = 108, y = 100, width = 1704, at = 0, animate = true}) {
    const el = mount(parent, id, x, y, width);
    el.append(node(chapter ? 'h2' : 'h1', '', required(title, 'title')));
    if (subtitle) { const p = node('p', 'vk-body vk-muted', subtitle); p.style.marginTop = '32px'; el.append(p); }
    return piece(el, at, animate);
  }

  /** A session is always named, never a dot or anonymous silhouette. Keep this
   * same DOM object between related beats and move it with the returned timeline.
   * Label describes identity; detail describes a changing state in plain words. */
  function entityCard({parent, id, name, label = 'Session', detail, x, y, width = 340, at = 0, animate = true}) {
    const el = mount(parent, id, x, y, width, 'vk-card');
    el.append(node('div', 'vk-label', required(name, 'name')));
    const meta = node('div', 'vk-source', required(label, 'label')); meta.style.marginTop = '12px'; el.append(meta);
    if (detail) { const p = node('div', 'vk-body', detail); p.style.marginTop = '24px'; el.append(p); }
    return piece(el, at, animate);
  }

  function box(el, parent) {
    const b = el.getBoundingClientRect(), p = parent.getBoundingClientRect();
    return {x: b.left - p.left, y: b.top - p.top, w: b.width, h: b.height};
  }
  function edge(b, side) {
    if (side === 'right') return [b.x + b.w, b.y + b.h / 2];
    if (side === 'left') return [b.x, b.y + b.h / 2];
    if (side === 'top') return [b.x + b.w / 2, b.y];
    if (side === 'bottom') return [b.x + b.w / 2, b.y + b.h];
    throw new Error(`Unknown connector side: ${side}`);
  }
  function inside(p, r) { return p[0] > r.x && p[0] < r.x + r.w && p[1] > r.y && p[1] < r.y + r.h; }
  function blocked(a, b, r) {
    return a[0] === b[0]
      ? a[0] > r.x && a[0] < r.x + r.w && Math.max(a[1], b[1]) > r.y && Math.min(a[1], b[1]) < r.y + r.h
      : a[1] > r.y && a[1] < r.y + r.h && Math.max(a[0], b[0]) > r.x && Math.min(a[0], b[0]) < r.x + r.w;
  }
  // Orthogonal visibility grid, shortest Manhattan route. Bounds are the content safe area.
  function route(start, end, obstacles, bounds) {
    const xs = [...new Set([bounds.x, bounds.x + bounds.w, start[0], end[0], ...obstacles.flatMap(r => [r.x, r.x + r.w])])].sort((a,b) => a-b);
    const ys = [...new Set([bounds.y, bounds.y + bounds.h, start[1], end[1], ...obstacles.flatMap(r => [r.y, r.y + r.h])])].sort((a,b) => a-b);
    const points = [], lookup = new Map();
    for (let yi = 0; yi < ys.length; yi++) for (let xi = 0; xi < xs.length; xi++) {
      const p = [xs[xi], ys[yi]];
      if (p[0] < bounds.x || p[0] > bounds.x+bounds.w || p[1] < bounds.y || p[1] > bounds.y+bounds.h || obstacles.some(r => inside(p,r))) continue;
      lookup.set(`${xi},${yi}`, points.length); points.push({p, xi, yi});
    }
    const source = points.findIndex(n => n.p[0] === start[0] && n.p[1] === start[1]);
    const target = points.findIndex(n => n.p[0] === end[0] && n.p[1] === end[1]);
    if (source < 0 || target < 0) throw new Error('Connector endpoint blocked. Restage cards or change sides.');
    const distance = points.map(() => Infinity), previous = [], visited = new Set(); distance[source] = 0;
    while (visited.size < points.length) {
      let u = -1;
      for (let i = 0; i < points.length; i++) if (!visited.has(i) && (u < 0 || distance[i] < distance[u])) u = i;
      if (u < 0 || distance[u] === Infinity) break;
      if (u === target) { const path = []; for (let v = u; v !== undefined; v = previous[v]) path.unshift(points[v].p); return path; }
      visited.add(u);
      const a = points[u];
      for (const [dx,dy] of [[1,0],[-1,0],[0,1],[0,-1]]) {
        const v = lookup.get(`${a.xi+dx},${a.yi+dy}`);
        if (v === undefined || visited.has(v) || obstacles.some(r => blocked(a.p,points[v].p,r))) continue;
        const d = distance[u] + Math.abs(a.p[0]-points[v].p[0]) + Math.abs(a.p[1]-points[v].p[1]);
        if (d < distance[v]) { distance[v] = d; previous[v] = u; }
      }
    }
    throw new Error('No safe connector route. Restage the layout; do not cross a card.');
  }

  /** Connect settled cards at their edges. Pass EVERY other card and label as an
   * obstacle (DOM element or {x,y,w,h}); clearance defaults to 28px. Routing is
   * measured once, before transforms. Recreate the connector after a relayout.
   * Failure throws instead of silently drawing through content. */
  function connector({parent, id, from, to, obstacles = [], fromSide = 'right', toSide = 'left', clearance = 28, at = 0, animate = true, bounds = {x:108,y:60,w:1704,h:816}}) {
    const a = box(from.el || from,parent), b = box(to.el || to,parent);
    const inflate = r => ({x:r.x-clearance,y:r.y-clearance,w:r.w+2*clearance,h:r.h+2*clearance});
    const start = edge(a,fromSide), end = edge(b,toSide);
    const directions = {left:[-1,0],right:[1,0],top:[0,-1],bottom:[0,1]};
    const stub = (p,side) => p.map((v,i) => v + directions[side][i]*clearance);
    const rectangles = [a,b,...obstacles.map(o => o instanceof Element ? box(o,parent) : o.el ? box(o.el,parent) : o)].map(inflate);
    const points = [start,...route(stub(start,fromSide),stub(end,toSide),rectangles,bounds),end];
    const el = document.createElementNS('http://www.w3.org/2000/svg','svg');
    el.id = id; el.setAttribute('viewBox','0 0 1920 1080'); el.setAttribute('aria-label',`Connector from ${from.el?.id || from.id} to ${to.el?.id || to.id}`);
    Object.assign(el.style,{position:'absolute',inset:'0',width:'100%',height:'100%',pointerEvents:'none'});
    const path = document.createElementNS(el.namespaceURI,'path');
    path.setAttribute('d',points.map((p,i) => `${i?'L':'M'}${p.join(' ')}`).join(' '));
    path.setAttribute('fill','none'); path.setAttribute('stroke','#0071E3'); path.setAttribute('stroke-width','4');
    el.append(path); parent.append(el);
    const result = piece(el,at,animate), length = path.getTotalLength();
    if(animate)result.timeline.fromTo(path,{strokeDasharray:length,strokeDashoffset:length},{strokeDashoffset:0,duration:M.move,ease:M.ease},at);
    return {...result, points};
  }

  /** Complete code lines are readable from the first settled frame, not typed.
   * highlight is a zero-based line index; highlightAt is local seconds. Keep
   * lines under about 45 characters at the default width; split, never shrink. */
  function codeCard({parent,id,title,lines,highlight=0,highlightAt=0.6,x,y,width=880,at=0,animate=true}) {
    if (!Array.isArray(lines) || !lines.length || !Number.isInteger(highlight) || highlight<0 || highlight>=lines.length) throw new Error('Code needs lines and a valid highlight index.');
    const el = mount(parent,id,x,y,width,'vk-card');
    el.append(node('div','vk-source',required(title,'code title')));
    const pre = node('pre','vk-mono'); pre.style.marginTop='24px';
    const rows=lines.map(text => node('div','vk-code-line',text)); pre.append(...rows); el.append(pre);
    const result=piece(el,at,animate);
    if(animate)M.emphasize(result.timeline,rows[highlight],{backgroundColor:'#EAF3FD',color:'#0071E3'},highlightAt,{backgroundColor:'#FFFFFF',color:'#1D1D1F'});
    return result;
  }

  /** A true labeled time axis. Standalone values are seconds; beside comparison
   * bars, pass their returned scale and use its unit for every tick value.
   * Never override shared geometry. Split shots when proportional marks collide. */
  function timeAxis({parent,id,ticks,scale,max,x,y,width,at=0,animate=true}) {
    if (scale !== undefined) {
      if (max !== undefined || x !== undefined || width !== undefined) throw new Error('A shared scale cannot be overridden by max, x or width.');
      if (!scale || !Number.isFinite(scale.x) || !Number.isFinite(scale.width) || scale.width<=0 || !Number.isFinite(scale.max) || scale.max<=0) throw new Error('Invalid shared axis scale.');
      ({max,x,width}=scale);
    } else {
      width ??= 1400;
    }
    if (!(max>0) || ticks.length<2 || ticks[0].value!==0 || ticks.at(-1).value!==max || ticks.some((t,i) => t.value<0 || t.value>max || (i && t.value<=ticks[i-1].value))) throw new Error('Time axis requires increasing ticks from 0 to max.');
    const el=mount(parent,id,x,y,width); el.style.height='110px';
    const line=node('div','vk-axis'); el.append(line);
    ticks.forEach(t => { const tick=node('div','vk-tick'); tick.style.left=`${100*t.value/max}%`; line.append(tick); const label=node('div','vk-tick-label',required(t.label,'tick label')); label.style.left=`${100*t.value/max}%`; if(t.value===max) label.style.translate='-100% 0'; el.append(label); });
    return piece(el,at,animate);
  }

  /** Two cards collide by stacking in the same footprint, not by appearing in
   * unrelated columns. The second card lands below the first title so both
   * identities stay readable. Warning copy carries meaning without color. */
  function stackedConflict({parent,id,first,second,x,y,width=760,at=0,collisionAt=1.2,animate=true}) {
    const el=mount(parent,id,x,y,width); el.style.height='340px';
    const back=node('div','vk-card'); Object.assign(back.style,{height:'220px'}); back.append(node('div','vk-label',required(first,'first card')));
    const front=node('div','vk-card'); Object.assign(front.style,{position:'absolute',left:'32px',right:'-32px',top:'102px',height:'210px',borderColor:'var(--warning)'});
    front.append(node('div','vk-label',required(second,'second card')));
    const warning=node('div','vk-body','Conflict: shared work overlaps'); Object.assign(warning.style,{marginTop:'24px',color:'var(--warning)'}); front.append(warning); el.append(back,front);
    const result=piece(el,at,animate);
    if(animate)M.enter(result.timeline,front,collisionAt,{from:{y:-30},to:{duration:M.move}});
    return result;
  }

  /** Compare like units on one shared zero baseline and one shared scale. Every
   * bar has a visible supplied value. The returned scale records the actual plot
   * x, width, maximum and unit: pass it to timeAxis in the same shot. */
  function comparisonBars({parent,id,rows,max,unit,x,y,width=1300,at=0,animate=true}) {
    if (!(max>0) || !rows.length || rows.some(r => !Number.isFinite(r.value)||r.value<0||r.value>max)) throw new Error('Comparison values must be finite and within the shared maximum.');
    const el=mount(parent,id,x,y,width);
    const labelWidth=320, plotWidth=width-labelWidth-210;
    if(plotWidth<300) throw new Error('Comparison needs room for readable labels.');
    const baseline=node('div'); Object.assign(baseline.style,{position:'absolute',left:`${labelWidth}px`,top:'0',height:`${rows.length*122-24}px`,borderLeft:'2px solid var(--muted)'}); el.append(baseline);
    const result=piece(el,at,animate);
    rows.forEach((r,i) => { const row=node('div'); Object.assign(row.style,{position:'relative',height:'122px'}); const label=node('div','vk-body',required(r.label,'bar label')); label.style.paddingTop='4px'; row.append(label);
      const bar=node('div','vk-bar'); Object.assign(bar.style,{position:'absolute',left:`${labelWidth}px`,top:'0',width:`${plotWidth*r.value/max}px`}); row.append(bar);
      const value=node('div','vk-body',`${r.value} ${required(unit,'unit')}`); Object.assign(value.style,{position:'absolute',left:`${labelWidth+plotWidth+32}px`,top:'4px'}); row.append(value); el.append(row);
      if(animate)result.timeline.fromTo(bar,{scaleX:0},{scaleX:1,duration:M.move,ease:M.spring,immediateRender:false},at+i*M.stagger);
    });
    return {...result,scale:Object.freeze({x:x+labelWidth,width:plotWidth,max,unit})};
  }

  /** A measured value and its qualification travel together. source is mandatory
   * and visible, not hidden in metadata. Label illustrative values explicitly;
   * the component deliberately does not animate/count through invented numbers. */
  function evidenceCard({parent,id,value,label,source,x,y,width=680,at=0,animate=true}) {
    const el=mount(parent,id,x,y,width,'vk-card');
    const v=node('div','',required(value,'value')); Object.assign(v.style,{fontSize:'112px',fontWeight:'600',letterSpacing:'-.02em',lineHeight:'1.1'});
    const l=node('div','vk-label',required(label,'label')); l.style.marginTop='20px';
    const s=node('div','vk-source',required(source,'source qualifier')); s.style.marginTop='28px'; el.append(v,l,s);
    return piece(el,at,animate);
  }

  /** Persistent global-time chapter progress. Supply the authoritative timeline
   * chapters and total_seconds. Build on the root only, above section hosts;
   * chapters share proportional segments and show nav when supplied, otherwise title. */
  function chapterProgress({parent,id,timeline}) {
    const {chapters,total_seconds:total}=timeline;
    if(!(total>0)||!chapters.length) throw new Error('Chapter progress needs a complete timeline.');
    const el=mount(parent,id,108,982,1704); el.style.zIndex='100';
    const labels=node('div'); labels.style.display='flex';
    chapters.forEach(c => { const label=node('div','vk-chapter-label vk-muted',c.nav??c.title); label.dataset.videoChapter=c.id; label.style.width=`${100*(c.end-c.start)/total}%`; labels.append(label); });
    const track=node('div','vk-chapter-track'), fill=node('div','vk-chapter-fill'); track.append(fill);
    chapters.slice(1).forEach(c => { const gap=node('div','vk-chapter-gap'); gap.style.left=`${100*c.start/total}%`; track.append(gap); }); el.append(labels,track);
    const tl=gsap.timeline(); tl.fromTo(fill,{scaleX:0},{scaleX:1,duration:total,ease:'none'},0);
    return {el,timeline:tl};
  }
  /** Chapter-local seconds for a narration cue, read from the measured
   * window.videoTimeline that prepare embeds. Never hand-copy times: a
   * re-narration would silently desync them. cue(chapter, beat) is the beat
   * start; {sentence:i, edge:'start'|'end'} a sentence boundary; adding
   * {phrase:'web research'} returns a character-weighted point inside that
   * sentence (an estimate, not word alignment). */
  function cue(chapterId, beatId, {sentence, edge='start', phrase}={}) {
    const t=window.videoTimeline;
    if(!t) throw new Error('cue needs window.videoTimeline; run bun run prepare.');
    const ch=t.chapters.find(c=>c.id===chapterId), beat=t.beats.find(b=>b.id===beatId);
    if(!ch||!beat||beat.chapter!==chapterId) throw new Error(`cue: beat ${beatId} is not in chapter ${chapterId}.`);
    if(sentence===undefined) return (edge==='end'?beat.start+beat.duration:beat.start)-ch.start;
    const s=beat.sentences[sentence];
    if(!s) throw new Error(`cue: beat ${beatId} has no sentence ${sentence}.`);
    if(phrase===undefined) return s[edge]-ch.start;
    const i=s.text.indexOf(phrase);
    if(i<0) throw new Error(`cue: "${phrase}" is not in ${beatId} sentence ${sentence}.`);
    return s.start+(s.end-s.start)*(i/s.text.length)-ch.start;
  }
  window.VideoKit=Object.freeze({titleCard,entityCard,connector,codeCard,timeAxis,stackedConflict,comparisonBars,evidenceCard,chapterProgress,cue});
})();
