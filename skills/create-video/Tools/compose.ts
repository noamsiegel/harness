import { mkdir, readFile, readdir, realpath, rename, unlink, writeFile } from "node:fs/promises";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { VideoError, cueTime, hash, idPattern, screenRetime, validateManifest, type Cue, type Manifest, type ScreenSegment, type Timeline } from "./video-logic.ts";
import { isHowToShot } from "./video-logic.ts";

type Evidence = { text: string; kind: "support" | "against" | "missing" };
type Status = { label: string; code?: string };
type CaseState = { status?: Status; evidence: Evidence[] };
type CastUpdate = { cast: string; at: Cue; status?: Status; add?: (string | Evidence)[]; remove?: string[]; reset?: boolean };
export type Shot = { layout: string; title?: string; cast?: string[]; at?: Cue; file?: string; beatId?: string; fragment?: string; hypothetical?: string; castUpdate?: CastUpdate[]; [key: string]: unknown };
export type ComposeManifest = Omit<Manifest, "beats"> & { subject?: string; cast?: Record<string, { name: string; label?: string; status?: Status; evidence?: (string | Evidence)[] }>; beats: (Omit<Manifest["beats"][number], "shots"> & { shots: Shot[] })[] };
type Input = Record<string, unknown>;
const fail = (path: string, message: string): never => { throw new VideoError("INVALID_SHOTS", `${path}: ${message}`); };
// the reviewer, 2026-11-26: the first 20 seconds had nothing going on; show the subject by 6 s.
const MAX_OPENING_TITLE_SECONDS = 6;
const metaLabelPatterns = [
  /\bsynthetic\s+(?:narration|voice)\b/i, // Explicit voice-production disclosure, not "synthetic data".
  /\bai[-\s]+generated\b/i, // Hyphenated and spaced generation disclosures, including voice credits.
  /\btext[-\s]+to[-\s]+speech\b/i, // Voice-production term, not an ordinary mention of speech.
  /\binternal\s+(?:operator\s+)?briefing\b/i, // Audience/production framing, not "internal" alone.
  /\bnarrated\s+by\b/i, // Narrator credit, not narrative subject matter.
];
// These strings are references/configuration, not rendered copy. Everything else is checked,
// including nested labels, code, evidence, captions and any future on-screen text fields.
const nonVisualKeys: Record<string, true> = { layout: true, id: true, cast: true, at: true, recap: true, from: true, to: true, member: true, file: true, clip: true, arrange: true, tone: true, mark: true, option: true, kind: true, remove: true };
function validateVisualCopy(value: unknown, path: string): void {
  if (typeof value === "string") {
    if (metaLabelPatterns.some(pattern => pattern.test(value))) fail(path, "remove production/meta labels from on-screen text");
  } else if (Array.isArray(value)) {
    value.forEach((item, i) => validateVisualCopy(item, `${path}[${i}]`));
  } else if (value && typeof value === "object") {
    for (const [key, item] of Object.entries(value)) if (!Object.hasOwn(nonVisualKeys, key)) validateVisualCopy(item, `${path}.${key}`);
  }
}
function object(v: unknown, p: string): Input { if (!v || typeof v !== "object" || Array.isArray(v)) fail(p, "expected an object"); return v as Input; }
function text(v: unknown, p: string): asserts v is string { if (typeof v !== "string" || !v.trim() || /[\0\r\n]/.test(v)) fail(p, "expected nonempty single-line text"); if (/[\u2190-\u21ff\u27f0-\u27ff]|->|=>|<-/.test(v)) fail(p, "arrows are not allowed; use words or spatial layout"); }
function number(v: unknown, p: string, min = 0): asserts v is number { if (typeof v !== "number" || !Number.isFinite(v) || v < min) fail(p, `expected a finite number >= ${min}`); }
function array(v: unknown, p: string, min = 1, max = Infinity): unknown[] { if (!Array.isArray(v) || v.length < min || v.length > max) fail(p, `expected ${min}..${max === Infinity ? "many" : max} items`); return v; }
function keys(v: unknown, p: string, allowed: string[]): Input { const o = object(v, p); for (const key of Object.keys(o)) if (!allowed.includes(key)) fail(`${p}.${key}`, "unknown property"); return o; }
function id(v: unknown, p: string) { if (typeof v !== "string" || !idPattern.test(v)) fail(p, "expected a lowercase safe identifier"); }
function unique(rows: Input[], p: string) { const seen = new Set(); rows.forEach((r, i) => { id(r.id, `${p}[${i}].id`); if (seen.has(r.id)) fail(p, `duplicate id ${r.id}`); seen.add(r.id); }); }
function cue(value: unknown, p: string, narration: string[]) {
  if (value === undefined) return;
  const v = keys(value, p, ["sentence", "phrase", "edge"]);
  if (v.sentence !== undefined && (typeof v.sentence !== "number" || !Number.isInteger(v.sentence) || v.sentence < 0 || v.sentence >= narration.length)) fail(`${p}.sentence`, "sentence index is outside this beat's narration");
  if (v.edge !== undefined && v.edge !== "start" && v.edge !== "end") fail(`${p}.edge`, "expected start or end");
  if (v.phrase !== undefined) { text(v.phrase, `${p}.phrase`); if (typeof v.sentence !== "number" || !narration[v.sentence]!.includes(v.phrase)) fail(`${p}.phrase`, "phrase requires a sentence index and an exact substring of that sentence"); }
}
function status(value: unknown, p: string): Status {
  const s=keys(value,p,["label","code"]);text(s.label,`${p}.label`);if(s.code!==undefined)id(s.code,`${p}.code`);
  if(!/[A-Za-z]{2}/.test(s.label.replace(/\b[a-z][a-z0-9]*_[a-z0-9_]+\b/g,"")))fail(`${p}.label`,"status requires its own plain-language label");
  return s.code===undefined?{label:s.label}:{label:s.label,code:s.code as string};
}
function evidence(value: unknown, p: string): Evidence[] {
  const seen=new Set<string>();
  return array(value,p,0,6).map((item,i)=>{
    const q=`${p}[${i}]`, entry=typeof item==="string"?{text:item,kind:"support"}:keys(item,q,["text","kind"]);
    text(entry.text,`${q}.text`);const kind=entry.kind??"support";
    if(kind!=="support"&&kind!=="against"&&kind!=="missing")fail(`${q}.kind`,"expected support, against or missing");
    if(seen.has(entry.text))fail(q,"duplicate evidence text");seen.add(entry.text);return {text:entry.text,kind};
  });
}
type CaptureState = { id: string; clip: string; kit?: number; duration: number; size: [number, number]; marks: { name: string; t: number; target?: { rect: [number, number, number, number]; text?: string } }[] };
// Stamped by kit/capture.ts on every state it records; bump both together when a capture defect makes old clips wrong.
// 2 = settle wait before act, frame-clock trim, tail gate. Older clips can open mid-fade, run ~0.15 s late and end in teardown frames.
// 3 = action marks restamped on the first decoded frame showing the action; kit-2 marks were DOM event times, up to ~2 frames off.
// 4 = action marks restamped on the ripple's own color; kit-3 marks could land on an earlier hover or page change (17 frames late after retime).
const CAPTURE_KIT = 4;
function captureState(root: string, clip: unknown, p: string): CaptureState {
  id(clip, `${p}.clip`);
  const fix = `run create-video capture --only ${clip}`;
  let manifest: Input;
  try { manifest = object(JSON.parse(readFileSync(join(root, "capture/manifest.json"), "utf8")), "capture/manifest.json"); }
  catch { return fail(p, `missing or invalid capture/manifest.json; ${fix}`); }
  if (manifest.version !== 1 || !Array.isArray(manifest.states)) fail(p, `expected capture manifest version 1 with states; ${fix}`);
  const matches = (manifest.states as unknown[]).filter(s => s && typeof s === "object" && "id" in s && s.id === clip);
  if (matches.length !== 1) fail(p, `capture state ${clip} is missing or duplicated; ${fix}`);
  const state = matches[0] as CaptureState;
  if (typeof state.clip !== "string" || !/^capture\/clips\/[a-z][a-z0-9_-]*\.mp4$/.test(state.clip)) fail(p, `invalid clip path for ${clip}; ${fix}`);
  if (state.kit !== CAPTURE_KIT) fail(p, `capture state ${clip} was recorded by an older capture kit (${state.kit ?? "unstamped"}; compose needs ${CAPTURE_KIT}: settled first frame, frame-clock trim, checked tail, action marks on the click ripple); run create-video kit refresh, then ${fix}`);
  try {
    const path = realpathSync(resolve(root, state.clip)), rel = relative(realpathSync(root), path);
    if (rel === ".." || rel.startsWith("../") || !statSync(path).isFile()) fail(p, `clip escapes project or is not a file; ${fix}`);
  } catch { fail(p, `missing clip ${state.clip}; ${fix}`); }
  number(state.duration, `${p}.capture.duration`, Number.MIN_VALUE);
  const size = array(state.size, `${p}.capture.size`, 2, 2);
  size.forEach(v => number(v, `${p}.capture.size`, 1));
  const names = new Set();
  array(state.marks, `${p}.capture.marks`, 0).forEach((value, i) => {
    const mark = object(value, `${p}.capture.marks[${i}]`);
    text(mark.name, `${p}.capture.marks[${i}].name`);
    if (names.has(mark.name)) fail(p, `duplicate captured mark ${mark.name}`);
    names.add(mark.name); number(mark.t, `${p}.capture.marks[${i}].t`);
    if (mark.t > state.duration) fail(p, `captured mark ${mark.name} is outside the clip`);
    if (mark.target !== undefined) {
      const target = object(mark.target, `${p}.capture.target`), rect = array(target.rect, `${p}.capture.rect`, 4, 4);
      rect.forEach(v => number(v, `${p}.capture.rect`));
      if ((rect[2] as number) <= 0 || (rect[3] as number) <= 0 || (rect[0] as number) + (rect[2] as number) > state.size[0] + 1 || (rect[1] as number) + (rect[3] as number) > state.size[1] + 1) fail(p, `captured target rect of mark ${mark.name} [${rect.join(",")}] is outside the ${state.size[0]}x${state.size[1]} clip; recapture with h.move(locator) before h.mark`);
      if (target.text !== undefined && typeof target.text !== "string") fail(p, "captured target text must be text");
    }
  });
  return state;
}
/** The PNG header owns source geometry; never infer dimensions from authored callouts. */
function besideSize(root: string, value: unknown, p: string): [number, number] {
  if (typeof value !== "string" || !/^(?:sources|capture\/stills)\/[a-z][a-z0-9_-]*\.png$/.test(value)) fail(p, "expected sources/<name>.png or capture/stills/<id>.png");
  let bytes: Buffer;
  try {
    const file = realpathSync(resolve(root, value)), rel = relative(realpathSync(root), file);
    if (rel === ".." || rel.startsWith("../") || !statSync(file).isFile()) fail(p, "source image escapes project through a symlink or is not a file");
    bytes = readFileSync(file);
  } catch (error) {
    if (error instanceof VideoError) throw error;
    return fail(p, "source PNG is missing or unreadable");
  }
  if (bytes.length < 33 || !bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])) || bytes.readUInt32BE(8) !== 13 || bytes.toString("ascii", 12, 16) !== "IHDR") fail(p, "expected a PNG with an IHDR dimension header");
  const size: [number, number] = [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
  if (!size[0] || !size[1] || size.some(n => n > 0x7fffffff)) fail(p, "PNG dimensions must be positive");
  return size;
}
async function renderScreen(root: string, state: CaptureState, segments: ScreenSegment[], window: number, beat: string, index: number) {
  const bytes = await readFile(join(root, state.clip)), key = hash(JSON.stringify([hash(bytes), segments, "screen-h264-30-v1"]));
  // HyperFrames' render server refuses dot paths (a .cache/ clip 404s and renders blank), so retimed clips live in screen/.
  const src = `screen/${beat}-${index}-${key}.mp4`, output = join(root, src);
  if (!existsSync(output)) {
    await mkdir(join(root, "screen"), { recursive: true });
    const filters = [`[0:v]split=${segments.length}${segments.map((_, i) => `[in${i}]`).join("")}`];
    segments.forEach((s, i) => {
      // A zero-length action is a still hold, not an empty trim.
      const length = (s.to - s.from) / s.speed + s.holdBefore + s.holdAfter;
      const from = Math.min(s.from, Math.max(0, state.duration - 1 / 30)), to = s.to > s.from ? s.to : from + 1 / 30;
      filters.push(`[in${i}]trim=start=${from}:end=${to},setpts=(PTS-STARTPTS)/${s.speed},fps=30,tpad=start_mode=clone:start_duration=${s.holdBefore}:stop_mode=clone:stop_duration=${s.holdAfter + 1 / 30},trim=duration=${length},setpts=PTS-STARTPTS[s${i}]`);
    });
    filters.push(`${segments.map((_, i) => `[s${i}]`).join("")}concat=n=${segments.length}:v=1:a=0,trim=duration=${window},format=yuv420p[out]`);
    const temporary = `${output}.${process.pid}.tmp.mp4`;
    const proc = Bun.spawn(["ffmpeg", "-nostdin", "-v", "error", "-y", "-i", join(root, state.clip), "-filter_complex", filters.join(";"), "-map", "[out]", "-an", "-r", "30", "-c:v", "libx264", "-crf", "17", "-pix_fmt", "yuv420p", "-movflags", "+faststart", temporary], { stdout: "ignore", stderr: "pipe" });
    const stderr = await new Response(proc.stderr).text();
    if (await proc.exited) { await unlink(temporary).catch(() => {}); throw new VideoError("SCREEN_RETIME", `${beat} shot ${index}: ffmpeg retime failed: ${stderr}`); }
    await rename(temporary, output);
  }
  return src;
}
const props: Record<string, string[]> = {
  title: ["subtitle", "hero"], entities: ["items", "links", "arrange"], pipeline: ["steps", "from"], board: ["options", "highlights", "recap"],
  stat: ["value", "label", "qualifier"], bars: ["rows", "max", "unit", "ticks", "target", "subtitle"], code: ["caption", "lines", "highlight"],
  conflict: ["first", "second", "label"], ranked: ["items", "cutoff", "outside", "notes"], regions: ["outer", "inner", "member"], compare: ["left", "right", "verdict"], custom: ["file"],
  screen: ["clip", "step", "sync", "callouts", "zoom", "tone", "beside"], mistakes: ["items"], checklist: ["items"],
};
/** Lists share identity only within the same layout and ordered slots. */
export function composeLists(m: ComposeManifest) {
  const seen=new Set<string>(), lists:{shot:Shot;path:string;name:string;rows:Input[];reused:boolean}[]=[];
  for(const beat of m.beats)for(const [i,shot] of beat.shots.entries())for(const name of ["items","steps","options","rows","lines","notes"]){
    const rows=shot[name];if(!Array.isArray(rows))continue;
    const identities=rows.map(row=>row.id??row.label??row.text??row.name??(row.mistake===undefined?undefined:JSON.stringify([row.mistake,row.fix]))),key=JSON.stringify([shot.layout,name,identities]);
    const reusable=identities.every(value=>typeof value==="string");
    lists.push({shot,path:`beats.${beat.id}.shots[${i}].${name}`,name,rows,reused:reusable&&seen.has(key)});
    if(reusable)seen.add(key);
  }
  return lists;
}
/** Board option ids whose identical rule text was highlighted (explained) in an earlier board shot. */
export function explainedRules(m: ComposeManifest) {
  const explained=new Set<string>(),byShot=new Map<Shot,string[]>();
  for(const beat of m.beats)for(const shot of beat.shots){
    if(shot.layout!=="board"||!Array.isArray(shot.options))continue;
    const options=shot.options as Input[],key=(o:Input)=>JSON.stringify([o.id,o.rule]);
    byShot.set(shot,options.filter(o=>o.rule!==undefined&&explained.has(key(o))).map(o=>o.id as string));
    for(const h of (shot.highlights??[]) as Input[]){const o=options.find(o=>o.id===h.option);if(o?.rule!==undefined)explained.add(key(o));}
  }
  return byShot;
}
export function validateCompose(value: unknown, root = process.cwd()): ComposeManifest {
  const m = validateManifest(value) as ComposeManifest;
  if (!m.chapters.length || !m.beats.length) fail("video.json", "compose requires chapters and beats");
  m.chapters.forEach((chapter, i) => {
    if (chapter.nav !== undefined) { text(chapter.nav, `chapters[${i}].nav`); validateVisualCopy(chapter.nav, `chapters[${i}].nav`); }
  });
  const cast = m.cast ?? {};
  if (m.cast !== undefined) object(m.cast, "cast");
  object(cast, "cast");
  for (const [key, member] of Object.entries(cast)) {
    validateVisualCopy(member, `cast.${key}`);
    id(key, `cast.${key}`);
    // The case-file header fits one name and one label line; a detail line never fits.
    if (Object.hasOwn(object(member, `cast.${key}`), "detail")) fail(`cast.${key}.detail`, "case files show only name and label; move this fact into evidence");
    keys(member, `cast.${key}`, ["name", "label", "status", "evidence"]); text(member.name, `cast.${key}.name`);
    if (member.label !== undefined) text(member.label, `cast.${key}.label`);
    if(member.status!==undefined)status(member.status,`cast.${key}.status`);if(member.evidence!==undefined)evidence(member.evidence,`cast.${key}.evidence`);
  }
  if(Object.keys(cast).length && (typeof m.subject!=="string"||!Object.hasOwn(cast,m.subject)))fail("subject","required when cast exists; name the subject cast ID");
  if(!Object.keys(cast).length&&m.subject!==undefined)fail("subject","subject must name a declared cast member");
  const chapterTitles = new Map<string, string>();
  m.beats.forEach(b => {
    const base = `beats.${b.id}.shots`;
    array(b.shots, base).forEach((value, index) => {
      const p = `${base}[${index}]`, s = object(value, p);
      validateVisualCopy(s, p);
      if (typeof s.layout !== "string" || !Object.hasOwn(props, s.layout)) fail(`${p}.layout`, `expected ${Object.keys(props).join(" | ")}`);
      keys(s, p, ["layout", "title", "cast", "at","hypothetical","castUpdate", ...props[s.layout]!]);
      if (s.title !== undefined) { text(s.title, `${p}.title`); chapterTitles.set(b.chapter, s.title); }
      if(s.hypothetical!==undefined)text(s.hypothetical,`${p}.hypothetical`);
      cue(s.at, `${p}.at`, b.narration);
      if (index === 0 && s.at && Object.keys(s.at).length) fail(`${p}.at`, "first shot must start at the beat start; omit at");
      const castIds = s.cast === undefined ? [] : array(s.cast, `${p}.cast`, 0, 3);
      if (new Set(castIds).size !== castIds.length) fail(`${p}.cast`, "duplicate cast member");
      castIds.forEach(c => { if (typeof c !== "string" || !Object.hasOwn(cast, c)) fail(`${p}.cast`, `unknown cast member ${c}`); });
      const secondary=castIds.filter(id=>id!==m.subject);
      if(secondary.length>1)fail(`${p}.cast`,"one secondary case file fits beside the subject; split the shot");
      if(s.layout==="board"&&secondary.length)fail(`${p}.cast`,"board cannot share space with a secondary case file; use a hypothetical banner instead");
      if(s.castUpdate!==undefined)array(s.castUpdate,`${p}.castUpdate`,0).forEach((value,i)=>{
        const q=`${p}.castUpdate[${i}]`,u=keys(value,q,["cast","at","status","add","remove","reset"]);
        if(typeof u.cast!=="string"||!Object.hasOwn(cast,u.cast))fail(`${q}.cast`,"unknown cast member");
        if(u.cast!==m.subject&&!castIds.includes(u.cast))fail(`${q}.cast`,"secondary case updates require that member in shot.cast");
        if(s.hypothetical!==undefined&&u.cast===m.subject)fail(`${q}.cast`,"a hypothetical cannot change the subject case file; update a secondary cast member instead");
        if(u.at===undefined)fail(`${q}.at`,"cast update requires a cue");cue(u.at,`${q}.at`,b.narration);
        if(u.status!==undefined)status(u.status,`${q}.status`);if(u.add!==undefined)evidence(u.add,`${q}.add`);
        if(u.remove!==undefined){const items=array(u.remove,`${q}.remove`,0,6);items.forEach(t=>text(t,`${q}.remove`));if(new Set(items).size!==items.length)fail(`${q}.remove`,"duplicate evidence text");}
        if(u.reset!==undefined&&typeof u.reset!=="boolean")fail(`${q}.reset`,"expected boolean");
        if(u.status===undefined&&u.add===undefined&&u.remove===undefined&&u.reset!==true)fail(q,"cast update needs status, add, remove or reset");
      });
      const rows = (name: string, allowed: string[], max = Infinity) => array(s[name], `${p}.${name}`, 1, max).map((r, i) => { const q = `${p}.${name}[${i}]`, row = keys(r, q, allowed); cue(row.at, `${q}.at`, b.narration); return row; });
      const optionalText = (o: Input, names: string[], q: string) => names.forEach(k => { if (o[k] !== undefined) text(o[k], `${q}.${k}`); });
      const nameDetail = (o: unknown, q: string) => { const row = keys(o, q, ["name", "detail"]); text(row.name, `${q}.name`); optionalText(row, ["detail"], q); };
      switch (s.layout) {
        case "screen": {
          const state = captureState(root, s.clip, p);
          if (s.step !== undefined) { const step = keys(s.step, `${p}.step`, ["n", "of"]); number(step.n, `${p}.step.n`, 1); number(step.of, `${p}.step.of`, 1); if (!Number.isInteger(step.n) || !Number.isInteger(step.of) || step.n > step.of) fail(`${p}.step`, "expected integer 1 <= n <= of"); }
          if (s.step !== undefined && !chapterTitles.has(b.chapter)) fail(`${p}.title`, "a numbered step needs an explicit or inherited chapter heading; add the step's action as title");
          if (s.tone !== undefined && s.tone !== "mistake" && s.tone !== "correct") fail(`${p}.tone`, "expected mistake or correct");
          const order = (c: Cue) => c.sentence === undefined ? (c.edge === "end" ? b.narration.length * 2 : -1) : c.sentence * 2 + (c.phrase === undefined ? (c.edge === "end" ? 1 : 0) : b.narration[c.sentence]!.indexOf(c.phrase) / b.narration[c.sentence]!.length);
          const calloutEnd = (entry: Input, q: string) => {
            if (entry.until === undefined) return;
            cue(entry.until, `${q}.until`, b.narration);
            if (order(entry.until as Cue) <= order(entry.at as Cue)) fail(`${q}.until`, "must follow the callout's at cue");
          };
          if (s.beside !== undefined) {
            const beside = keys(s.beside, `${p}.beside`, ["image", "title", "callouts"]), size = besideSize(root, beside.image, `${p}.beside.image`);
            optionalText(beside, ["title"], `${p}.beside`);
            if (beside.callouts !== undefined) array(beside.callouts, `${p}.beside.callouts`, 0).forEach((value, i) => {
              const q = `${p}.beside.callouts[${i}]`, callout = keys(value, q, ["rect", "at", "until"]), rect = array(callout.rect, `${q}.rect`, 4, 4) as number[];
              rect.forEach(v => number(v, `${q}.rect`));
              if (rect[2]! <= 0 || rect[3]! <= 0 || rect[0]! + rect[2]! > size[0] || rect[1]! + rect[3]! > size[1]) fail(`${q}.rect`, "callout is outside the source PNG bounds");
              if (callout.at === undefined) fail(`${q}.at`, "requires a narration cue");
              cue(callout.at, `${q}.at`, b.narration);
              calloutEnd(callout, q);
            });
          }
          for (const name of ["sync", "callouts", "zoom"]) if (s[name] !== undefined) {
            let previous = -Infinity;
            array(s[name], `${p}.${name}`, 0).forEach((value, i) => {
              const q = `${p}.${name}[${i}]`, entry = keys(value, q, name === "zoom" ? ["mark", "at", "scale"] : name === "callouts" ? ["mark", "at", "until"] : ["mark", "at"]);
              if (entry.at === undefined) fail(`${q}.at`, "requires a narration cue"); cue(entry.at, `${q}.at`, b.narration);
              if (name === "callouts") calloutEnd(entry, q);
              if (name === "zoom") number(entry.scale, `${q}.scale`, 1);
              const reset = name === "zoom" && entry.scale === 1 && entry.mark === undefined;
              if (!reset) {
                const mark = state.marks.find(m => m.name === entry.mark);
                if (!mark) return fail(`${q}.mark`, `unknown captured mark ${entry.mark}`);
                if (name !== "sync" && !mark.target) fail(`${q}.mark`, "mark has no captured target rect; recapture the action");
              }
              const at = order(entry.at as Cue);
              if (at < previous || (name === "sync" && at === previous)) fail(`${q}.at`, `${name} cues must be ${name === "sync" ? "strictly increasing" : "in narration order"}`);
              previous = at;
            });
          }
          break;
        }
        case "mistakes":
        case "checklist": {
          const items = rows("items", s.layout === "mistakes" ? ["id", "mistake", "fix", "at"] : ["id", "text", "at"], s.layout === "checklist" ? 7 : Infinity);
          const seen = new Set();
          items.forEach((item, i) => {
            const q = `${p}.items[${i}]`;
            if (item.id !== undefined) { id(item.id, `${q}.id`); if (seen.has(item.id)) fail(`${q}.id`, "duplicate id"); seen.add(item.id); }
            for (const name of s.layout === "mistakes" ? ["mistake", "fix"] : ["text"]) text(item[name], `${q}.${name}`);
          });
          break;
        }
        case "title": text(s.title, `${p}.title`); optionalText(s, ["subtitle"], p); if (s.hero !== undefined && typeof s.hero !== "boolean") fail(`${p}.hero`, "expected boolean"); break;
        case "entities": {
          const items = rows("items", ["id", "name", "label", "detail", "status", "at", "struck"], 6); unique(items, `${p}.items`);
          items.forEach((r, i) => { text(r.name, `${p}.items[${i}].name`); optionalText(r, ["label", "detail", "status"], p); if (r.struck !== undefined && typeof r.struck !== "boolean") fail(p, "struck must be boolean"); });
          if (s.arrange !== undefined && s.arrange !== "row" && s.arrange !== "column" && s.arrange !== "grid") fail(`${p}.arrange`, "expected row, column or grid");
          if (s.arrange === "column" && items.length > 3) fail(`${p}.items`, "a column fits at most three cards; split into two shots");
          const ids = new Set([...items.map(r => r.id), ...castIds,...(m.subject?[m.subject]:[])]);
          if(items.some(item=>item.id===m.subject||castIds.includes(item.id)))fail(`${p}.items`,"item IDs must differ from visible cast IDs");
          if (s.links !== undefined) array(s.links, `${p}.links`, 0).forEach((value, i) => { const q = `${p}.links[${i}]`, l = keys(value, q, ["from", "to", "label", "at"]); cue(l.at, `${q}.at`, b.narration); optionalText(l, ["label"], q); if (!ids.has(l.from) || !ids.has(l.to) || l.from === l.to) fail(q, "links need distinct existing item/cast ids"); }); break;
        }
        case "pipeline": { const steps = rows("steps", ["id", "name", "detail", "at"]); if (steps.length + new Set([...castIds,...(m.subject?[m.subject]:[])]).size > 5) fail(`${p}.steps`, "pipeline allows at most five nodes including cast; split into two shots"); unique(steps, `${p}.steps`); steps.forEach(r => { text(r.name, `${p}.steps.name`); optionalText(r, ["detail"], p); }); if (s.from !== undefined && !castIds.includes(s.from) && s.from!==m.subject) fail(`${p}.from`, "from must be listed in shot.cast or name the subject"); break; }
        case "board": {
          const options = rows("options", ["id", "label", "code", "rule", "at"], 5); unique(options, `${p}.options`); options.forEach(r => { text(r.label, `${p}.options.label`); optionalText(r, ["code", "rule"], p); if (/^[a-z]+_[a-z_]+$/.test(r.label)) fail(p, "option needs a plain-language label before its code"); });
          array(s.highlights, `${p}.highlights`, 0).forEach((value, i) => { const q = `${p}.highlights[${i}]`, h = keys(value, q, ["option", "at"]); if (!options.some(r => r.id === h.option)) fail(`${q}.option`, "unknown board option"); if (!h.at) fail(`${q}.at`, "highlight requires a cue"); cue(h.at, `${q}.at`, b.narration); }); cue(s.recap, `${p}.recap`, b.narration); break;
        }
        case "stat": text(s.value, `${p}.value`); text(s.label, `${p}.label`); text(s.qualifier, `${p}.qualifier`); if (/\.(?:md|json|csv|html|txt)\b|:\d+(?:-\d+)?/.test(s.qualifier)) fail(`${p}.qualifier`, "use plain words, not a source filename or line reference"); break;
        case "bars": {
          number(s.max, `${p}.max`, Number.MIN_VALUE); text(s.unit, `${p}.unit`); optionalText(s, ["subtitle"], p);
          const maximum = s.max;
          rows("rows", ["label", "value", "display", "at"], 4).forEach(r => { text(r.label, `${p}.rows.label`); number(r.value, `${p}.rows.value`); if (r.value > maximum) fail(p, "bar exceeds max"); optionalText(r, ["display"], p); });
          const ticks = rows("ticks", ["value", "label"]); let previousTick = -1;
          ticks.forEach(r => { number(r.value, `${p}.ticks.value`); text(r.label, `${p}.ticks.label`); if (r.value <= previousTick || r.value > maximum) fail(`${p}.ticks`, "ticks must increase from zero to max"); previousTick = r.value; }); if (ticks.length < 2 || ticks[0]!.value !== 0 || ticks.at(-1)!.value !== maximum) fail(`${p}.ticks`, "ticks must run from zero to max");
          if (s.target !== undefined) { const target = keys(s.target, `${p}.target`, ["value", "label"]); number(target.value, `${p}.target.value`); text(target.label, `${p}.target.label`); if (target.value > maximum) fail(p, "target exceeds max"); } break;
        }
        case "code": { text(s.caption, `${p}.caption`); const lines = rows("lines", ["text", "at"], 10); lines.forEach(r => text(r.text, `${p}.lines.text`)); if (s.highlight !== undefined) { const h = keys(s.highlight, `${p}.highlight`, ["line", "at"]); if (typeof h.line !== "number" || !Number.isInteger(h.line) || h.line < 0 || h.line >= lines.length) fail(`${p}.highlight.line`, "line index is outside lines"); if (!h.at) fail(`${p}.highlight.at`, "highlight requires a cue"); cue(h.at, `${p}.highlight.at`, b.narration); } break; }
        case "conflict": nameDetail(s.first, `${p}.first`); nameDetail(s.second, `${p}.second`); text(s.label, `${p}.label`); break;
        case "ranked": { const items = rows("items", ["id", "name", "at"], 7); unique(items, `${p}.items`); items.forEach(r => text(r.name, `${p}.items.name`)); if (s.cutoff !== 5) fail(`${p}.cutoff`, "v1 cutoff must be 5"); if (s.outside) { const outside = keys(s.outside, `${p}.outside`, ["name", "at"]); text(outside.name, `${p}.outside.name`); cue(outside.at, `${p}.outside.at`, b.narration); } if (s.notes) rows("notes", ["title", "text", "at"], 2).forEach(r => { text(r.title, `${p}.notes.title`); text(r.text, `${p}.notes.text`); }); break; }
        case "regions": for (const k of ["outer", "inner"]) { const region = keys(s[k], `${p}.${k}`, ["name", "label"]); text(region.name, `${p}.${k}.name`); optionalText(region, ["label"], `${p}.${k}`); } if (!castIds.includes(s.member)) fail(`${p}.member`, "member must be listed in shot.cast"); break;
        case "compare": for (const k of ["left", "right"]) { const side = keys(s[k], `${p}.${k}`, ["title", "lines"]); text(side.title, `${p}.${k}.title`); array(side.lines, `${p}.${k}.lines`, 1, 6).forEach(t => text(t, `${p}.${k}.lines`)); } optionalText(s, ["verdict"], p); break;
        case "custom": if (typeof s.file !== "string" || !/^custom\/[a-z][a-z0-9_-]*\.html$/.test(s.file)) fail(`${p}.file`, "expected custom/<beat>-<n>.html within the project"); break;
      }
    });
  });
  const order=(c:Cue|undefined,narration:string[])=>c?.sentence===undefined?(c?.edge==="end"?narration.length*2:-1):c.sentence*2+(c.phrase===undefined?(c.edge==="end"?1:0):narration[c.sentence]!.indexOf(c.phrase)/narration[c.sentence]!.length);
  for(const list of composeLists(m)){
    if(!list.reused&&list.rows.length>1)list.rows.forEach((row,i)=>{if(row.at===undefined)fail(`${list.path}[${i}].at`,"lists with 2+ rows require a narration cue on every row");});
    if(list.name==="options"&&!list.reused){
      const narration=m.beats.find(b=>list.path.startsWith(`beats.${b.id}.`))!.narration;
      (list.shot.highlights as Input[]).forEach((h,i)=>{const option=list.rows.find(row=>row.id===h.option)!;if(order(h.at as Cue,narration)<order((option.at??list.shot.at) as Cue|undefined,narration))fail(`${list.path.replace(/\.options$/,".highlights")}[${i}].at`,"highlight cannot precede its option's reveal cue");});
    }
  }
  return m;
}
const json = (v: unknown) => JSON.stringify(v).replaceAll("<", "\\u003c");
const generatedMarker = "<!-- generated by create-video compose; edit video.json -->", generatedHeader = Buffer.from(generatedMarker);
/** Script gates deliberately require no captured assets; compose adds their producer validation. */
export function validateScript(value: unknown, timeline?: Timeline): ComposeManifest {
  const m = validateManifest(value) as ComposeManifest;
  if (!m.chapters.length || !m.beats.length) fail("video.json", "script requires chapters and beats");
  if (m.cast !== undefined) validateVisualCopy(m.cast, "cast");
  for (const b of m.beats) array(b.shots, `beats.${b.id}.shots`).forEach((value, i) => {
    const path = `beats.${b.id}.shots[${i}]`, s = object(value, path);
    if (typeof s.layout !== "string" || !Object.hasOwn(props, s.layout)) fail(`${path}.layout`, "expected a known layout");
    validateVisualCopy(s, path);
    cue(s.at, `${path}.at`, b.narration);
    if (i === 0 && s.at && Object.keys(s.at).length) fail(`${path}.at`, "first shot must start at the beat start; omit at");
  });
  const howTo = m.beats.some(b => b.shots.some(isHowToShot));
  const howToFix = (path: string, rule: string, fix: string): never => fail(path, `${fix}. See skills/create-video/references/howto-best-practices.md (${rule})`);
  if (howTo) {
    if (m.beats[0]!.shots[0]!.layout === "title") howToFix("beats." + m.beats[0]!.id + ".shots[0]", "R1", "remove the standalone opening title card; show the real app screen immediately and overlay its title");
    let oriented = false, mistakes = false, checklist = false;
    for (const b of m.beats) for (const [i, s] of b.shots.entries()) {
      if (isHowToShot(s) && !oriented) howToFix(`beats.${b.id}.shots[${i}]`, "R4", "add an orientation screen shot before the first numbered step: omit step and sync, and cue 2-4 page-region callouts");
      if (s.layout === "screen" && s.step === undefined && (s.sync === undefined || Array.isArray(s.sync) && s.sync.length === 0) && Array.isArray(s.callouts) && s.callouts.length >= 2 && s.callouts.length <= 4) oriented = true;
      if (s.layout === "mistakes") mistakes = true;
      if (s.layout === "checklist") checklist = true;
    }
    if (!mistakes || !checklist) howToFix("video.json", "R8", `add ${[!mistakes && "a mistakes shot with mistake/recovery pairs", !checklist && "a checklist shot for the final recap"].filter(Boolean).join(" and ")}`);
  }
  if (timeline) {
    if (!Array.isArray(timeline.beats)) fail("timeline.json", "expected measured beats; rerun narrate");
    let opening = true, openingStart: number | undefined, firstScreen = true;
    for (const b of m.beats) {
      const measured = timeline.beats.find(row => row.id === b.id && row.chapter === b.chapter);
      if (!measured || !Number.isFinite(measured.start) || measured.start < 0 || !Number.isFinite(measured.duration) || measured.duration <= 0 || !Array.isArray(measured.sentences) || measured.sentences.length !== b.narration.length || measured.sentences.some((s, i) => !s || s.text !== b.narration[i] || !Number.isFinite(s.start) || !Number.isFinite(s.end) || s.end <= s.start || s.start < measured.start || s.end > measured.start + measured.duration)) fail(`timeline.${b.id}`, "missing or stale narration timing; rerun narrate");
      let previous = measured.start;
      for (const [i, s] of b.shots.entries()) {
        const start = cueTime(s.at, measured), end = i + 1 < b.shots.length ? cueTime(b.shots[i + 1]!.at, measured) : measured.start + measured.duration;
        if (start < previous || end <= start || end > measured.start + measured.duration) fail(`beats.${b.id}.shots[${i}].at`, "shots must have increasing cues within the beat");
        if (howTo && firstScreen && s.layout === "screen") {
          if (start > 3) howToFix(`beats.${b.id}.shots[${i}]`, "R1", `first real app screen starts at ${Number(start.toFixed(3))} s; move it to at most 3 s of measured time and let the title overlay it`);
          firstScreen = false;
        }
        if (opening) {
          if (s.layout !== "title") opening = false;
          else {
            openingStart ??= start;
            const hold = end - openingStart;
            if (hold > MAX_OPENING_TITLE_SECONDS) fail(`beats.${b.id}.shots[${i}]`, `title holds ${Number(hold.toFixed(3))} s; show the subject (real page, diagram) by ${MAX_OPENING_TITLE_SECONDS} s and let narration explain over it`);
          }
        }
        previous = start;
      }
    }
  }
  return m;
}
export async function compose(root: string) {
  const m = validateCompose(validateScript(JSON.parse(await readFile(join(root, "video.json"), "utf8"))), root);
  let timeline: Timeline;
  try { timeline = JSON.parse(await readFile(join(root, "timeline.json"), "utf8")); } catch { throw new VideoError("INVALID_TIMELINE", "compose requires measured timeline.json; run create-video narrate first"); }
  validateScript(m, timeline);
  if (!timeline || !Array.isArray(timeline.chapters) || !Array.isArray(timeline.beats)) fail("timeline.json", "expected measured chapters and beats");
  const chapters = new Map<string, string>();
  const states:Record<string,CaseState>=Object.fromEntries(Object.entries(m.cast??{}).map(([id,c])=>[id,{...(c.status?{status:{...c.status}}:{}),evidence:evidence(c.evidence??[],`cast.${id}.evidence`)}]));
  const lists=composeLists(m),explained=explainedRules(m);
  let previousChapterEnd=-Infinity;
  for (const chapter of m.chapters) {
    const measuredChapter = timeline.chapters.find(c => c.id === chapter.id);
    if (!measuredChapter || !Number.isFinite(measuredChapter.start) || !Number.isFinite(measuredChapter.end) || measuredChapter.end <= measuredChapter.start) fail("timeline.json", `missing or invalid chapter ${chapter.id}; rerun narrate`);
    if(measuredChapter.start<previousChapterEnd-.001)fail("timeline.json","chapters must follow manifest order without overlap");previousChapterEnd=measuredChapter.end;
    const chapterCast=Object.fromEntries(Object.entries(m.cast??{}).map(([id,c])=>[id,{...c,status:states[id]!.status,evidence:structuredClone(states[id]!.evidence)}]));
    const shots: Shot[] = [];
    for (const b of m.beats.filter(b => b.chapter === chapter.id)) {
      const measured = timeline.beats.find(row => row.id === b.id && row.chapter === chapter.id);
      if (!measured || !Number.isFinite(measured.start) || !Number.isFinite(measured.duration) || measured.duration <= 0 || measured.start < measuredChapter.start || measured.start + measured.duration > measuredChapter.end + 0.001 || !Array.isArray(measured.sentences) || measured.sentences.length !== b.narration.length || measured.sentences.some((s, i) => !s || s.text !== b.narration[i] || !Number.isFinite(s.start) || !Number.isFinite(s.end) || s.end <= s.start || s.start < measured.start || s.end > measured.start + measured.duration)) fail(`timeline.${b.id}`, "missing or stale narration timing; rerun narrate");
      let previous = measured.start;
      for (const [i, s] of b.shots.entries()) {
        const start = cueTime(s.at, measured), end = i + 1 < b.shots.length ? cueTime(b.shots[i + 1]!.at, measured) : measured.start + measured.duration;
        if (start < previous || end <= start || end > measured.start + measured.duration) fail(`beats.${b.id}.shots[${i}].at`, "shots must have increasing cues within the beat");
        const checkCues = (v: unknown) => {
          if (!v || typeof v !== "object") return;
          if (Array.isArray(v)) { v.forEach(checkCues); return; }
          for (const [key, c] of Object.entries(v)) {
            if ((key === "at" || key === "recap" || key === "until") && c && typeof c === "object") {
              const t = cueTime(c as Cue, measured), p = `beats.${b.id}.shots[${i}].${key}`;
              if (key === "until") {
                if (t <= cueTime((v as Input).at as Cue, measured) || t > end) fail(p, "callout end cue must follow at and fall within its shot");
              } else if (t < start || t >= end) fail(p, "item cue must fall inside its shot");
            } else if (typeof c === "object") checkCues(c);
          }
        };
        checkCues(s);
        const group = s.layout === "pipeline" ? s.steps : s.layout === "board" ? s.highlights : s.layout === "code" ? s.lines : s.layout === "mistakes" || s.layout === "checklist" ? s.items : undefined;
        if (Array.isArray(group)) {
          let last = start;
          for (const item of group) { const t = item.at === undefined ? start : cueTime(item.at, measured); if (t < last) fail(`beats.${b.id}.shots[${i}]`, `${s.layout} item cues must be in narration order`); last = t; }
          if (s.recap && cueTime(s.recap as Cue, measured) < last) fail(`beats.${b.id}.shots[${i}].recap`, "recap must follow every highlight");
        }
        const shot: Shot = { ...s, beatId: b.id, shotPath:`beats.${b.id}.shots[${i}]`, reusedLists:lists.filter(list=>list.shot===s&&list.reused).map(list=>list.name), explainedRules:explained.get(s)??[] };
        let lastUpdate=start;
        shot.castEvents=(s.castUpdate??[]).map((u,j)=>{
          const q=`beats.${b.id}.shots[${i}].castUpdate[${j}]`,at=cueTime(u.at,measured);
          if(at<lastUpdate)fail(`${q}.at`,"cast updates must be in narration order");lastUpdate=at;
          const before=states[u.cast]!,next:CaseState=u.reset?{evidence:[]}:structuredClone(before);
          for(const text of u.remove??[]){const index=next.evidence.findIndex(item=>item.text===text);if(index<0)fail(`${q}.remove`,`evidence is not present: ${text}`);next.evidence.splice(index,1);}
          const added=evidence(u.add??[],`${q}.add`);
          for(const item of added){if(next.evidence.some(existing=>existing.text===item.text))fail(`${q}.add`,`evidence is already present: ${item.text}`);next.evidence.push(item);}
          if(next.evidence.length>6)fail(`${q}.add`,"case file holds at most six evidence items; remove or consolidate old evidence");
          if(u.status)next.status=status(u.status,`${q}.status`);
          if(s.layout==="board"&&u.status&&u.cast===m.subject&&(u.status.code===undefined||!(s.options as Input[]).some(o=>(o.code??o.id)===u.status!.code)))fail(`${q}.status`,"subject status must match a board option code");
          states[u.cast]=next;return {cast:u.cast,at:u.at,state:next,added:added.map(item=>item.text),statusChanged:!!u.status||!!u.reset};
        });
        if (s.layout === "screen") {
          const state = captureState(root, s.clip, `beats.${b.id}.shots[${i}]`);
          const sync = (s.sync ?? []) as { mark: string; at: Cue }[];
          const segments = screenRetime(state.duration, state.marks, sync.map(a => ({ mark: a.mark, at: cueTime(a.at, measured) - start })), end - start, `beat ${b.id}, shot ${i}`);
          shot.screen = { src: await renderScreen(root, state, segments, end - start, b.id, i), size: state.size, marks: state.marks, start: start - measuredChapter.start, duration: end - start, track: i + 1 };
          if (s.beside) shot.besideSize = besideSize(root, (s.beside as Input).image, `beats.${b.id}.shots[${i}].beside.image`);
        }
        if (s.layout === "custom") {
          const file = await realpath(resolve(root, s.file!));
          const rel = relative(await realpath(root), file);
          if (rel.startsWith("../") || rel === "..") fail(s.file!, "custom fragment escapes project through a symlink");
          const fragment = await readFile(file, "utf8");
          if (/<\/?template\b/i.test(fragment)) fail(s.file!, "provide a fragment, not an enclosing template");
          shot.fragment = fragment;
        }
        shots.push(shot); previous = start;
      }
    }
    // Like prepare.mjs's chapter hosts, media must exist before browser scripts:
    // HyperFrames collects timed videos statically for deterministic frame extraction.
    const media = shots.flatMap((shot, index) => {
      if (shot.layout !== "screen") return [];
      const screen = shot.screen as { src: string; start: number; duration: number };
      return [`<video id="${chapter.id}-shot-${index}-screen-video" src="${screen.src}" muted playsinline preload="auto" data-start="${screen.start}" data-duration="${screen.duration}" data-media-start="0" data-track-index="${index}" data-screen-clip="${shot.clip}"></video>`];
    }).join("\n");
    chapters.set(chapter.id, `${generatedMarker}\n<template>\n<style>#root{position:absolute;inset:0;background:var(--canvas)}#${chapter.id}-world{position:absolute;inset:0}</style>\n<div id="root" data-composition-id="${chapter.id}" data-width="1920" data-height="1080"><div id="${chapter.id}-world">${media}</div></div>\n<script>\nwindow.__timelines=window.__timelines||{};\nwindow.__timelines[${json(chapter.id)}]=VideoLayouts.renderChapter({chapterId:${json(chapter.id)},shots:${json(shots)},cast:${json(chapterCast)},subject:${json(m.subject??null)},parent:document.getElementById('${chapter.id}-world')});\n</script>\n</template>\n`);
  }
  // Validate every chapter before touching any authored section.
  await mkdir(join(root, "sections"), { recursive: true });
  const stale: string[] = [];
  let starter: Buffer | undefined;
  for (const name of await readdir(join(root, "sections"))) {
    if (!name.endsWith(".html") || chapters.has(name.slice(0, -5))) continue;
    const file = join(root, "sections", name), source = await readFile(file);
    if (!source.subarray(0, generatedHeader.length).equals(generatedHeader)) {
      starter ??= await readFile(join(import.meta.dir, "templates/project/sections/intro.html"));
      if (!source.equals(starter)) fail(`sections/${name}`, "not a current chapter or an untouched starter/generated section; move hand-written HTML into custom/ and reference it with a custom shot before composing");
    }
    stale.push(file);
  }
  let changed = 0;
  for (const [id, source] of chapters) { const file = join(root, "sections", `${id}.html`); let old = ""; try { old = await readFile(file, "utf8"); } catch (e) { if (!(e instanceof Error && "code" in e && e.code === "ENOENT")) throw e; } if (old !== source) { await writeFile(file, source); changed++; } }
  for (const file of stale) { await unlink(file); changed++; }
  return { chapters: chapters.size, shots: m.beats.reduce((n, b) => n + b.shots.length, 0), changed };
}
