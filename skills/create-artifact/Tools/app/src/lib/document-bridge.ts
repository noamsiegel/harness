import { BRIDGE_VERSION, documentRequest, type Init, type DocumentComment, type Tally, type Saved, type Appearance, type Response, type Anchor, type ReviewSubmission } from "../../sdk/protocol";

export type DocumentAPI = {
  init(): Promise<Omit<Init, "theme" | "textSize">>;
  save(key: string, body: Record<string, unknown>): Promise<Saved>;
  tally(key: string): Promise<Tally>;
  comments(): Promise<DocumentComment[]>;
  comment(anchor: Anchor, text: string, key?: string): Promise<Saved>;
  file(name: string): Promise<string>;
  review?(batch: ReviewSubmission): Promise<{ id: string; deduplicated: boolean }>;
};

// Each mounted frame gets one listener and its own bounded in-flight request set.
export function createDocumentBridge(frame: Window, api: DocumentAPI, appearance: () => Appearance, draftScope?: string) {
  const pending = new Set<string>();
  const files = new Map<string, Promise<string>>();
  let live = true;
  let initialization: Promise<Omit<Init, "theme" | "textSize">> | undefined;
  return {
    close() { live = false; },
    async receive(event: Pick<MessageEvent, "source" | "origin" | "data">) {
      const request = documentRequest(event, frame);
      if (!live || !request || pending.has(request.id) || pending.size >= 32) return;
      pending.add(request.id);
      let response: Response;
      try {
        switch (request.type) {
          case "hello": response = { version: BRIDGE_VERSION, id: request.id, type: "init", value: { ...await (initialization ??= api.init()), ...appearance() } }; break;
          case "save": response = { version: BRIDGE_VERSION, id: request.id, type: "saved", value: await api.save(request.key, request.body) }; break;
          case "tally": response = { version: BRIDGE_VERSION, id: request.id, type: "tally", value: await api.tally(request.key) }; break;
          case "comment": response = { version: BRIDGE_VERSION, id: request.id, type: "saved", value: await api.comment(request.anchor, request.text, request.key) }; break;
          case "comments": response = { version: BRIDGE_VERSION, id: request.id, type: "comments", value: await api.comments() }; break;
          case "drafts": {
            if (!draftScope) throw new Error("Tab draft storage is unavailable");
            const init = await (initialization ??= api.init());
            const key = `artifact-drafts:${draftScope}:${init.round}:${init.me.email}`;
            if (request.value !== undefined) sessionStorage.setItem(key, request.value);
            response = { version: BRIDGE_VERSION, id: request.id, type: "drafts", value: sessionStorage.getItem(key) ?? "" };
            break;
          }
          case "review": {
            if (!api.review) throw new Error("Review outbox is available only in the local stack");
            response = { version: BRIDGE_VERSION, id: request.id, type: "review", value: await api.review(request.batch) };
            break;
          }
          case "file": {
            let value = files.get(request.name);
            if (!value) {
              if (files.size >= 32) throw new Error("File request limit reached");
              value = api.file(request.name);
              files.set(request.name, value);
            }
            response = { version: BRIDGE_VERSION, id: request.id, type: "file", value: await value };
            break;
          }
        }
      } catch (error) {
        response = request.type === "file"
          ? { version: BRIDGE_VERSION, id: request.id, type: "error", code: "file_refused", error: "File request refused" }
          : { version: BRIDGE_VERSION, id: request.id, type: "error", error: error instanceof Error ? error.message : "Request failed" };
      } finally { pending.delete(request.id); }
      // '*' is required for an opaque destination. Sender validation above is never optional.
      if (live) frame.postMessage(response, "*");
    },
  };
}
