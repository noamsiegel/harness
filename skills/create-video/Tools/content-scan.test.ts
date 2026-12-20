import { expect, test } from "bun:test";
import { audioFindings, frameScanner, scanLimits } from "./content-scan.ts";

const { width, height, contentRows } = scanLimits;
/** A light canvas with a gray card whose left edge moves with `x`, under a constant chapter bar. */
function frame(x: number, fill?: number) {
  const pixels = new Uint8Array(width * height).fill(fill ?? 246);
  if (fill !== undefined) return pixels;
  for (let row = 10; row < 40; row++) pixels.fill(120, row * width + x, row * width + x + 30);
  for (let row = contentRows + 2; row < contentRows + 4; row++) pixels.fill(200, row * width + 8, row * width + 120);
  return pixels;
}
const blankCanvas = () => { const pixels = frame(0, 246); for (let row = contentRows + 2; row < contentRows + 4; row++) pixels.fill(200, row * width + 8, row * width + 120); return pixels; };
const scan = (frames: Uint8Array[]) => { const scanner = frameScanner(); for (const f of frames) scanner.push(f); return scanner.finish(); };

test("smooth motion and a short canvas-only transition pass", () => {
  // Two pixels a frame keeps every step above the flash jump, so only the return ratio tells motion from a flash.
  const frames = [...Array.from({ length: 30 }, (_, i) => frame(2 * i)), ...Array.from({ length: 6 }, blankCanvas), ...Array.from({ length: 30 }, (_, i) => frame(60 - 2 * i))];
  expect(scan(frames)).toEqual({ frames: 66, findings: [] });
});

test("black frames, held blank content and a stray single frame are findings with their times", () => {
  const frames = [
    ...Array.from({ length: 10 }, () => frame(5)),
    frame(0, 0), frame(0, 0),
    ...Array.from({ length: 10 }, () => frame(5)),
    ...Array.from({ length: 15 }, blankCanvas),
    ...Array.from({ length: 5 }, () => frame(5)), frame(80), ...Array.from({ length: 5 }, () => frame(5)),
  ];
  const { findings } = scan(frames);
  expect(findings.map(f => [f.kind, Number(f.start.toFixed(3)), Number(f.end.toFixed(3))])).toEqual([
    ["black", 0.333, 0.4],
    ["blank", 0.733, 1.233],
    ["flash", 1.4, 1.433],
  ]);
  // One frame under the half-second minimum is a transition, not a blank chapter.
  expect(scan([...Array.from({ length: 14 }, blankCanvas), frame(5)]).findings).toEqual([]);
  // A long black run is one black finding, not also a blank one.
  expect(scan(Array.from({ length: 20 }, () => frame(0, 0))).findings.map(f => f.kind)).toEqual(["black"]);
});

test("silence and digital dropouts count only inside measured sentences", () => {
  const peaks = new Float32Array(400).fill(0.3); // 4 s of speech in 10 ms windows
  peaks.fill(0.001, 50, 110); // 0.6 s at -60 dBFS inside sentence one
  peaks.fill(0, 150, 153); // 30 ms of digital silence inside sentence one
  peaks.fill(0, 200, 260); // a 0.6 s hold between sentences
  peaks.fill(0, 330, 333); // 30 ms of digital silence inside sentence two
  peaks.fill(0, 394, 400); // only one window before the sentence's last 50 ms (its edge)
  const sentences = [{ start: 0, end: 2, text: "One." }, { start: 2.6, end: 4, text: "Two." }];
  expect(audioFindings(peaks, sentences).map(f => [f.kind, f.start, f.end])).toEqual([
    ["silence", 0.5, 1.1], ["dropout", 1.5, 1.53], ["dropout", 3.3, 3.33],
  ]);
  // Natural pauses: 0.3 s near -60 dBFS and a single quiet window never fail.
  const pauses = new Float32Array(200).fill(0.3); pauses.fill(0.001, 50, 80); pauses[120] = 0;
  expect(audioFindings(pauses, [{ start: 0, end: 2, text: "Pause, then speech." }])).toEqual([]);
  // A long digital silence is reported once, as silence.
  const gap = new Float32Array(200).fill(0.3); gap.fill(0, 50, 120);
  expect(audioFindings(gap, [{ start: 0, end: 2, text: "Gap." }]).map(f => f.kind)).toEqual(["silence"]);
});
