import { expect, test } from "bun:test";
import { clock, declaredChanges, locate, reviewBatch, reviewInstruction, reviewPage, type ReviewData } from "./review-page.ts";

const data: ReviewData = {
  title: "Demo", video: "demo-master.mp4", sha256: "0123456789abcdef0123", vtt: "WEBVTT\n", total: 10,
  chapters: [{ id: "core", title: "The shift", start: 0, end: 6 }, { id: "end", title: "Find the point", start: 6, end: 10 }],
  beats: [
    { id: "a01", chapter: "core", start: 0, end: 6, storyboard: "One card.", sentences: [{ text: "First idea.", start: 0.3, end: 2 }, { text: "Second idea.", start: 2.4, end: 5 }] },
    { id: "b01", chapter: "end", start: 6, end: 10, storyboard: "Close </script><b>x</b>.", sentences: [{ text: "Last </script> line.", start: 6.2, end: 9 }] },
  ],
};

test("marks resolve to the beat and authored sentence playing at that time", () => {
  expect(clock(0)).toBe("0:00.0"); expect(clock(65.44)).toBe("1:05.4"); expect(clock(59.96)).toBe("1:00.0");
  expect(locate(data.beats, 3)).toMatchObject({ beat: { id: "a01" }, sentence: 2, text: "Second idea." });
  expect(locate(data.beats, 2.2)).toMatchObject({ beat: { id: "a01" }, sentence: null });
  expect(locate(data.beats, 6)).toMatchObject({ beat: { id: "b01" }, sentence: null });
  expect(locate(data.beats, 10)).toMatchObject({ beat: { id: "b01" } });
  const text = reviewInstruction(data, [{ t: 7, note: "Say it slower " }, { t: 1, note: "" }, { t: 2.2, note: "Hold too long" }]);
  expect(text).toBe([
    "Review notes for demo-master.mp4 (sha256 0123456789ab):",
    '1. 0:01.0 - beat a01 (chapter "The shift"), sentence 1: "First idea."',
    "   Note: (no note)",
    '2. 0:02.2 - beat a01 (chapter "The shift"), hold between sentences',
    "   Note: Hold too long",
    '3. 0:07.0 - beat b01 (chapter "Find the point"), sentence 1: "Last </script> line."',
    "   Note: Say it slower",
    "Edit video.json for each note, then narrate, compose, lint, audit and export again.",
  ].join("\n"));
});

test("the page embeds producer text without letting it close the script or inject markup", () => {
  const html = reviewPage(data);
  const script = html.slice(html.indexOf("<script>") + 8, html.lastIndexOf("</script>"));
  expect(script).not.toContain("</script>");
  expect(html.match(/<\/script>/g)).toHaveLength(1);
  expect(html).not.toContain("<b>x</b>");
  // The browser copy of locate/reviewInstruction is the tested function, not a re-implementation.
  const embedded = new Function(`${script.slice(0, script.indexOf("const video"))}; return reviewInstruction(data, [{ t: 7, note: "n" }]);`)();
  expect(embedded).toBe(reviewInstruction(data, [{ t: 7, note: "n" }]));
});

/** Just enough DOM to run the page script: elements, ids, focus and local storage. */
function fakeDocument() {
  let active: unknown;
  class El {
    children: El[] = []; parent?: El; style: Record<string, string> = {}; value = ""; textContent = ""; hidden = false; currentTime = 0;
    constructor(public tag: string) {}
    append(...kids: El[]) { for (const kid of kids) { kid.parent = this; this.children.push(kid); } }
    replaceChildren(...kids: El[]) { this.children = []; this.append(...kids); }
    remove() { this.parent?.children.splice(this.parent.children.indexOf(this), 1); }
    querySelector(tag: string): El | undefined { for (const kid of this.children) { if (kid.tag === tag) return kid; const found = kid.querySelector(tag); if (found) return found; } }
    focus() { active = this; }
    setAttribute() {} addEventListener() {} pause() {}
  }
  const ids = new Map<string, El>(), store = new Map<string, string>();
  const document = { getElementById: (id: string) => ids.get(id) ?? ids.set(id, new El(id === "video" ? "video" : "div")).get(id)!, createElement: (tag: string) => new El(tag), addEventListener() {}, get activeElement() { return active as El; } };
  const localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) };
  return { document, localStorage, URL: { createObjectURL: () => "blob:vtt" } };
}

test("a mark made before existing marks focuses its own note, not the last row", () => {
  const html = reviewPage(data), script = html.slice(html.indexOf("<script>") + 8, html.lastIndexOf("</script>"));
  const dom = fakeDocument();
  new Function("document", "localStorage", "URL", "navigator", script)(dom.document, dom.localStorage, dom.URL, {});
  const video = dom.document.getElementById("video"), button = dom.document.getElementById("mark") as unknown as { onclick: () => void };
  const type = (text: string) => { const note = dom.document.activeElement as unknown as { value: string; oninput: () => void }; note.value = text; note.oninput(); };
  video.currentTime = 7; button.onclick(); type("late");
  video.currentTime = 1; button.onclick();
  // The focused note belongs to the 0:01.0 row, which sorts first.
  expect(dom.document.activeElement.parent!.querySelector("button")!.textContent).toBe("0:01.0");
  type("early");
  const instruction = dom.document.getElementById("instruction").value;
  expect(instruction).toContain('1. 0:01.0 - beat a01 (chapter "The shift"), sentence 1: "First idea."\n   Note: early');
  expect(instruction).toContain("2. 0:07.0 - beat b01");
  expect(instruction).toContain("   Note: late");
});

test("author registry detects changed beats and sentences, refuses stale exports and unknown targets", () => {
  const registry = { export: data.sha256, previousExport: "a".repeat(64), changes: [{ beat: "a01", sentence: 2, summary: "Clarify the second idea" }, { beat: "b01", summary: "New closing diagram" }] };
  expect(declaredChanges(data, registry)).toEqual({ previousExport: "a".repeat(64), items: [
    { beat: "a01", sentence: 2, summary: "Clarify the second idea", start: 2.4 },
    { beat: "b01", summary: "New closing diagram", start: 6 },
  ] });
  expect(declaredChanges(data, undefined)).toBeUndefined();
  for (const bad of [
    { ...registry, export: "stale" },
    { ...registry, changes: [{ beat: "missing", summary: "Invalid" }] },
    { ...registry, changes: [{ beat: "a01", sentence: 3, summary: "Invalid" }] },
    { ...registry, changes: [{ beat: "a01", sentence: 0, summary: "Invalid" }] },
    { ...registry, changes: [...registry.changes, registry.changes[0]] },
  ]) expect(() => declaredChanges(data, bad)).toThrow();
});

test("Send carries stable visible IDs and exact beat/sentence/time, excluding acknowledged marks", () => {
  expect(reviewBatch(data, [{ id: "N1", t: 7, note: " slower " }, { id: "N2", t: 1, note: "sent", sent: "old" }, { id: "N3", t: 2.2, note: "hold" }], "batch", "now").items).toEqual([
    { id: "N3", target: { beat: "a01", sentence: null, time: 2.2, exportSha256: data.sha256 }, text: "hold" },
    { id: "N1", target: { beat: "b01", sentence: 1, time: 7, exportSha256: data.sha256 }, text: "slower" },
  ]);
});

test("round stepping seeks declared sentences and wraps", () => {
  const changed = { ...data, changes: declaredChanges(data, { export: data.sha256, previousExport: "a".repeat(64), changes: [{ beat: "a01", sentence: 2, summary: "Clarify" }, { beat: "b01", summary: "Closing" }] }) };
  const html = reviewPage(changed), script = html.slice(html.indexOf("<script>") + 8, html.lastIndexOf("</script>"));
  const dom = fakeDocument();
  new Function("document", "localStorage", "URL", "navigator", script)(dom.document, dom.localStorage, dom.URL, {});
  const next = dom.document.getElementById("change-next") as unknown as { onclick: () => void };
  const previous = dom.document.getElementById("change-prev") as unknown as { onclick: () => void };
  previous.onclick(); expect(dom.document.getElementById("video").currentTime).toBe(6);
  next.onclick(); expect(dom.document.getElementById("video").currentTime).toBe(2.4);
  next.onclick(); expect(dom.document.getElementById("video").currentTime).toBe(6);
  next.onclick(); expect(dom.document.getElementById("video").currentTime).toBe(2.4);
});

test("failed send and reload preserve the same immutable batch, drafts and unsent state", async () => {
  const html = reviewPage(data), script = html.slice(html.indexOf("<script>") + 8, html.lastIndexOf("</script>"));
  const dom = fakeDocument(), batches: { id: string; items: { id: string; text: string }[] }[] = [];
  let fail = true;
  const fetch = async (_url: string, init: { body: string }) => {
    const batch = JSON.parse(init.body); batches.push(batch);
    if (fail) throw new Error("offline");
    return { ok: true, json: async () => ({ id: batch.id }) };
  };
  const run = () => new Function("document", "localStorage", "URL", "navigator", "location", "fetch", "setInterval", script)(dom.document, dom.localStorage, dom.URL, {}, { protocol: "http:", hostname: "127.0.0.1" }, fetch, () => 0);
  run();
  const markButton = dom.document.getElementById("mark") as unknown as { onclick: () => void }; // The fixture's known button.
  markButton.onclick();
  const note = dom.document.activeElement as unknown as { value: string; oninput: () => void };
  note.value = "Keep this draft"; note.oninput();
  const sendButton = dom.document.getElementById("send") as unknown as { onclick: () => Promise<void> }; // The fixture's known button.
  const send = () => sendButton.onclick();
  await send();
  expect(dom.document.getElementById("delivery").textContent).toContain("Send failed");
  run();
  expect(dom.document.getElementById("instruction").value).toContain("Keep this draft");
  expect(dom.document.getElementById("delivery").textContent).toContain("1 unsent");
  fail = false; await send();
  expect(batches[1]).toEqual(batches[0]);
  expect(dom.document.getElementById("delivery").textContent).toBe("0 unsent · 1 queued");
  run();
  expect(dom.document.getElementById("delivery").textContent).toBe("0 unsent · 1 queued");
});

test("changed-beat contract kills stale-export and wrong-sentence-seek mutations", () => {
  const check = (detect: typeof declaredChanges) => {
    const registry = { export: data.sha256, previousExport: "a".repeat(64), changes: [{ beat: "a01", sentence: 2, summary: "Clarify" }] };
    expect(detect(data, registry)?.items[0]?.start).toBe(2.4);
    expect(() => detect(data, { ...registry, export: "stale" })).toThrow();
  };
  check(declaredChanges);
  const source = declaredChanges.toString();
  const mutations = [
    source.replace("r.export !== data.sha256", "false"),
    source.replace(/beat\.sentences\[Number\(entry\.sentence\) - 1\]\.start/, "beat.start"),
  ];
  for (const mutation of mutations) {
    expect(mutation).not.toBe(source);
    const detector = new Function("return (" + mutation + ")")() as typeof declaredChanges;
    expect(() => check(detector)).toThrow();
  }
});

test("oversized sends leave drafts editable instead of freezing an undeliverable batch", async () => {
  const html = reviewPage(data), script = html.slice(html.indexOf("<script>") + 8, html.lastIndexOf("</script>"));
  for (const marks of [Array.from({ length: 101 }, (_, i) => ({ id: "N" + (i + 1), t: 1, note: "A note" })), [{ id: "N1", t: 1, note: "x".repeat(20001) }]]) {
    const dom = fakeDocument();
    dom.localStorage.setItem("create-video-review:" + data.sha256, JSON.stringify(marks));
    new Function("document", "localStorage", "URL", "navigator", "location", "setInterval", script)(dom.document, dom.localStorage, dom.URL, {}, { protocol: "http:", hostname: "127.0.0.1" }, () => 0);
    const send = dom.document.getElementById("send") as unknown as { onclick: () => Promise<void> };
    await send.onclick();
    expect(dom.document.getElementById("delivery").textContent).toContain("Shorten or remove");
    expect(JSON.parse(dom.localStorage.getItem("create-video-review:" + data.sha256)!).pending).toBeNull();
    const note = dom.document.getElementById("marks").querySelector("textarea") as unknown as { readOnly: boolean };
    expect(note.readOnly).toBe(false);
  }
});
