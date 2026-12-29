// Map exported answers to caller-defined JSONL records with a small template language.
//
// A template is any JSON value. Inside it:
//   "$email" | "$created_at" | "$answer_id" | "$artifact_id" | "$round"   Worker-stamped metadata
//   "$item.<path>"     the item as loaded (e.g. "$item.key", "$item.data.case_id")
//   "$answer.<path>"   the submitted answer ("$answer.choice", "$answer.fields.rationale")
//   "$option.<path>"   the option the reviewer picked, or null ("$option.value.outcome")
//   {"$first": [t1, t2, ...]}   the first template that resolves to a non-null value
//   "$$text"           the literal string "$text"
// Anything else is copied as is. Unknown roots are errors, so typos fail loudly.
import { answerFlags, itemFlags, type Definition, type Item, pathGet } from "../app/worker/definition";
import { type RoundAnswerRow, type ExportRecord, latest } from "../app/worker/store";
import type { DocumentComment } from "../app/sdk/protocol";

export type ExportBundle = { artifact: Definition; items: Item[]; answers: RoundAnswerRow[]; comments?: DocumentComment[]; current_round: number; flags?: Record<string, string[]>; export: ExportRecord };

type Context = Record<string, unknown>;

const ROOTS = ["email", "created_at", "answer_id", "artifact_id", "round", "item", "answer", "option"];

function resolve(t: unknown, ctx: Context, validate = false): unknown {
  if (typeof t === "string") {
    if (t.startsWith("$$")) return t.slice(1);
    if (!t.startsWith("$")) return t;
    const [root, ...rest] = t.slice(1).split(".");
    if (!ROOTS.includes(root)) throw new Error(`unknown template root ${t}`);
    return pathGet(ctx[root], rest.join(".")) ?? null;
  }
  if (Array.isArray(t)) return t.map((x) => resolve(x, ctx, validate));
  if (typeof t === "object" && t !== null) {
    if ("$first" in t && Object.keys(t).length === 1) {
      const alts = t.$first;
      if (!Array.isArray(alts)) throw new Error("$first takes an array");
      for (const a of alts) {
        const v = resolve(a, ctx, validate);
        if (!validate && v !== null && v !== undefined) return v;
      }
      return null;
    }
    return Object.fromEntries(Object.entries(t).map(([k, v]) => [k, resolve(v, ctx, validate)]));
  }
  return t;
}

// Check every branch, including fallbacks that this bundle might never select.
export function validateTemplate(template: unknown): void {
  resolve(template, {}, true);
}

// Default: the newest answer per (item, reviewer) in the current round. `all` keeps every round.
export function mapAnswers(bundle: ExportBundle, template: unknown, opts: { all?: boolean } = {}): unknown[] {
  const items = new Map(bundle.items.map((it) => [it.key, it]));
  const rows = opts.all ? bundle.answers : latest(bundle.answers.filter((row) => row.round === bundle.current_round));
  return rows.map((r) => {
    const item = items.get(r.item_key);
    if (!item) throw new Error(`answer ${r.id} names unknown item ${r.item_key}`);
    const option = r.body.choice ? (item.options ?? []).find((o) => o.id === r.body.choice) ?? null : null;
    const mapped = resolve(template, {
      email: r.email,
      created_at: r.created_at,
      answer_id: r.id,
      artifact_id: bundle.artifact.id,
      round: r.round,
      item,
      answer: r.body,
      option,
    });
    // Review annotations belong beside mapped content, never inside the persisted answer.
    if (mapped !== null && typeof mapped === "object" && !Array.isArray(mapped) &&
      (item.flags?.gold_error || item.flags?.invalid_vote || item.on_page === false || bundle.artifact.form.fields.some((field) => field.missing_flags || field.value_rules)))
      return { ...mapped, flags: [...itemFlags(item), ...answerFlags(bundle.artifact, r.body)], ...(item.on_page === false ? { on_page: false } : {}) };
    return mapped;
  });
}
