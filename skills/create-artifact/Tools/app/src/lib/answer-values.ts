// Form strings stay local; only parsed, schema-checked values are sent to the Worker.
import { activeSchema, agentAgreement, agreedValue, isObject, requiredMessage, schemaErrors, validateAnswer, valueRuleErrors, voteValue, type Definition, type Field, type Item, type SchemaProperty } from "../../worker/definition";

export type FormValues = Record<string, string>;

// The choices a select allows for this item. A single choice is applied without asking.
export const selectOptions = (field: Field, item: Item) => item.field_options?.[field.key] ?? field.options ?? [];

export function initialValues(fields: Field[], item: Item, saved: Record<string, unknown> | undefined): FormValues {
  return Object.fromEntries(fields.map((f) => {
    const opts = f.type === "select" ? selectOptions(f, item) : [];
    if (opts.length === 1) return [f.key, opts[0]];
    const v = saved?.[f.key];
    if (v !== undefined && v !== null) return [f.key, f.type === "json" ? JSON.stringify(v, null, 2) : String(v)];
    if (f.type === "select") return [f.key, f.default && opts.includes(f.default) ? f.default : f.required ? opts[0] ?? "" : ""];
    // A producer prefill replaces agent agreement entirely: only the values it names start filled in.
    if (item.prefill) {
      if (f.type !== "json") return [f.key, ""];
      if (!f.schema) return [f.key, Object.hasOwn(item.prefill, f.key) ? JSON.stringify(item.prefill[f.key].value, null, 2) : ""];
      const filled = Object.keys(f.schema.properties).flatMap((key) => {
        const entry = item.prefill![`${f.key}.${key}`];
        return entry ? [[key, entry.value]] : [];
      });
      return [f.key, filled.length ? JSON.stringify(Object.fromEntries(filled), null, 2) : ""];
    }
    // Prefill only properties every recorded agent vote agrees on; the reviewer confirms or edits them.
    if (f.type === "json" && f.schema && f.from_choice !== undefined) {
      const agreed = Object.entries(f.schema.properties).flatMap(([key]) => {
        const value = agreedValue(item, `${f.from_choice}.${key}`, f);
        return value === undefined ? [] : [[key, value]];
      });
      return [f.key, agreed.length ? JSON.stringify(Object.fromEntries(agreed), null, 2) : ""];
    }
    return [f.key, ""];
  }));
}

// Optional reviewer-only fields need no vote. Any supplied field must agree, and the
// complete candidate must pass the same parser as an edited answer before disclosure.
export function confirmationValues(def: Definition, item: Item): FormValues | null {
  if (agentAgreement(def, item).agree !== true || item.prefill) return null;
  const values = initialValues(def.form.fields, item, undefined);
  for (const field of def.form.fields) {
    const path = field.from_choice ?? field.key;
    const supplied = (item.options ?? []).some((option) => !option.advisory && option.value != null && voteValue(option, path) !== undefined);
    if (!supplied) continue;
    const value = agreedValue(item, path, field);
    if (value === undefined) return null;
    values[field.key] = field.type === "json" ? JSON.stringify(value, null, 2) : value === null ? "" : String(value);
  }
  const parsed = parseAnswer(def.form.fields, values, item);
  if (Object.keys(parsed.errors).length) return null;
  const choice = def.form.choose === "required" ? item.options?.find((option) => !option.advisory && option.value != null)?.id ?? null : null;
  try {
    validateAnswer({ choice, fields: parsed.fields }, def, item);
  } catch {
    return null; // Ineligible for confirmation; the full form retains normal validation feedback.
  }
  return values;
}

export function parseAnswer(fields: Field[], values: FormValues, item?: Item) {
  const out: Record<string, unknown> = {};
  const errors: Record<string, string> = {};
  for (const f of fields) {
    // An empty required structured answer is an empty object, so each required property says what to enter.
    const raw = values[f.key]?.trim() || (f.required && f.type === "json" && f.schema ? "{}" : "");
    if (!raw) {
      if (f.required) errors[f.key] = requiredMessage({ type: f.type, label: f.label ?? f.key });
      continue;
    }
    if (f.type === "json") {
      try {
        const value: unknown = JSON.parse(raw);
        if (f.schema) {
          // Properties outside the answered structure are dropped, exactly as the Worker drops them.
          const settled = activeSchema(f, value, item);
          Object.assign(errors, schemaErrors(settled.schema, settled.value, f.key), valueRuleErrors(f, settled.value, f.key));
          out[f.key] = settled.value;
        } else out[f.key] = value;
      } catch {
        errors[f.key] = "Not valid JSON. Check quotes and commas.";
      }
    } else if (f.type === "number") {
      const n = Number(raw);
      if (Number.isFinite(n)) out[f.key] = n;
      else errors[f.key] = "Enter a number.";
    } else out[f.key] = values[f.key];
  }
  return { fields: out, errors };
}

export function jsonObject(raw: string): Record<string, unknown> | null {
  if (!raw.trim()) return {};
  try {
    const value: unknown = JSON.parse(raw);
    return isObject(value) ? value : null;
  } catch {
    return null;
  }
}

// Invalid numeric drafts remain strings so validation can explain them without losing input.
export function propertyValue(property: SchemaProperty, text: string): unknown {
  const types = Array.isArray(property.type) ? property.type : [property.type];
  if (types.includes("array")) return text.split(/[,\n]/).map((entry) => entry.trim()).filter(Boolean);
  if (types.includes("integer") || types.includes("number")) {
    if (!text.trim()) return undefined;
    if (!/^-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(text) || text.endsWith(".")) return text;
    const number = Number(text);
    return Number.isFinite(number) ? number : text;
  }
  return text;
}

// Money is typed in dollars and stored as integer cents, without floating-point rounding. Anything that is not
// a plain dollar amount with at most two decimals stays text, so validation can explain it without losing input.
export function centsFromDollars(text: string): number | string | undefined {
  const trimmed = text.trim();
  if (!trimmed) return undefined;
  if (!/^-?(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(trimmed)) return text;
  const [whole = "", fraction = ""] = trimmed.replace("-", "").split(".");
  const cents = Number(whole || "0") * 100 + Number(fraction.padEnd(2, "0"));
  return trimmed.startsWith("-") ? -cents : cents;
}

export function updateProperty(raw: string, key: string, value: unknown): string {
  const object = jsonObject(raw);
  if (!object) return raw;
  const next = { ...object, [key]: value };
  if (value === undefined) delete next[key];
  return JSON.stringify(next, null, 2);
}

export type RecordTarget = { field: string; property: string; source: NonNullable<Field["options_from"]>[string] };
export function recordTargets(fields: Field[], values: FormValues, item: Item): RecordTarget[] {
  return fields.flatMap((field) => {
    if (field.type !== "json" || !field.schema) return [];
    const value = jsonObject(values[field.key] ?? "");
    if (!value) return [];
    const active = activeSchema(field, value, item).schema.properties;
    const kind = field.value_rules && value[field.value_rules.property];
    const rule = field.value_rules && typeof kind === "string" ? field.value_rules.cases[kind] : undefined;
    return Object.entries(field.options_from ?? {}).flatMap(([property, source]) =>
      source.path === "case_context.records" && Object.hasOwn(active, property) &&
        (!field.value_rules || rule?.required.includes(property))
        ? [{ field: field.key, property, source }] : []);
  });
}
