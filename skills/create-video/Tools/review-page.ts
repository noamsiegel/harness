/**
 * Review one verified export. The offline page retains copy as a fallback; watch also serves it
 * over loopback for explicit Send. Review feedback is never an approval receipt.
 */
export type ReviewSentence = { text: string; start: number; end: number };
export type ReviewBeat = { id: string; chapter: string; start: number; end: number; storyboard: string; sentences: ReviewSentence[] };
export type ReviewChange = { beat: string; sentence?: number; summary: string; start: number };
export type ReviewData = { title: string; video: string; sha256: string; vtt: string; total: number; chapters: { id: string; title: string; start: number; end: number }[]; beats: ReviewBeat[]; ref?: string; changes?: { previousExport: string; items: ReviewChange[] } };
export type ReviewMark = { id?: string; t: number; note: string; sent?: string };

/** Explicit author registry, not a computed/rendered diff. Reject stale or unseekable declarations. */
export function declaredChanges(data: ReviewData, registry: unknown): ReviewData["changes"] {
  if (registry === undefined) return undefined;
  const r = registry as { export?: unknown; previousExport?: unknown; changes?: unknown };
  if (!r || r.export !== data.sha256 || typeof r.previousExport !== "string" ||
      !/^[a-f0-9]{64}$/.test(r.previousExport) || r.previousExport === r.export || !Array.isArray(r.changes)) {
    throw new Error("review-changes.json must name this export, a different previousExport SHA-256 and changes[]");
  }
  const seen = new Set<string>();
  const items = r.changes.map((value: unknown) => {
    const entry = value as { beat?: unknown; sentence?: unknown; summary?: unknown };
    const beat = data.beats.find(b => b.id === entry?.beat);
    if (!beat || typeof entry.summary !== "string" || !entry.summary.trim() || entry.summary.length > 2000 ||
        (entry.sentence !== undefined && (!Number.isInteger(entry.sentence) || Number(entry.sentence) < 1 || Number(entry.sentence) > beat.sentences.length))) {
      throw new Error("Each declared change requires an existing beat, optional 1-based sentence and nonempty summary");
    }
    const key = beat.id + ":" + (entry.sentence ?? "");
    if (seen.has(key)) throw new Error("Duplicate declared change: " + key);
    seen.add(key);
    return { beat: beat.id, ...(entry.sentence === undefined ? {} : { sentence: Number(entry.sentence) }), summary: entry.summary.trim(),
      start: entry.sentence === undefined ? beat.start : beat.sentences[Number(entry.sentence) - 1]!.start };
  });
  return { previousExport: r.previousExport, items };
}

/** Stable visible IDs survive time sorting, edits and retries. */
export function reviewBatch(data: ReviewData, marks: ReviewMark[], id: string, createdAt: string) {
  return { schema: "review-batch/1" as const, id, source: { skill: "create-video" as const, ref: data.ref ?? data.video + ":" + data.sha256 },
    createdAt, final: false, items: byTime(marks).filter(m => !m.sent).map(mark => {
      const at = locate(data.beats, mark.t);
      return { id: mark.id!, target: { beat: at.beat?.id ?? null, sentence: at.sentence, time: mark.t, exportSha256: data.sha256 }, text: mark.note.trim() || "(no note)" };
    }) };
}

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
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><link rel="icon" href="data:,"><title>${escapeHtml(data.title)} review</title><style>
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
<section><h2>Author-declared round changes</h2><p class="muted" id="change-source"></p><p id="change-current" role="status"></p><button type="button" id="change-prev">Previous change</button> <button type="button" id="change-next">Next change</button></section>
<section><h2>Marks</h2><ol id="marks"></ol><p id="empty" class="muted">No marks yet. Pause where something should change and press M.</p></section>
<section><h2>Feedback for the agent</h2><p id="delivery" role="status"></p><p><button id="send" type="button">Send unsent marks</button></p><p class="muted">Send queues feedback locally. It is not approval and does not mean an agent has read it.</p><textarea id="instruction" readonly aria-label="Instruction for the agent"></textarea><p><button id="copy" type="button">Copy instruction (fallback)</button> <span id="copied" class="muted" role="status"></span></p></section>
</div></main>
<script>
const data = ${payload};
${clock.toString()}
${locate.toString()}
${byTime.toString()}
${reviewInstruction.toString()}
const video = document.getElementById("video"), track = document.getElementById("track"), list = document.getElementById("marks");
${reviewBatch.toString()}
const key = "create-video-review:" + data.sha256;
let stored;
try { stored = JSON.parse(localStorage.getItem(key) || "[]"); } catch { stored = []; }
let marks = Array.isArray(stored) ? stored : stored.marks || [];
let nextId = Array.isArray(stored) ? marks.length + 1 : stored.nextId || marks.length + 1;
for (const mark of marks) if (!mark.id) mark.id = "N" + nextId++;
let pending = Array.isArray(stored) ? null : stored.pending;
const persist = () => localStorage.setItem(key, JSON.stringify({ marks, nextId, pending }));
const changes = data.changes?.items || [];
document.getElementById("change-source").textContent = data.changes ? "Explicit review-changes.json registry since export " + data.changes.previousExport.slice(0, 12) + ". Author-declared, not a computed or rendered diff." : "No author registry supplied. Changes are unknown, not unchanged.";
let changeIndex = -1;
function change(direction) {
  if (!changes.length) return;
  changeIndex = changeIndex < 0 ? (direction > 0 ? 0 : changes.length - 1) : (changeIndex + direction + changes.length) % changes.length;
  const item = changes[changeIndex];
  video.pause(); video.currentTime = item.start;
  document.getElementById("change-current").textContent = (changeIndex + 1) + "/" + changes.length + " · " + item.beat + (item.sentence ? " · sentence " + item.sentence : "") + ": " + item.summary;
}
document.getElementById("change-prev").disabled = document.getElementById("change-next").disabled = !changes.length;
document.getElementById("change-prev").onclick = () => change(-1);
document.getElementById("change-next").onclick = () => change(1);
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
  persist();
  for (const pin of pins) pin.remove();
  pins = marks.map(mark => place("pin", mark.t));
  list.replaceChildren(...byTime(marks).map(mark => {
    const at = locate(data.beats, mark.t), li = document.createElement("li"), row = document.createElement("div"), seek = document.createElement("button"), remove = document.createElement("button"), note = document.createElement("textarea"), where = document.createElement("span");
    row.className = "row";
    seek.type = remove.type = "button"; seek.textContent = clock(mark.t); seek.onclick = () => { video.currentTime = mark.t; };
    where.textContent = mark.id + " · " + (mark.sent ? "Queued" : "Unsent") + " · " + (at.beat ? at.beat.id + (at.sentence === null ? " · hold" : " · sentence " + at.sentence) : "");
    remove.textContent = "Remove"; remove.disabled = !!mark.sent || !!pending; remove.setAttribute("aria-label", "Remove mark at " + clock(mark.t)); remove.onclick = () => { marks = marks.filter(m => m !== mark); save(); };
    note.rows = 2; note.maxLength = 20000; note.value = mark.note; note.readOnly = !!mark.sent || !!pending; note.placeholder = "What should change here?"; note.setAttribute("aria-label", "Note for " + clock(mark.t));
    note.oninput = () => { mark.note = note.value; persist(); render(); };
    row.append(seek, where, remove); li.append(row, note); return li;
  }));
  document.getElementById("empty").hidden = marks.length > 0;
  render();
}
function render() {
  document.getElementById("instruction").value = reviewInstruction(data, marks);
  const count = marks.filter(m => !m.sent).length;
  document.getElementById("delivery").textContent = count + " unsent · " + marks.filter(m => m.sent).length + " queued" + (pending ? " · Unacknowledged send retained. Retry the same batch before editing." : "");
  document.getElementById("send").disabled = !count;
}
document.getElementById("send").onclick = async () => {
  const status = document.getElementById("delivery"), button = document.getElementById("send");
  if (location.protocol !== "http:" || location.hostname !== "127.0.0.1") { status.textContent = "Offline fallback: copy the instruction, or run watch locally for Send. Drafts retained."; return; }
  if (!pending) {
    const batch = reviewBatch(data, marks, crypto.randomUUID(), new Date().toISOString());
    if (batch.items.length > 100 || batch.items.some(item => item.text.length > 20000) || new Blob([JSON.stringify(batch)]).size > 262144) { status.textContent = "Send supports up to 100 marks, 20,000 characters per note and 256 KiB total. Shorten or remove unsent notes, or copy the instruction. Drafts retained."; return; }
    pending = batch; persist();
  }
  save(); button.disabled = true;
  try {
    const response = await fetch("./batch", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(pending) });
    if (!response.ok) throw new Error("Queue refused (" + response.status + ")");
    const result = await response.json();
    if (result.id !== pending.id) throw new Error("Queue acknowledgement mismatch");
    for (const item of pending.items) { const mark = marks.find(m => m.id === item.id); if (mark) mark.sent = pending.id; }
    pending = null; save();
  } catch (error) { save(); status.textContent = "Send failed. Drafts and batch ID retained; retry Send or copy the instruction. " + error.message; }
};
if (typeof location !== "undefined" && location.protocol === "http:" && location.hostname === "127.0.0.1") {
  setInterval(() => { fetch("./heartbeat", { method: "POST" }).catch(() => {}); }, 60_000);
}
function now() {
  const t = video.currentTime, at = locate(data.beats, t), chapter = data.chapters.find(c => c.id === at.beat?.chapter);
  head.style.left = (100 * t / data.total) + "%";
  document.getElementById("now-time").textContent = clock(t);
  document.getElementById("now-where").textContent = at.beat ? "Beat " + at.beat.id + " · " + (chapter ? chapter.title : at.beat.chapter) + " · " + (at.sentence === null ? "hold between sentences" : "sentence " + at.sentence) : "";
  document.getElementById("now-text").textContent = at.text ? "\\u201c" + at.text + "\\u201d" : "";
  document.getElementById("now-board").textContent = at.beat ? "Storyboard: " + at.beat.storyboard : "";
}
// A mark earlier than existing ones lands mid-list: focus its own row, never the last one.
function mark() { if (pending) return; const entry = { id: "N" + nextId++, t: Math.round(video.currentTime * 10) / 10, note: "" }; video.pause(); marks.push(entry); save(); list.children[byTime(marks).indexOf(entry)]?.querySelector("textarea")?.focus(); }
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
