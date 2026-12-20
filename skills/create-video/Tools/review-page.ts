/**
 * Local review page for one verified export, adapted from ffmpeg-skill's review page: play the MP4
 * over its chapter track, mark moments, and copy one plain-text instruction naming beat, sentence
 * and time. Producer data only: timeline.json, video.json storyboard text and the export's VTT.
 * One self-contained file beside the MP4; no network, no upload.
 */
export type ReviewSentence = { text: string; start: number; end: number };
export type ReviewBeat = { id: string; chapter: string; start: number; end: number; storyboard: string; sentences: ReviewSentence[] };
export type ReviewData = { title: string; video: string; sha256: string; vtt: string; total: number; chapters: { id: string; title: string; start: number; end: number }[]; beats: ReviewBeat[] };
export type ReviewMark = { t: number; note: string };

/** m:ss.s, the precision a reviewer can act on and the page seeks to. */
export function clock(t: number) {
  const tenths = Math.round(t * 10), minutes = Math.floor(tenths / 600);
  return `${minutes}:${String(((tenths % 600) / 10).toFixed(1)).padStart(4, "0")}`;
}
/** The beat playing at `t`, and the 1-based sentence being spoken (null in a hold between sentences). */
export function locate(beats: ReviewBeat[], t: number) {
  const beat = beats.find(b => t >= b.start && t < b.end) ?? beats.at(-1);
  if (!beat) return { beat: undefined, sentence: null, text: "" };
  const index = beat.sentences.findIndex(s => t >= s.start && t <= s.end);
  return { beat, sentence: index < 0 ? null : index + 1, text: index < 0 ? "" : beat.sentences[index]!.text };
}
/** Display order of marks: the instruction rows and the page's mark list share it, so row k is byTime(marks)[k]. */
export function byTime(marks: ReviewMark[]) {
  return [...marks].sort((a, b) => a.t - b.t);
}
/** One copyable instruction; each mark maps straight back to a video.json beat and narration entry. */
export function reviewInstruction(data: Pick<ReviewData, "video" | "sha256" | "beats" | "chapters">, marks: ReviewMark[]) {
  const rows = byTime(marks).map((mark, i) => {
    const at = locate(data.beats, mark.t), chapter = data.chapters.find(c => c.id === at.beat?.chapter);
    const where = at.beat ? `beat ${at.beat.id} (chapter "${chapter?.title ?? at.beat.chapter}"), ${at.sentence === null ? "hold between sentences" : `sentence ${at.sentence}: "${at.text}"`}` : "no beat";
    return `${i + 1}. ${clock(mark.t)} - ${where}\n   Note: ${mark.note.trim() || "(no note)"}`;
  });
  return `Review notes for ${data.video} (sha256 ${data.sha256.slice(0, 12)}):\n${rows.join("\n") || "(no marks yet)"}\nEdit video.json for each note, then narrate, compose, lint, audit and export again.`;
}

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function reviewPage(data: ReviewData) {
  // JSON inside <script>: escape "<" so narration text can never close the element.
  const payload = JSON.stringify(data).replace(/</g, "\\u003c");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escapeHtml(data.title)} review</title><style>
:root{color-scheme:light dark;--fg:#171717;--muted:#5f5f5f;--line:#d0d0d0;--bg:#f7f7f5;--panel:#fff;--accent:#0043ce}
@media (prefers-color-scheme:dark){:root{--fg:#f2f2f2;--muted:#a8a8a8;--line:#444;--bg:#161616;--panel:#222;--accent:#78a9ff}}
*{box-sizing:border-box}body{margin:0;font:14px/1.5 system-ui,sans-serif;background:var(--bg);color:var(--fg)}
main{display:grid;grid-template-columns:minmax(0,1fr) minmax(20rem,26rem);gap:1rem;padding:1rem;max-width:110rem;margin:auto}
@media (max-width:900px){main{grid-template-columns:1fr}}
h1{font-size:1.15rem;margin:0 0 .5rem}h2{font-size:1rem;margin:0 0 .5rem}
section{background:var(--panel);border:1px solid var(--line);border-radius:8px;padding:.75rem}
video{width:100%;background:#000;border-radius:8px;display:block}
.track{position:relative;display:flex;height:2.75rem;margin-top:.75rem;border:1px solid var(--line);border-radius:6px;cursor:pointer;background:var(--panel)}
.chapter{border-right:1px solid var(--line);padding:.25rem .4rem;font-size:12px;color:var(--muted);overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.chapter:last-child{border-right:0}.tick,.pin,.head{position:absolute;bottom:0;pointer-events:none}
.tick{height:.5rem;width:1px;background:var(--muted)}.pin{height:100%;width:3px;background:var(--accent);opacity:.7}.head{height:100%;width:2px;background:var(--fg)}
.side{display:flex;flex-direction:column;gap:1rem}.muted{color:var(--muted)}
button{font:inherit;padding:.35rem .8rem;border:1px solid var(--line);border-radius:6px;background:var(--panel);color:var(--fg);cursor:pointer}
button:focus-visible,textarea:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
ol{margin:0;padding-left:1.25rem}li{margin:.5rem 0}li .row{display:flex;gap:.5rem;align-items:baseline;flex-wrap:wrap}
textarea{width:100%;font:inherit;color:var(--fg);background:var(--bg);border:1px solid var(--line);border-radius:6px;padding:.4rem}
#instruction{min-height:16rem;font-family:ui-monospace,monospace;font-size:12px}
kbd{font:12px ui-monospace,monospace;border:1px solid var(--line);border-radius:4px;padding:0 .3rem}
</style></head><body><main>
<div><h1>${escapeHtml(data.title)}</h1>
<video id="video" controls preload="metadata" src="${escapeHtml(data.video)}"></video>
<div class="track" id="track" role="slider" aria-label="Chapter track; click to seek" aria-valuemin="0" aria-valuemax="${data.total.toFixed(1)}" tabindex="-1"></div>
<p class="muted">Keys: <kbd>Space</kbd> play or pause, <kbd>M</kbd> mark, <kbd>←</kbd>/<kbd>→</kbd> 5 s, <kbd>,</kbd>/<kbd>.</kbd> one frame. ${escapeHtml(data.video)} · sha256 ${escapeHtml(data.sha256.slice(0, 12))}</p></div>
<div class="side">
<section aria-live="polite"><h2>Now <span id="now-time" class="muted"></span></h2><p id="now-where"></p><p id="now-text"></p><p id="now-board" class="muted"></p><button id="mark" type="button">Mark this moment (M)</button></section>
<section><h2>Marks</h2><ol id="marks"></ol><p id="empty" class="muted">No marks yet. Pause where something should change and press M.</p></section>
<section><h2>Instruction for the agent</h2><textarea id="instruction" readonly aria-label="Instruction for the agent"></textarea><p><button id="copy" type="button">Copy instruction</button> <span id="copied" class="muted" role="status"></span></p></section>
</div></main>
<script>
const data = ${payload};
${clock.toString()}
${locate.toString()}
${byTime.toString()}
${reviewInstruction.toString()}
const video = document.getElementById("video"), track = document.getElementById("track"), list = document.getElementById("marks");
const key = "create-video-review:" + data.sha256;
let marks = JSON.parse(localStorage.getItem(key) || "[]");
const captions = document.createElement("track");
Object.assign(captions, { kind: "captions", label: "English", srclang: "en", default: true, src: URL.createObjectURL(new Blob([data.vtt], { type: "text/vtt" })) });
video.append(captions);
for (const chapter of data.chapters) {
  const el = document.createElement("div");
  el.className = "chapter"; el.style.flex = String(chapter.end - chapter.start); el.textContent = chapter.title; el.title = chapter.title;
  track.append(el);
}
const place = (cls, t) => { const el = document.createElement("div"); el.className = cls; el.style.left = (100 * t / data.total) + "%"; track.append(el); return el; };
for (const beat of data.beats) place("tick", beat.start);
const head = place("head", 0);
let pins = [];
function save() {
  localStorage.setItem(key, JSON.stringify(marks));
  for (const pin of pins) pin.remove();
  pins = marks.map(mark => place("pin", mark.t));
  list.replaceChildren(...byTime(marks).map(mark => {
    const at = locate(data.beats, mark.t), li = document.createElement("li"), row = document.createElement("div"), seek = document.createElement("button"), remove = document.createElement("button"), note = document.createElement("textarea"), where = document.createElement("span");
    row.className = "row";
    seek.type = remove.type = "button"; seek.textContent = clock(mark.t); seek.onclick = () => { video.currentTime = mark.t; };
    where.textContent = at.beat ? at.beat.id + (at.sentence === null ? " · hold" : " · sentence " + at.sentence) : "";
    remove.textContent = "Remove"; remove.setAttribute("aria-label", "Remove mark at " + clock(mark.t)); remove.onclick = () => { marks = marks.filter(m => m !== mark); save(); };
    note.rows = 2; note.value = mark.note; note.placeholder = "What should change here?"; note.setAttribute("aria-label", "Note for " + clock(mark.t));
    note.oninput = () => { mark.note = note.value; localStorage.setItem(key, JSON.stringify(marks)); render(); };
    row.append(seek, where, remove); li.append(row, note); return li;
  }));
  document.getElementById("empty").hidden = marks.length > 0;
  render();
}
function render() { document.getElementById("instruction").value = reviewInstruction(data, marks); }
function now() {
  const t = video.currentTime, at = locate(data.beats, t), chapter = data.chapters.find(c => c.id === at.beat?.chapter);
  head.style.left = (100 * t / data.total) + "%";
  document.getElementById("now-time").textContent = clock(t);
  document.getElementById("now-where").textContent = at.beat ? "Beat " + at.beat.id + " · " + (chapter ? chapter.title : at.beat.chapter) + " · " + (at.sentence === null ? "hold between sentences" : "sentence " + at.sentence) : "";
  document.getElementById("now-text").textContent = at.text ? "\\u201c" + at.text + "\\u201d" : "";
  document.getElementById("now-board").textContent = at.beat ? "Storyboard: " + at.beat.storyboard : "";
}
// A mark earlier than existing ones lands mid-list: focus its own row, never the last one.
function mark() { const entry = { t: Math.round(video.currentTime * 10) / 10, note: "" }; video.pause(); marks.push(entry); save(); list.children[byTime(marks).indexOf(entry)]?.querySelector("textarea")?.focus(); }
video.addEventListener("timeupdate", now); video.addEventListener("seeked", now);
track.addEventListener("click", event => { const box = track.getBoundingClientRect(); video.currentTime = data.total * (event.clientX - box.left) / box.width; });
document.getElementById("mark").onclick = mark;
document.getElementById("copy").onclick = async () => {
  const box = document.getElementById("instruction"), status = document.getElementById("copied");
  try { await navigator.clipboard.writeText(box.value); } catch { box.select(); document.execCommand("copy"); }
  status.textContent = "Copied";
};
document.addEventListener("keydown", event => {
  if (event.target instanceof HTMLTextAreaElement || event.metaKey || event.ctrlKey || event.altKey) return;
  const step = { ArrowLeft: -5, ArrowRight: 5, ",": -1 / 30, ".": 1 / 30 }[event.key];
  if (event.key === " ") { event.preventDefault(); video.paused ? video.play() : video.pause(); }
  else if (event.key === "m" || event.key === "M") { event.preventDefault(); mark(); }
  else if (step !== undefined) { event.preventDefault(); video.pause(); video.currentTime = Math.min(data.total, Math.max(0, video.currentTime + step)); }
});
save(); now();
</script></body></html>
`;
}
