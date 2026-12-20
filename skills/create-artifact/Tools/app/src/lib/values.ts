// Helpers for showing arbitrary JSON values from items and votes.
import { isObject } from "../../worker/definition";

export { isObject, pathGet } from "../../worker/definition";

// Leaf paths of a value. Arrays stay whole so they read as one cell.
export function flatten(v: unknown, prefix = "", out = new Map<string, unknown>()): Map<string, unknown> {
  if (isObject(v) && Object.keys(v).length) {
    for (const [k, x] of Object.entries(v)) flatten(x, prefix ? `${prefix}.${k}` : k, out);
  } else if (prefix) out.set(prefix, v);
  return out;
}

export type FieldComparison = { path: string; values: unknown[]; differs: boolean };

// Every leaf path across the given values, with whether the values disagree on it.
export function compare(values: unknown[]): FieldComparison[] {
  const flats = values.map((v) => flatten(v));
  const paths = [...new Set(flats.flatMap((m) => [...m.keys()]))];
  return paths.map((path) => {
    const vals = flats.map((m) => m.get(path));
    const differs = new Set(vals.map((x) => JSON.stringify(x ?? null))).size > 1;
    return { path, values: vals, differs };
  });
}

export const isEmptyValue = (v: unknown) =>
  v === null || v === undefined || v === "" || (Array.isArray(v) && v.length === 0);

export function formatValue(v: unknown): string {
  if (typeof v === "string") return v;
  if (Array.isArray(v)) return v.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(", ");
  return JSON.stringify(v);
}

// "outcome.amount_cents" -> "amount cents"; the last segment is what a reviewer scans for.
export const labelFor = (path: string) => (path.split(".").pop() ?? path).replace(/_/g, " ");

// One label per schema property, shared by the answer rows and the Instructions glossary.
export const propertyLabel = (key: string, property?: { title?: string }) => property?.title ?? labelFor(key);

export function readableDate(value: unknown): string | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}))?$/.test(value)) return null;
  const date = value.slice(0, 10);
  const parsed = new Date(`${date}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date
    ? parsed.toLocaleDateString("en-US", { dateStyle: "medium", timeZone: "UTC" }) : null;
}

// Keep exact producer strings in Case data; normal reading surfaces show words, dates and units.
export function readableText(value: string): string {
  return value
    .replace(/\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})\b/g, (iso) => readableDate(iso) ?? iso)
    .replace(/\b\d{4}-\d{2}-\d{2}\b/g, (date) => readableDate(date) ?? date)
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, (id) => `reference ${id.slice(0, 8)}`)
    .replace(/\b[0-9a-f]{32,}\b/gi, (id) => `reference ${id.slice(0, 8)}`)
    .replace(/(?<![\p{L}\p{N}_.,+-])([-+]?(?:\d{1,3}(?:,\d{3})+|\d+))(?:\s+|\s*-\s*)cents?\b/gu, (_, cents) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(Number(cents.replaceAll(",", "")) / 100))
    .replace(/\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/gi, (key) => key.replace(/_/g, " "));
}
