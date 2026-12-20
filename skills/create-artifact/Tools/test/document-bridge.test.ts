import { expect, test } from "bun:test";
import { BRIDGE_VERSION, documentRequest, validAnchor, validRequest } from "../app/sdk/protocol";
import { createDocumentBridge, type DocumentAPI } from "../app/src/lib/document-bridge";
import { validateDefinition, validateItem } from "../app/worker/definition";
import { ArtifactBridge, ArtifactFileRefused } from "../app/sdk/document";
import { textSizeValue } from "../app/src/lib/appearance";
import { api as workerAPI } from "../app/src/lib/api";
import { MAX_DOCUMENT_FILE_BYTES } from "../app/sdk/protocol";

const hello = { version: BRIDGE_VERSION, id: "hello-1", type: "hello" };
test("bridge authenticates the exact opaque frame source, origin, version and request shape", () => {
  const frame = {} as Window;
  const event = { source: frame, origin: "null", data: hello };
  expect(documentRequest(event, frame)).toEqual(hello);
  expect(documentRequest({ ...event, source: {} as Window }, frame)).toBeNull();
  expect(documentRequest({ ...event, origin: "https://artifacts.test" }, frame)).toBeNull();
  expect(documentRequest(event, null)).toBeNull();
  for (const data of [null, [], { ...hello, version: "artifacts-bridge/2" }, { ...hello, email: "forged@example.com" }, { ...hello, type: "unknown" },
    { ...hello, type: "save", key: "../x", body: {} }, { ...hello, type: "save", key: "rule-1", body: "bad" },
    { ...hello, type: "comment", anchor: { type: "TextQuoteSelector", exact: "", prefix: "", suffix: "" }, text: "bad" }]) {
    expect(documentRequest({ ...event, data }, frame)).toBeNull();
  }
  expect(validRequest({ ...hello, type: "save", key: "rule-1", body: { choice: "agree" } })).toBe(true);
  expect(validAnchor({ type: "TextQuoteSelector", exact: "quote", prefix: "", suffix: "", block: "notes" })).toBe(true);
  expect(validAnchor({ type: "TextQuoteSelector", exact: "quote", prefix: "x".repeat(65), suffix: "" })).toBe(false);
});

test("host dispatches validated requests, stamps init appearance, propagates errors and closes in-flight replies", async () => {
  const replies: unknown[] = [], calls: unknown[] = [];
  const frame = { postMessage: (message: unknown, origin: string) => { replies.push([message, origin]); } } as unknown as Window;
  const api: DocumentAPI = {
    init: async () => ({ me: { email: "verified@example.com" }, answers: {}, keys: [{ key: "rule-1", label: "Rule" }], round: 2 }),
    save: async (key, body) => { calls.push([key, body]); return { id: 7, created_at: "server-time" }; },
    tally: async () => ({ locked: "answer first" }), comments: async () => [],
    comment: async () => { throw new Error("Comment refused"); },
    file: async () => "synthetic text",
  };
  const bridge = createDocumentBridge(frame, api, () => ({ theme: "dark", textSize: 18 }));
  const receive = (data: unknown, source = frame, origin = "null") => bridge.receive({ data, source, origin });
  await receive({ ...hello, type: "save", key: "rule-1", body: { choice: "agree" } }, {} as Window);
  await receive({ ...hello, type: "save", key: "rule-1", body: { choice: "agree" } }, frame, "https://evil.test");
  expect(calls).toEqual([]); expect(replies).toEqual([]);
  await receive(hello);
  expect(replies[0]).toEqual([{ ...hello, type: "init", value: { me: { email: "verified@example.com" }, answers: {}, keys: [{ key: "rule-1", label: "Rule" }], round: 2, theme: "dark", textSize: 18 } }, "*"]);
  await receive({ ...hello, type: "save", key: "rule-1", body: { choice: "agree" } });
  expect(calls).toEqual([["rule-1", { choice: "agree" }]]);
  expect(replies[1]).toEqual([{ ...hello, type: "saved", value: { id: 7, created_at: "server-time" } }, "*"]);
  await receive({ ...hello, type: "tally", key: "rule-1" });
  expect(replies[2]).toEqual([{ ...hello, type: "tally", value: { locked: "answer first" } }, "*"]);
  await receive({ ...hello, type: "comment", anchor: { type: "TextQuoteSelector", exact: "quote", prefix: "", suffix: "" }, text: "Thought" });
  expect(replies[3]).toEqual([{ ...hello, type: "error", error: "Comment refused" }, "*"]);
  bridge.close(); await receive(hello); expect(replies).toHaveLength(4);
});

test("document definitions reuse item validation, default adjudication is unchanged, and malformed contracts fail closed", () => {
  const def = validateDefinition({ id: "synthetic-document", kind: "document", title: "Fake", entry: "index.html" });
  expect(validateDefinition(def)).toEqual(def);
  expect(validateItem({ key: "rule-1", label: "Rule", choices: ["yes", "no"] }, def).choices).toEqual(["yes", "no"]);
  expect(() => validateItem({ key: "rule-1", label: "Rule", choices: [] }, def)).toThrow();
  expect(() => validateItem({ key: "rule-1", choices: ["yes"] }, def)).toThrow();
  expect(() => validateItem({ key: "rule-1", label: "Rule", schema: { type: "string" } }, def)).toThrow();
  expect(() => validateDefinition({ id: "fake", title: "Fake", kind: "other", form: { fields: [] } })).toThrow();
  expect(() => validateDefinition({ id: "fake", title: "Fake", kind: "document", entry: "../index.html" })).toThrow();
  const original = { id: "fake", title: "Fake", form: { fields: [] } };
  expect(validateDefinition(original)).toEqual({ ...original, allow: undefined });
});

test("SDK trusts only the parent at the host origin and applies host-owned appearance", async () => {
  const globals = ["window", "document", "location"] as const;
  const original = new Map(globals.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  const sent: { message: { id: string; type: string }; origin: string }[] = [];
  const parent = { postMessage: (message: { id: string; type: string }, origin: string) => sent.push({ message, origin }) };
  const target = Object.assign(new EventTarget(), { parent, setTimeout });
  const root = { dataset: {} as Record<string, string>, style: {} as Record<string, string> };
  Object.defineProperties(globalThis, {
    window: { value: target, configurable: true }, document: { value: { documentElement: root }, configurable: true },
    location: { value: { hash: "#artifacts-host=https%3A%2F%2Fartifacts.test" }, configurable: true },
  });
  let bridge: ArtifactBridge | undefined;
  try {
    bridge = new ArtifactBridge();
    const observed: unknown[] = [];
    const unsubscribe = bridge.onAppearance((appearance) => observed.push(appearance));
    const deliver = (data: unknown, source: unknown = parent, origin = "https://artifacts.test") =>
      target.dispatchEvent(Object.assign(new Event("message"), { data, source, origin }));
    const appearance = { version: BRIDGE_VERSION, type: "appearance", theme: "dark", textSize: 20 };
    deliver(appearance, {});
    expect(root.style.fontSize).toBeUndefined();
    deliver(appearance, parent, "https://evil.test");
    expect(root.style.fontSize).toBeUndefined();
    expect(sent[0].origin).toBe("https://artifacts.test");
    expect(sent[0].message.type).toBe("hello");
    deliver({ version: BRIDGE_VERSION, id: sent[0].message.id, type: "init", value: {
      me: { email: "verified@example.com" }, answers: { "rule-1": { choice: "agree" } }, theme: "light", textSize: 16, round: 1, keys: [],
    } });
    expect((await bridge.ready).answers).toEqual({ "rule-1": { choice: "agree" } });
    expect(root.style.fontSize).toBe("16px");
    deliver(appearance);
    expect(root.style.fontSize).toBe("20px"); expect(root.dataset.theme).toBe("dark");
    expect(observed).toEqual([{ theme: "light", textSize: 16 }, { theme: "dark", textSize: 20 }]);
    unsubscribe();
    deliver({ ...appearance, textSize: 18 });
    expect(observed).toHaveLength(2);
    const saving = bridge.save("rule-1", { choice: "disagree" });
    await Promise.resolve();
    const save = sent.at(-1)!;
    expect(save.message).toMatchObject({ type: "save", key: "rule-1", body: { choice: "disagree" } });
    deliver({ version: BRIDGE_VERSION, id: save.message.id, type: "saved", value: { id: 9, created_at: "server-time" } });
    expect(await saving).toEqual({ id: 9, created_at: "server-time" });
    expect((await bridge.ready).answers["rule-1"]).toEqual({ choice: "disagree" });
    const reading = bridge.file("data.txt");
    await Promise.resolve();
    const read = sent.at(-1)!;
    expect(read.message).toMatchObject({ type: "file", name: "data.txt" });
    deliver({ version: BRIDGE_VERSION, id: read.message.id, type: "file", value: "synthetic data" });
    expect(await reading).toBe("synthetic data");
    const refused = bridge.file("private.txt");
    await Promise.resolve();
    deliver({ version: BRIDGE_VERSION, id: sent.at(-1)!.message.id, type: "error", code: "file_refused", error: "File request refused" });
    await expect(refused).rejects.toBeInstanceOf(ArtifactFileRefused);
    await expect(bridge.file("../data.txt")).rejects.toBeInstanceOf(ArtifactFileRefused);
  } finally {
    bridge?.destroy();
    for (const key of globals) {
      const descriptor = original.get(key);
      if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key);
    }
  }
  expect([14, 16, 18, 20].map(textSizeValue)).toEqual([14, 16, 18, 20]);
  expect(textSizeValue(15)).toBeNull();
});

test("file protocol rejects traversal and page-supplied artifact ids", () => {
  const file = { ...hello, type: "file", name: "data.txt" };
  expect(validRequest(file)).toBe(true);
  for (const name of ["../data.txt", "a/b", "a\\b", "/data.txt", "..", "a..txt", "%2e%2e%2fdata.txt", "%252e%252e", "data.txt?x", "data.txt#x", "", "x".repeat(129)]) {
    expect(validRequest({ ...file, name }), name).toBe(false);
  }
  expect(validRequest({ ...file, artifactId: "another-artifact" })).toBe(false);
  expect(validRequest({ ...file, url: "/api/a/other/files/data.txt" })).toBe(false);
});

test("document file manifest is closed, document-only and excludes its entry", () => {
  const definition = { id: "synthetic-document", kind: "document", title: "Fake", entry: "index.html" };
  expect(validateDefinition({ ...definition, files: { "data.txt": {}, "private.txt": { private: true }, "server.txt": { server_only: true } } }).files).toEqual({
    "data.txt": {}, "private.txt": { private: true }, "server.txt": { server_only: true },
  });
  for (const files of [[], { "../data.txt": {} }, { "a..txt": {} }, { "index.html": {} }, { "data.txt": { private: "yes" } },
    { "data.txt": { server_only: "yes" } }, { "data.txt": { public: true } }, { "data.txt": null }]) {
    expect(() => validateDefinition({ ...definition, files })).toThrow();
  }
  expect(() => validateDefinition({ id: "fake", title: "Fake", form: { fields: [] }, files: {} })).toThrow();
});

test("host file requests deduplicate across ids, bound distinct names, redact errors and stop after close", async () => {
  const replies: { id: string }[] = [], calls: string[] = [];
  const frame = { postMessage: (reply: { id: string }) => replies.push(reply) } as unknown as Window;
  const result = Promise.withResolvers<string>();
  const bridge = createDocumentBridge(frame, {
    init: async () => ({ me: { email: "verified@example.com" }, answers: {}, keys: [], round: 1 }),
    save: async () => ({ id: 1, created_at: "now" }), tally: async () => ({ locked: "answer first" }),
    comments: async () => [], comment: async () => ({ id: 1, created_at: "now" }),
    file: async (name) => { calls.push(name); if (name === "data.txt") return result.promise; throw new Error("private file contents"); },
  }, () => ({ theme: "light", textSize: 16 }));
  const receive = (id: string, name: string, extra = {}) => bridge.receive({
    source: frame, origin: "null", data: { version: BRIDGE_VERSION, type: "file", id, name, ...extra },
  });
  await receive("forged", "data.txt", { artifactId: "other" });
  expect(calls).toEqual([]);
  const first = receive("first", "data.txt"), second = receive("second", "data.txt");
  result.resolve("synthetic data"); await Promise.all([first, second]);
  await receive("third", "data.txt");
  expect(calls).toEqual(["data.txt"]);
  expect(replies).toEqual(["first", "second", "third"].map(id => ({ version: BRIDGE_VERSION, id, type: "file", value: "synthetic data" })));
  for (let i = 0; i < 32; i++) await receive(`refused-${i}`, `file-${i}.txt`);
  expect(calls).toHaveLength(32);
  expect(replies.at(-1)).toEqual({ version: BRIDGE_VERSION, id: "refused-31", type: "error", code: "file_refused", error: "File request refused" });
  expect(JSON.stringify(replies)).not.toContain("private file contents");
  await receive("cached-refusal", "file-0.txt");
  expect(calls).toHaveLength(32);
  bridge.close(); await receive("closed", "data.txt");
  expect(replies.at(-1)?.id).toBe("cached-refusal");
});

test("host fetch uses only its artifact, same-origin session and bounded UTF-8 text", async () => {
  const artifact = validateDefinition({ id: "current-artifact", kind: "document", title: "Fake", entry: "index.html",
    files: { "data.txt": {}, "private.txt": { private: true }, "server.txt": { server_only: true } } });
  const original = globalThis.fetch;
  const calls: unknown[] = [];
  let response = () => new Response("synthetic é", { headers: { "Content-Type": "text/plain" } });
  globalThis.fetch = (async (url: unknown, options: unknown) => { calls.push([url, options]); return response(); }) as typeof fetch;
  try {
    for (const name of ["index.html", "private.txt", "server.txt", "unknown.txt", "../other/data.txt", "data.txt?artifact=other", "toString"]) {
      await expect(workerAPI.documentFile(artifact, name)).rejects.toThrow("File request refused");
    }
    expect(calls).toEqual([]);
    expect(await workerAPI.documentFile(artifact, "data.txt")).toBe("synthetic é");
    expect(calls).toEqual([["/api/a/current-artifact/files/data.txt", {
      credentials: "same-origin", redirect: "error", headers: { "X-Artifacts-Document-File": "1" },
    }]]);
    response = () => new Response('{"synthetic":true}', { headers: { "Content-Type": "application/json" } });
    expect(await workerAPI.documentFile(artifact, "data.txt")).toBe('{"synthetic":true}');
    for (const make of [
      () => new Response("private error contents", { status: 403, headers: { "Content-Type": "text/plain" } }),
      () => new Response("binary", { headers: { "Content-Type": "image/png" } }),
      () => new Response("\0binary", { headers: { "Content-Type": "text/plain" } }),
      () => new Response(new Uint8Array([0xff]), { headers: { "Content-Type": "text/plain" } }),
      () => new Response("x", { headers: { "Content-Type": "text/plain", "Content-Length": String(MAX_DOCUMENT_FILE_BYTES + 1) } }),
      () => new Response("é".repeat(MAX_DOCUMENT_FILE_BYTES / 2 + 1), { headers: { "Content-Type": "text/plain" } }),
    ]) {
      response = make;
      await expect(workerAPI.documentFile(artifact, "data.txt")).rejects.toThrow();
    }
    response = () => new Response("x".repeat(MAX_DOCUMENT_FILE_BYTES), { headers: { "Content-Type": "text/plain" } });
    expect((await workerAPI.documentFile(artifact, "data.txt")).length).toBe(MAX_DOCUMENT_FILE_BYTES);
  } finally { globalThis.fetch = original; }
});

test("host tab drafts isolate artifact, round and verified viewer; forged origins cannot overwrite them", async () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  const values = new Map<string, string>();
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: {
    getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value),
  } });
  const replies: { type: string; value?: string }[] = [];
  const frame = { postMessage: (value: { type: string; value?: string }) => replies.push(value) } as unknown as Window;
  let round = 1, email = "verified@example.org";
  const api: DocumentAPI = { init: async () => ({ me: { email }, answers: {}, keys: [], round }), save: async () => ({ id: 1, created_at: "now" }),
    tally: async () => ({ locked: "answer first" }), comments: async () => [], comment: async () => ({ id: 1, created_at: "now" }), file: async () => "" };
  const mount = () => createDocumentBridge(frame, api, () => ({ theme: "light", textSize: 16 }), "sample");
  let bridge = mount();
  const receive = (value?: string, origin = "null") => bridge.receive({ source: frame, origin, data: { version: BRIDGE_VERSION, id: crypto.randomUUID(), type: "drafts", ...(value === undefined ? {} : { value }) } });
  try {
    await receive("unsent annotation"); await receive("forged", "https://other.test"); await receive();
    expect(replies.at(-1)?.value).toBe("unsent annotation");
    round = 2; bridge.close(); bridge = mount(); await receive(); expect(replies.at(-1)?.value).toBe("");
    round = 1; email = "another@example.org"; bridge.close(); bridge = mount(); await receive(); expect(replies.at(-1)?.value).toBe("");
    email = "verified@example.org"; bridge.close(); bridge = mount(); await receive(); expect(replies.at(-1)?.value).toBe("unsent annotation");
    expect(values.size).toBe(1);
  } finally {
    bridge.close();
    if (descriptor) Object.defineProperty(globalThis, "sessionStorage", descriptor);
    else Reflect.deleteProperty(globalThis, "sessionStorage");
  }
});
