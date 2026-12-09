import { describe, expect, test } from "bun:test";
import { allowedRequest, assertCaptureReady, assertInClip, assertTailMatchesStill, privacyGate, rippleOnset, scrubToken, syncOffset, validateCapture, type CaptureConfig } from "./templates/project/kit/capture.ts";
import { parseArgs, validateManifest } from "./video-logic.ts";
import vm from "node:vm";

const config = (): CaptureConfig => ({ origin: "https://app.example", states: [{ id: "demo", path: "/demo", act: async () => {} }] });
const manifest = () => ({ id: "demo", title: "Demo", audience: "Reviewers", voice: "trevor", chapters: [], beats: [] });

describe("capture configuration", () => {
  test("accepts exact secure origins and local HTTP, with zoom and crop geometry", () => {
    expect(validateCapture(config()).crop).toEqual({ x: 0, y: 0, width: 1920, height: 784 });
    expect(validateCapture({ ...config(), origin: "http://127.0.0.1:1234", crop: { x: 40, y: 20, width: 1200, height: 600 } }).zoom).toBe(1.25);
    expect(validateCapture({ ...config(), origin: "http://localhost:1234" }).viewport.width).toBe(1920);
  });
  test("refuses credentials, remote HTTP, origin paths and cross-origin states", () => {
    for (const origin of ["http://app.example", "https://user:secret@app.example", "https://app.example/path", "https://app.example?token=secret", "file:///tmp/demo"]) expect(() => validateCapture({ ...config(), origin })).toThrow();
    expect(() => validateCapture({ ...config(), states: [{ id: "demo", path: "https://other.example", act: async () => {} }] })).toThrow("stay on origin");
    expect(() => validateCapture({ ...config(), origin: "http://localhost", auth: { cookie: "Auth", command: ["token"] } })).toThrow("auth requires HTTPS");
  });
  test("refuses invalid geometry, empty states, duplicate ids and malformed auth", () => {
    for (const patch of [{ zoom: 0 }, { zoom: NaN }, { viewport: { width: 0, height: 784 } }, { crop: { x: -1, y: 0, width: 1920, height: 784 } }, { crop: { x: 0, y: 0, width: 1919, height: 784 } }, { states: [] }, { states: [...config().states, ...config().states] }, { auth: { cookie: "bad cookie", command: ["token"] } }, { auth: { cookie: "Auth", command: [] } }]) expect(() => validateCapture({ ...config(), ...patch })).toThrow();
  });
});
describe("privacy boundary", () => {
  test("fails closed without an explicit privacy declaration", () => {
    for (const value of [null, {}, { privacy: {} }, { privacy: { mode: "public" } }, { privacy: { mode: "internal-real-data" } }]) expect(() => privacyGate(value)).toThrow();
  });
  test("synthetic needs no redaction; real data needs selectors unless explicitly opted out", () => {
    expect(privacyGate({ privacy: { mode: "synthetic" } })).toBe(false);
    const privacy = { mode: "internal-real-data", optIn: "the reviewer approved this capture, 2026-11-25" };
    expect(() => privacyGate({ privacy })).toThrow("blur selectors");
    expect(privacyGate({ privacy }, ["[data-pii]"])).toBe(true);
    expect(privacyGate({ privacy: { ...privacy, blur: false } })).toBe(false);
    expect(() => privacyGate({ privacy: { ...privacy, blur: "false" } }, ["[data-pii]"])).toThrow("boolean");
    expect(() => privacyGate({ privacy: { ...privacy, optIn: " " } }, ["[data-pii]"])).toThrow("optIn");
  });
  test("manifest validation accepts synthetic without weakening internal opt-in", () => {
    expect(validateManifest({ ...manifest(), privacy: { mode: "synthetic" } }).privacy).toEqual({ mode: "synthetic" });
    expect(() => validateManifest({ ...manifest(), privacy: { mode: "internal-real-data" } })).toThrow("optIn");
    expect(validateManifest({ ...manifest(), privacy: { mode: "internal-real-data", optIn: "Approved 2026-11-25" } }).privacy).toEqual({ mode: "internal-real-data", optIn: "Approved 2026-11-25", blur: true });
    expect(() => validateManifest({ ...manifest(), privacy: { mode: "other" } })).toThrow("privacy");
  });
});
describe("recording clock", () => {
  const frame = (t: number, u: number, v: number) => `frame:${Math.round(t * 25)}    pts:${t * 1000}       pts_time:${t}\nlavfi.signalstats.YAVG=120\nlavfi.signalstats.UAVG=${u}\nlavfi.signalstats.VAVG=${v}\n`;
  test("act starts on the first raw frame after the green-then-magenta marker clears", () => {
    const white = (t: number) => frame(t, 128, 128), green = (t: number) => frame(t, 54, 34), magenta = (t: number) => frame(t, 202.2, 221.8);
    expect(syncOffset(white(0) + green(0.04) + magenta(0.08) + magenta(0.12) + white(0.16) + white(0.2) + magenta(0.24))).toBe(0.16);
    // Page magenta during navigation or prepare, before the marker, must not be taken for it.
    expect(syncOffset(magenta(0) + white(0.04) + magenta(0.08) + white(0.12) + green(0.16) + magenta(0.2) + white(0.24))).toBe(0.24);
    expect(() => syncOffset(white(0) + magenta(0.04) + white(0.08))).toThrow("never appeared");
    // A blue-ish page (high U only) is not the marker.
    expect(() => syncOffset(frame(0, 200, 120) + white(0.04))).toThrow("never appeared");
    expect(() => syncOffset(white(0) + green(0.04) + magenta(0.08) + magenta(0.12))).toThrow("never cleared");
  });
});
describe("clip tail", () => {
  test("the last frames must match the final still", () => {
    expect(() => assertTailMatchesStill("n:1 Y:0.999 U:0.995 V:0.995 All:0.998102 (27.2)\nn:2 Y:0.999 U:0.995 V:0.995 All:0.998224 (27.5)\n")).not.toThrow();
    // A grey teardown frame at the very end fails the whole state.
    expect(() => assertTailMatchesStill("n:1 Y:0.999 U:0.995 V:0.995 All:0.998102 (27.2)\nn:2 Y:0.61 U:0.8 V:0.8 All:0.681000 (4.9)\n")).toThrow("SSIM 0.681 < 0.95");
    expect(() => assertTailMatchesStill("")).toThrow("could not be compared");
  });
});
describe("action marks", () => {
  // Per-frame patch means measured on real clips; the first frame is the baseline just before the window.
  const stats = (t: number, u: number, v: number) => `frame:0    pts:0   pts_time:${t}\nlavfi.signalstats.YAVG=200\nlavfi.signalstats.UAVG=${u}\nlavfi.signalstats.VAVG=${v}\n`;
  test("restamp on the ripple, not on an earlier hover or page change", () => {
    // operator-review-pages c15: the label darkens at 1.533 (luma only), the blue ripple first shows at 1.667.
    const c15 = stats(1.4, 128, 128) + stats(1.466667, 128, 128) + stats(1.533333, 128, 128) + stats(1.6, 127.99, 128.02) + stats(1.666667, 134.47, 121.53) + stats(1.7, 134.47, 121.54);
    expect(rippleOnset(c15, 1.433333)).toBe(1.666667);
    // Over a #1358c8 button the ring adds only +3.5 U−V, still well above the 0.1 noise.
    const blueButton = stats(1.0, 164.1, 92) + stats(1.2, 164.1, 91.92) + stats(1.233333, 165.82, 90.18);
    expect(rippleOnset(blueButton, 1.1)).toBe(1.233333);
    // A ripple already in the baseline frame is not a new onset; neutral changes never are.
    expect(rippleOnset(stats(2.0, 134, 122) + stats(2.033333, 134, 122), 2.0)).toBeUndefined();
    expect(rippleOnset(stats(2.0, 128, 128) + stats(2.033333, 128.05, 127.96), 2.0)).toBeUndefined();
  });
});
describe("mark geometry", () => {
  test("a marked target must sit inside the cropped clip, failing at capture with the fix", () => {
    const crop = { x: 0, y: 0, width: 1920, height: 784 };
    expect(() => assertInClip("inside", [10, 700, 300, 84], crop)).not.toThrow();
    expect(() => assertInClip("differ", [40, 883, 400, 40], crop)).toThrow("Mark differ target [40,883,400,40] is outside the 1920x784 clip; call h.move(locator)");
    expect(() => assertInClip("above", [40, -30, 400, 40], crop)).toThrow("outside");
    expect(() => assertInClip("tall", [0, 0, 400, 900], crop)).toThrow("outside");
    expect(() => assertInClip("hidden", [0, 0, 0, 20], crop)).toThrow("outside");
  });
});
describe("held capture readiness", () => {
  const crop = { x: 100, y: 20, width: 640, height: 360 };
  // Fixture DOM runs the actual in-page probe, including text geometry and visibility, without a browser dependency.
  const page = (rows: { text?: string; hidden?: boolean; x?: number; busy?: boolean; progress?: boolean }[]) => {
    const elements = rows.map(row => ({
      innerText: row.text ?? "", textContent: row.text ?? "",
      checkVisibility: () => !row.hidden,
      getAttribute: (name: string) => name === "aria-busy" && row.busy ? "true" : name === "role" && row.progress ? "progressbar" : null,
      getClientRects: () => [{ left: row.x ?? 120, right: (row.x ?? 120) + 100, top: 40, bottom: 60, width: 100, height: 20 }],
      busy: row.busy || row.progress,
    }));
    const nodes = elements.map(element => ({ textContent: element.textContent, parentElement: element }));
    const context = vm.createContext({ NodeFilter: { SHOW_TEXT: 4 }, document: {
      body: {},
      querySelectorAll: () => elements.filter(element => element.busy),
      createTreeWalker: () => { let i = 0; return { nextNode: () => nodes[i++] ?? null }; },
      createRange: () => { let node: typeof nodes[number]; return { selectNodeContents: (value: typeof node) => { node = value; }, getClientRects: () => node.parentElement.getClientRects() }; },
    } });
    return { evaluate: async (fn: Function, arg: unknown) => vm.runInContext(`(${fn.toString()})`, context)(arg) } as Parameters<typeof assertCaptureReady>[0];
  };
  test("refuses a held loading PDF with capture, shot, matched text and remedy", async () => {
    for (const text of ["Loading PDF viewer...", "Loading PDF viewer…"]) {
      await expect(assertCaptureReady(page([{ text }]), crop, "capture c08, beats.b02.shots[0], shot end / final still")).rejects.toThrow('capture c08, beats.b02.shots[0], shot end / final still: capture is not ready (' + JSON.stringify(text) + '); wait for the ready state in capture.ts before marking/holding');
    }
    await expect(assertCaptureReady(page([{ text: "Loading" }, { text: "PDF viewer..." }]), crop, "capture c08, shot start")).rejects.toThrow("Loading PDF viewer...");
  });
  test("accepts a ready document and ignores hidden or cropped-out loaders", async () => {
    await assertCaptureReady(page([{ text: "Page 1 of 3" }, { text: "Loading PDF viewer...", hidden: true, busy: true }, { text: "Loading PDF viewer...", x: 800, progress: true }]), crop, "capture c08, shot start");
  });
  test("refuses visible busy regions and spinners even without loading text", async () => {
    await expect(assertCaptureReady(page([{ busy: true }]), crop, "capture c08, mark review")).rejects.toThrow('aria-busy=\\"true\\"');
    await expect(assertCaptureReady(page([{ progress: true }]), crop, "capture c08, shot end")).rejects.toThrow('role=\\"progressbar\\"');
  });
});
describe("write guard and credentials", () => {
  test("all writes are denied by default; safe methods alone pass", () => {
    for (const method of ["GET", "HEAD", "OPTIONS"]) expect(allowedRequest(method, "https://app.example/api/demo", "https://app.example")).toBe(true);
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) expect(allowedRequest(method, "https://app.example/api/demo", "https://app.example")).toBe(false);
  });
  test("allowlist matches both exact method and route, including stateful regex reuse", () => {
    const writes = [{ method: "POST", path: /^\/api\/a\/demo\/items\/[^/]+\/answers$/g }];
    for (let i = 0; i < 2; i++) expect(allowedRequest("POST", "https://app.example/api/a/demo/items/one/answers", "https://app.example", writes)).toBe(true);
    expect(allowedRequest("DELETE", "https://app.example/api/a/demo/items/one/answers", "https://app.example", writes)).toBe(false);
    for (const path of ["/api/a/real/items/one/answers", "/api/a/demo/items/one/answers/extra", "/api/a/demo/items/one/two/answers"]) expect(allowedRequest("POST", `https://app.example${path}`, "https://app.example", writes)).toBe(false);
  });
  test("cross-origin writes cannot borrow an approved path; cross-origin reads are safe", () => {
    const writes = [{ method: "POST", path: /^\/api\/demo$/ }];
    expect(allowedRequest("POST", "https://other.example/api/demo", "https://app.example", writes)).toBe(false);
    expect(allowedRequest("POST", "https://app.example:8443/api/demo", "https://app.example", writes)).toBe(false);
    expect(allowedRequest("POST", "https://app.example/api/demo", "https://app.example", writes)).toBe(true);
    expect(allowedRequest("GET", "https://other.example/api/demo", "https://app.example", writes)).toBe(true);
  });
  test("scrubs every literal token occurrence and handles missing tokens", () => {
    expect(scrubToken("a.b+c a.b+c", "a.b+c")).toBe("[credential removed] [credential removed]");
    expect(scrubToken("No token", "")).toBe("No token");
  });
  test("CLI capture accepts only the documented filter", () => {
    expect(parseArgs(["capture", "--only", "demo,other"]).flags.only).toBe("demo,other");
    expect(() => parseArgs(["capture", "--unknown", "demo"])).toThrow("unknown flags");
  });
});
