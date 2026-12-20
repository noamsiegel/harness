// Shared by the opaque document, host and Worker. No request carries reviewer identity.
export const BRIDGE_VERSION = "artifacts-bridge/1" as const;
export const DOCUMENT_SANDBOX = "allow-scripts" as const;
export const DOCUMENT_CSP = `sandbox ${DOCUMENT_SANDBOX}; default-src 'none'; script-src 'unsafe-inline' blob:; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'`;
export const MAX_DOCUMENT_FILE_BYTES = 1024 * 1024;
export const validFileName = (name: unknown): name is string =>
  typeof name === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(name) && !name.includes("..");
export type Theme = "light" | "dark";
export type TextSize = 14 | 16 | 18 | 20;
export type Appearance = { theme: Theme; textSize: TextSize };
export type TextAnchor = {
  type: "TextQuoteSelector";
  exact: string;
  prefix: string;
  suffix: string;
  block?: string; // nearest data-artifact-key, including non-answerable blocks
};
export type ElementTarget = {
  type: "ElementSelector"; tag: string; block?: string; elementKey?: string;
  nodeId?: string; rowKey?: string; columnKey?: string; label?: string;
};
export type Anchor = TextAnchor | ElementTarget;
export type ReviewSubmission = { id: string; createdAt: string; final: boolean; items: { id: string; anchor: Anchor; text: string }[] };
export const anchorLabel = (anchor: Anchor): string => anchor.type === "TextQuoteSelector" ? anchor.exact : anchor.label ?? anchor.elementKey ?? anchor.nodeId ?? anchor.rowKey ?? `Unkeyed ${anchor.tag}`;
export type DocumentComment = {
  id: number; email: string; created_at: string; round: number;
  key: string | null; anchor: Anchor; text: string;
};
export type AnchorActivation = {
  commentId: number; block: string | null; key: string | null; quote: string; detached: boolean;
};
declare global {
  interface WindowEventMap {
    "artifacts-anchor": CustomEvent<AnchorActivation>;
    "artifacts-change": CustomEvent<{ key: string; kind: "added" | "updated" | "removed"; summary: string }>;
  }
}
export type Init = {
  me: { email: string }; answers: Record<string, Record<string, unknown>>;
  theme: Theme; textSize: TextSize; round: number; keys: { key: string; label: string }[];
};
export type Tally = { locked: "answer first" } | {
  counts: Record<string, number>;
  answers: { id: number; email: string; created_at: string; body: Record<string, unknown> }[];
  comments: DocumentComment[];
};
export type Saved = { id: number; created_at: string };
export type Request = { version: typeof BRIDGE_VERSION; id: string } & (
  { type: "hello" } | { type: "save"; key: string; body: Record<string, unknown> } |
  { type: "tally"; key: string } | { type: "comment"; anchor: Anchor; text: string; key?: string } |
  { type: "comments" } | { type: "file"; name: string } |
  { type: "drafts"; value?: string } | { type: "review"; batch: ReviewSubmission }
);
export type Response = { version: typeof BRIDGE_VERSION; id: string } & (
  { type: "init"; value: Init } | { type: "saved"; value: Saved } |
  { type: "tally"; value: Tally } | { type: "comments"; value: DocumentComment[] } |
  { type: "file"; value: string } | { type: "drafts"; value: string } |
  { type: "review"; value: { id: string; deduplicated: boolean } } |
  { type: "error"; error: string; code?: "file_refused" }
);
export type AppearanceMessage = { version: typeof BRIDGE_VERSION; type: "appearance" } & Appearance;
const object = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const keys = (v: Record<string, unknown>, allowed: string[]) => Object.keys(v).every((key) => allowed.includes(key));
const key = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9._:-]{1,200}$/.test(v);
export function validAnchor(v: unknown): v is Anchor {
  if (object(v) && v.type === "ElementSelector") return keys(v, ["type", "tag", "block", "elementKey", "nodeId", "rowKey", "columnKey", "label"]) &&
    typeof v.tag === "string" && /^[a-z][a-z0-9-]{0,63}$/.test(v.tag) &&
    ["block", "elementKey", "nodeId", "rowKey", "columnKey"].every(name => v[name] === undefined || key(v[name])) &&
    (v.label === undefined || typeof v.label === "string" && v.label.length <= 200);
  return object(v) && keys(v, ["type", "exact", "prefix", "suffix", "block"]) && v.type === "TextQuoteSelector" &&
    typeof v.exact === "string" && !!v.exact.trim() && v.exact.length <= 4000 &&
    typeof v.prefix === "string" && v.prefix.length <= 64 && typeof v.suffix === "string" && v.suffix.length <= 64 &&
    (v.block === undefined || key(v.block));
}
export function validRequest(v: unknown): v is Request {
  if (!object(v) || v.version !== BRIDGE_VERSION || typeof v.id !== "string" || !/^[A-Za-z0-9-]{1,80}$/.test(v.id)) return false;
  const base = ["version", "id", "type"];
  switch (v.type) {
    case "drafts": return keys(v, [...base, "value"]) && (v.value === undefined || typeof v.value === "string" && v.value.length <= 200000);
    case "review": return keys(v, [...base, "batch"]) && validReviewSubmission(v.batch);
    case "hello": case "comments": return keys(v, base);
    case "save": return keys(v, [...base, "key", "body"]) && key(v.key) && object(v.body) && JSON.stringify(v.body).length <= 20000;
    case "tally": return keys(v, [...base, "key"]) && key(v.key);
    case "file": return keys(v, [...base, "name"]) && validFileName(v.name);
    case "comment": return keys(v, [...base, "anchor", "text", "key"]) && validAnchor(v.anchor) &&
      typeof v.text === "string" && !!v.text.trim() && v.text.length <= 20000 && (v.key === undefined || key(v.key));
    default: return false;
  }
}
export function validReviewSubmission(v: unknown): v is ReviewSubmission {
  return object(v) && keys(v, ["id", "createdAt", "final", "items"]) &&
    typeof v.id === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v.id) &&
    typeof v.createdAt === "string" && Number.isFinite(Date.parse(v.createdAt)) && typeof v.final === "boolean" &&
    Array.isArray(v.items) && v.items.length > 0 && v.items.length <= 100 &&
    new Set(v.items.map(item => item?.id)).size === v.items.length &&
    v.items.every(item => object(item) && keys(item, ["id", "anchor", "text"]) && typeof item.id === "string" && /^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(item.id) &&
      validAnchor(item.anchor) && typeof item.text === "string" && !!item.text.trim() && item.text.length <= 20000) && JSON.stringify(v).length <= 200000;
}
// Sandboxed documents always send origin "null". Neither origin nor shape alone proves the sender.
export function documentRequest(event: { source: unknown; origin: string; data: unknown }, frame: object | null): Request | null {
  return frame !== null && event.source === frame && event.origin === "null" && validRequest(event.data) ? event.data : null;
}
