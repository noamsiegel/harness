// Typed calls to the artifacts Worker API (same origin; Access cookies ride along).
import type { AgentAgreement, AnswerBody, Definition, Item } from "../../worker/definition";
import type { ItemStatus } from "../../worker/store";
import type { Anchor, DocumentComment, Init, Saved, Tally } from "../../sdk/protocol";
import { documentFileAllowed } from "../../worker/definition";
import { MAX_DOCUMENT_FILE_BYTES } from "../../sdk/protocol";

export type { AnswerBody, Definition, Item, ItemStatus };
export type ItemSummary = Pick<Item, "key" | "title" | "subtitle" | "flags"> & { agents?: AgentAgreement };
export type Me = { email: string; admin: boolean };
export type ArtifactView = { artifact: Definition; me: Me; items: ItemSummary[]; status: ItemStatus[] };
export type MyAnswer = { id: number; created_at: string; body: AnswerBody };
export type ItemView = { item: Item; mine: MyAnswer | null; flags: string[] };
export type ArtifactListEntry = { id: string; title: string; expires_at: string | null; items: number };

export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    credentials: "same-origin",
    ...init,
    headers: init?.body ? { "Content-Type": "application/json", "X-Artifacts": "1" } : undefined,
  });
  const body: unknown = await res.json().catch(() => ({}));
  if (res.status === 401) throw new ApiError(401, "Your sign-in expired. Reload the page to sign in again.");
  if (!res.ok) {
    const msg = body && typeof body === "object" && "error" in body && typeof body.error === "string" ? body.error : null;
    throw new ApiError(res.status, msg ?? `Request failed (HTTP ${res.status})`);
  }
  return body as T; // response shapes are the Worker's, typed above
}

const enc = encodeURIComponent;

export const api = {
  artifacts: () => request<{ artifacts: ArtifactListEntry[] }>("/api/artifacts"),
  artifact: (id: string) => request<ArtifactView>(`/api/a/${enc(id)}`),
  item: (id: string, key: string) => request<ItemView>(`/api/a/${enc(id)}/items/${enc(key)}`),
  answer: (id: string, key: string, body: AnswerBody) =>
    request<MyAnswer>(`/api/a/${enc(id)}/items/${enc(key)}/answers`, { method: "POST", body: JSON.stringify(body) }),
  fileUrl: (id: string, file: string) => `/api/a/${enc(id)}/files/${enc(file)}`,
  documentFile: async (artifact: Definition, name: string): Promise<string> => {
    if (!documentFileAllowed(artifact, name)) throw new Error("File request refused");
    const res = await fetch(api.fileUrl(artifact.id, name), {
      credentials: "same-origin", redirect: "error", headers: { "X-Artifacts-Document-File": "1" },
    });
    if (!res.ok || !/^(text\/(?:plain|html)|application\/json)(?:;|$)/i.test(res.headers.get("Content-Type") ?? "") ||
        Number(res.headers.get("Content-Length")) > MAX_DOCUMENT_FILE_BYTES || !res.body) {
      await res.body?.cancel();
      throw new Error("File request refused");
    }
    const reader = res.body.getReader(), decoder = new TextDecoder("utf-8", { fatal: true });
    let size = 0, text = "";
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > MAX_DOCUMENT_FILE_BYTES) throw new Error("File request refused");
        text += decoder.decode(value, { stream: true });
      }
      text += decoder.decode();
      if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(text)) throw new Error("File request refused");
      return text;
    } finally { await reader.cancel(); reader.releaseLock(); }
  },
  document: (id: string) => request<Omit<Init, "theme" | "textSize">>(`/api/a/${enc(id)}/document`),
  tally: (id: string, key: string) => request<Tally>(`/api/a/${enc(id)}/document/tally/${enc(key)}`),
  comments: (id: string) => request<DocumentComment[]>(`/api/a/${enc(id)}/document/comments`),
  comment: (id: string, anchor: Anchor, text: string, key?: string) =>
    request<Saved>(`/api/a/${enc(id)}/document/comments`, { method: "POST", body: JSON.stringify({ anchor, text, key }) }),
  documentAnswer: (id: string, key: string, body: Record<string, unknown>) =>
    request<Saved>(`/api/a/${enc(id)}/items/${enc(key)}/answers`, { method: "POST", body: JSON.stringify(body) }),
};
