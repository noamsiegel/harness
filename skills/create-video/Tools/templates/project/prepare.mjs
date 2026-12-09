// Producer: timeline.json. HyperFrames discovers hosts statically, before browser scripts.
// Regenerate the root before lint/check/snapshot/render; section authors own only their file.
import {readFile, writeFile, access} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {resolve, dirname} from 'node:path';
const root = dirname(fileURLToPath(import.meta.url));
const read = path => readFile(resolve(root,path),'utf8');
const video = JSON.parse(await read('video.json'));
// Usage errors name the next command; a stack trace would bury it.
const fail = message => { console.error(message); process.exit(1); };
let timeline;
try { timeline = JSON.parse(await read('timeline.json')); }
catch (error) {
  if(error.code !== 'ENOENT') throw error;
  const message = 'Missing timeline.json. Run create-video narrate before preparing the composition.';
  if(process.argv.includes('--require-timeline')) fail(message);
  console.warn(message); process.exit(0); // Bun also invokes prepare as an install lifecycle hook.
}
const validId = id => typeof id === 'string' && /^[a-z][a-z0-9_-]{0,63}$/.test(id);
const finite = v => typeof v === 'number' && Number.isFinite(v);
if(timeline.fps!==30 || timeline.width!==1920 || timeline.height!==1080 || !finite(timeline.total_seconds) || timeline.total_seconds<=0 || !Array.isArray(timeline.chapters) || !timeline.chapters.length) throw new Error('Expected a 1920x1080, 30fps timeline with positive duration and chapters.');
const ids = new Set(); let end=0;
for(const chapter of timeline.chapters) {
  if(!validId(chapter.id) || chapter.id==='main' || ids.has(chapter.id) || typeof chapter.title!=='string' || !chapter.title.trim() || !finite(chapter.start) || !finite(chapter.end) || Math.abs(chapter.start-end)>0.001 || chapter.end<=chapter.start || chapter.end>timeline.total_seconds+0.001) throw new Error('Chapters must have unique safe ids, titles, and contiguous ordered intervals.');
  ids.add(chapter.id); end=chapter.end;
  try { await access(resolve(root,`sections/${chapter.id}.html`)); }
  catch (error) { if(error.code !== 'ENOENT') throw error; fail(`Missing sections/${chapter.id}.html for chapter ${chapter.id}. Run create-video compose after narrate, before lint, check or render.`); }
}
if(Math.abs(end-timeline.total_seconds)>0.001) throw new Error('Chapters must cover total_seconds exactly.');
if(!Array.isArray(timeline.beats)) throw new Error('Timeline beats are required.');
const beatIds = new Set(); let beatEnd=0;
for(const beat of timeline.beats) {
  const chapter=timeline.chapters.find(c=>c.id===beat.chapter);
  if(!validId(beat.id) || beatIds.has(beat.id) || !chapter || !finite(beat.start) || !finite(beat.duration) || beat.duration<=0 || beat.start<beatEnd-0.001 || beat.start<chapter.start-0.001 || beat.start+beat.duration>chapter.end+0.001) throw new Error('Beats must have unique ids, ordered timings, and fit their chapter.');
  beatIds.add(beat.id); beatEnd=beat.start+beat.duration;
}
const html = text => String(text).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const json = value => JSON.stringify(value).replaceAll('<','\\u003c');
const hosts = timeline.chapters.map(c=>`<div id="${c.id}" class="clip" data-composition-id="${c.id}" data-composition-src="sections/${c.id}.html" data-start="${c.start}" data-duration="${c.end-c.start}" data-width="1920" data-height="1080" data-track-index="0" data-track-kind="graphics"></div>`).join('\n');
const output = `<!doctype html>
<!-- Generated from timeline.json by prepare.mjs. Edit sections, never this file. -->
<html lang="en"><head><meta charset="utf-8"><title>${html(video.title)}</title>
<link rel="stylesheet" href="kit/tokens.css">
<script src="kit/gsap.min.js"></script><script src="kit/motion.js"></script><script src="kit/components/index.js"></script><script src="kit/layouts.js"></script>
<style>html,body{width:1920px;height:1080px;overflow:hidden}#root{position:relative;width:1920px;height:1080px}.chapter-overlay{position:absolute;inset:0;pointer-events:none;z-index:100}</style></head>
<body><div id="root" data-composition-id="main" data-start="0" data-duration="${timeline.total_seconds}" data-width="1920" data-height="1080" data-fps="30">
${hosts}
<div id="chapter-overlay" class="chapter-overlay"></div>
</div><script>
window.videoTimeline=${json(timeline)};
const main=gsap.timeline({paused:true});
main.add(VideoKit.chapterProgress({parent:document.getElementById('chapter-overlay'),id:'video-chapters',timeline:window.videoTimeline}).timeline,0);
window.__timelines=window.__timelines||{};window.__timelines.main=main;
</script></body></html>
`;
let previous=''; try { previous=await read('index.html'); } catch(error) { if(error.code!=='ENOENT') throw error; }
if(previous!==output) await writeFile(resolve(root,'index.html'),output);
