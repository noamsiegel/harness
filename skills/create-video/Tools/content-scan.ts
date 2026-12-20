/**
 * Whole-export content scan, ported from ffmpeg-skill `check.py --content`: black frames, blank
 * content, single-frame flashes, and silence or dropouts inside measured narration sentences.
 * No freeze check: held stills are intentional here. Thresholds were calibrated on two delivered
 * explainers (2026-12-19): blank content ran at most 0.2 s at chapter boundaries, smooth motion kept
 * |f[n+1]-f[n-1]| at 1.17x or more of the smaller step, and the longest silence inside a sentence was 0.3 s.
 */
import { VideoError } from "./video-logic.ts";

export const scanLimits = {
  width: 128, height: 72,
  // The chapter progress bar sits at y >= 982 of 1080; rows below 960 px are the content area.
  contentRows: 64,
  blankDeviation: 8, blankSeconds: 0.5,
  blackLevel: 26, blackShare: 0.98, // blackdetect pix_th=0.10 over the full luma range, picture_black_ratio_th=0.98
  // A light canvas keeps even a stray frame from another shot near 2.6 mean gray levels, so ffmpeg-skill's
  // 12-level jump would miss it; the return ratio (stray frame 0.03, smooth motion >= 1.17) does the work.
  flashJump: 1, flashReturn: 0.25,
  sampleRate: 16000, windowSeconds: 0.01,
  silenceDb: -50, silenceSeconds: 0.5, dropoutDb: -80, dropoutSeconds: 0.02, edgeSeconds: 0.05,
} as const;
export type ContentFinding = { kind: "black" | "blank" | "flash" | "silence" | "dropout"; start: number; end: number; detail: string };
type Interval = { start: number; end: number; text: string };

const meanDifference = (a: Uint8Array, b: Uint8Array) => {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i]! - b[i]!);
  return sum / a.length;
};

/** Feed 128x72 full-range gray frames in order; `finish` returns black runs, blank runs and flashes. */
export function frameScanner(fps = 30) {
  const { width, contentRows, blankDeviation, blankSeconds, blackLevel, blackShare, flashJump, flashReturn } = scanLimits;
  const findings: ContentFinding[] = [], runs = { black: -1, blank: -1 };
  let index = 0, before: Uint8Array | undefined, current: Uint8Array | undefined;
  const close = (kind: "black" | "blank", end: number) => {
    const start = runs[kind];
    if (start < 0) return;
    runs[kind] = -1;
    if (kind === "black" || (end - start) / fps >= blankSeconds) findings.push({ kind, start: start / fps, end: end / fps, detail: kind === "black" ? `${end - start} black frame(s)` : `content area empty for ${((end - start) / fps).toFixed(2)} s` });
  };
  return {
    push(frame: Uint8Array) {
      let dark = 0;
      for (const value of frame) if (value < blackLevel) dark++;
      const black = dark >= blackShare * frame.length;
      if (black) { if (runs.black < 0) runs.black = index; } else close("black", index);
      // Blank: the whole content area within a few gray levels (only the canvas remains); black is reported once, as black.
      let low = 255, high = 0;
      for (let i = 0; i < contentRows * width; i++) { low = Math.min(low, frame[i]!); high = Math.max(high, frame[i]!); }
      if (!black && high - low < blankDeviation) { if (runs.blank < 0) runs.blank = index; } else close("blank", index);
      if (before && current) {
        const into = meanDifference(current, before), out = meanDifference(frame, current), back = meanDifference(frame, before);
        if (into >= flashJump && out >= flashJump && back <= flashReturn * Math.min(into, out)) findings.push({ kind: "flash", start: (index - 1) / fps, end: index / fps, detail: `frame ${index - 1} differs from both neighbours by ${Math.min(into, out).toFixed(1)} levels` });
      }
      before = current; current = Uint8Array.from(frame); index++;
    },
    finish() {
      close("black", index); close("blank", index);
      return { frames: index, findings };
    },
  };
}

/** Peak level per 10 ms window inside each measured sentence: long silences and short digital dropouts. */
export function audioFindings(peaks: Float32Array, sentences: readonly Interval[]): ContentFinding[] {
  const { windowSeconds, silenceDb, silenceSeconds, dropoutDb, dropoutSeconds, edgeSeconds } = scanLimits;
  const findings: ContentFinding[] = [], perSecond = Math.round(1 / windowSeconds);
  const level = (i: number) => 20 * Math.log10(Math.max(peaks[i]!, 1e-12));
  for (const sentence of sentences) {
    const first = Math.ceil((sentence.start + edgeSeconds) / windowSeconds), last = Math.min(peaks.length, Math.floor((sentence.end - edgeSeconds) / windowSeconds));
    for (const [kind, db, seconds] of [["silence", silenceDb, silenceSeconds], ["dropout", dropoutDb, dropoutSeconds]] as const) {
      let start = -1;
      for (let i = first; i <= last; i++) {
        if (i < last && level(i) < db) { if (start < 0) start = i; continue; }
        if (start >= 0 && (i - start) / perSecond >= seconds - 1e-9) {
          const from = start / perSecond, to = i / perSecond;
          // A long silence is also digital zero; report it once.
          if (kind === "silence" || !findings.some(f => f.kind === "silence" && f.start <= from && f.end >= to)) findings.push({ kind, start: from, end: to, detail: `${(to - from).toFixed(2)} s below ${db} dBFS inside "${sentence.text.slice(0, 60)}"` });
        }
        start = -1;
      }
    }
  }
  return findings;
}

async function stream(command: string[], cwd: string, chunk: number, take: (bytes: Uint8Array) => void) {
  const child = Bun.spawn(command, { cwd, stdout: "pipe", stderr: "pipe" });
  const stderr = new Response(child.stderr).text();
  let pending = new Uint8Array(0);
  for await (const data of child.stdout) {
    const joined = new Uint8Array(pending.length + data.length);
    joined.set(pending); joined.set(data, pending.length);
    const whole = joined.length - joined.length % chunk;
    for (let at = 0; at < whole; at += chunk) take(joined.subarray(at, at + chunk));
    pending = joined.slice(whole);
  }
  const code = await child.exited;
  if (code !== 0) throw new VideoError("CONTENT_SCAN", `content scan could not decode the export: ${(await stderr).trim().slice(-300)}`, 1);
}

/** One video and one audio decode of the delivered file; never reads the render or the narration WAV. */
export async function scanExport(file: string, cwd: string, sentences: readonly Interval[]) {
  const { width, height, sampleRate, windowSeconds } = scanLimits, frames = frameScanner(), window = Math.round(sampleRate * windowSeconds), peaks: number[] = [];
  await Promise.all([
    stream(["ffmpeg", "-nostdin", "-v", "error", "-i", file, "-map", "0:v:0", "-vf", `scale=${width}:${height}:flags=area:out_range=full,format=gray`, "-f", "rawvideo", "-"], cwd, width * height, frame => frames.push(frame)),
    stream(["ffmpeg", "-nostdin", "-v", "error", "-i", file, "-map", "0:a:0", "-ac", "1", "-ar", String(sampleRate), "-f", "f32le", "-"], cwd, window * 4, bytes => {
      const samples = new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
      let peak = 0;
      for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
      peaks.push(peak);
    }),
  ]);
  const video = frames.finish(), findings = [...video.findings, ...audioFindings(Float32Array.from(peaks), sentences)].sort((a, b) => a.start - b.start);
  return { frames: video.frames, windows: peaks.length, findings, passed: findings.length === 0 };
}
