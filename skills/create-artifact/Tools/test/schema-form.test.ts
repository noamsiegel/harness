import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { type Definition, type Item, type ObjectSchema, activeSchema, answerFlags, agentAgreement, isObject, schemaErrors, validateAnswer, validateDefinition, validateItem } from "../app/worker/definition";
import { centsFromDollars, confirmationValues, initialValues, jsonObject, parseAnswer, propertyValue, updateProperty } from "../app/src/lib/answer-values";
import { createRequire } from "node:module";
import { AnswerForm } from "../app/src/components/answer-form";
import { filterQueue, Queue } from "../app/src/components/queue";
import { SidebarProvider } from "../app/src/components/ui/sidebar";

const appRequire = createRequire(new URL("../app/package.json", import.meta.url));
const { createElement } = appRequire("react");
const { renderToStaticMarkup } = appRequire("react-dom/server");

const schema: ObjectSchema = {
  type: "object",
  properties: {
    kind: { type: "string", enum: ["new_record", "exception"], title: "Treatment" },
    amount_cents: { type: ["integer", "null"], display: { format: "usd_cents" } },
    ratio: { type: "number" },
    notice_date: { type: ["string", "null"], format: "date" },
    account_id: { type: "string", display: { identity: true } },
    notice_ids: { type: "array", items: { type: "string" }, display: { summary: "count" } },
  },
  required: ["kind", "amount_cents", "notice_date", "account_id", "notice_ids"],
  additionalProperties: false,
};
const definition: Definition = {
  id: "schema-test", title: "Schema test", form: { choose: true, fields: [
    { key: "outcome", type: "json", required: true, schema, from_choice: "outcome" },
  ] },
};
const outcome = {
  kind: "new_record", amount_cents: 2500, ratio: 1.25, notice_date: "2026-11-24",
  account_id: "fake-account", notice_ids: ["fake-1", "fake-2"],
};
const item: Item = { key: "fake-line", options: [{ id: "a", value: { outcome } }] };

function parsed(value: unknown) {
  return parseAnswer(definition.form.fields, { outcome: JSON.stringify(value) });
}

describe("schema contract", () => {
  test("definition accepts the supported schema and the Worker preserves its typed object", () => {
    expect(validateDefinition(definition).form.fields[0].schema).toEqual(schema);
    expect(validateAnswer({ choice: "a", fields: { outcome } }, definition, item).fields.outcome).toEqual(outcome);
    expect(schemaErrors(schema, { ...outcome, amount_cents: null, notice_date: null })).toEqual({});
  });

  test("schema bounds apply identically to Worker answers and form drafts, including Unicode and null", () => {
    const bounded: ObjectSchema = { type: "object", additionalProperties: false, required: ["text", "score", "refs"], properties: {
      text: { type: ["string", "null"], minLength: 2 },
      score: { type: "number", maximum: 10 },
      refs: { type: "array", items: { type: "string" }, minItems: 2 },
    } };
    const def = validateDefinition({ id: "bounded", title: "Bounded", form: { fields: [{ key: "result", type: "json", schema: bounded }] } });
    const valid = { text: "😀a", score: 10, refs: ["a", "b"] };
    for (const value of [valid, { text: null, score: 9.5, refs: ["a", "b", "c"] }]) {
      expect(validateAnswer({ fields: { result: value } }, def, { key: "one" }).fields.result).toEqual(value);
      expect(parseAnswer(def.form.fields, { result: JSON.stringify(value) }).errors).toEqual({});
    }
    for (const [key, value, message] of [
      ["text", "😀", "Enter at least 2 characters."], ["score", 10.1, "Enter 10 or less."], ["refs", ["a"], "Enter at least 2 items."],
    ] as const) {
      const bad = { ...valid, [key]: value };
      expect(() => validateAnswer({ fields: { result: bad } }, def, { key: "one" })).toThrow(`result.${key}: ${message}`);
      const parsed = parseAnswer(def.form.fields, { result: JSON.stringify(bad) });
      expect(parsed.errors).toEqual({ [`result.${key}`]: message });
      const html = renderToStaticMarkup(createElement(AnswerForm, {
        fields: def.form.fields, item: { key: "one" }, values: { result: JSON.stringify(bad) },
        errors: parsed.errors, onChange() {}, onSubmit() {}, saving: false, status: "", onCitation() {}, onChoose() {}, chosen: null, hasSources: false, answered: false,
      }));
      expect(html).toContain(message);
    }
    for (const property of [
      { type: "string", minLength: -1 }, { type: "string", minLength: 1.5 }, { type: "number", minLength: 1 },
      { type: "array", items: { type: "string" }, minItems: -1 }, { type: "array", items: { type: "string" }, minItems: 1.5 }, { type: "string", minItems: 1 },
      { type: "string", maximum: 10 }, { type: "number", maximum: Infinity },
    ]) {
      expect(() => validateDefinition({ ...def, form: { fields: [{ key: "result", type: "json", schema: { ...bounded, required: [], properties: { value: property } } }] } })).toThrow();
    }
    expect(schemaErrors({ ...bounded, required: [], properties: {
      text: { type: "string", minLength: 0 }, refs: { type: "array", items: { type: "string" }, minItems: 0 },
    } }, { text: "", refs: [] })).toEqual({});
  });

  test("unsupported schema constraints fail closed", () => {
    const invalid: [unknown, string][] = [
      [{ ...schema, additionalProperties: true }, "additionalProperties false"],
      [{ ...schema, required: ["missing"] }, "distinct properties"],
      [{ ...schema, required: ["kind", "kind"] }, "distinct properties"],
      [{ ...schema, required: [], properties: { kind: { type: "string", pattern: "x" } } }, "unknown key pattern"],
      [{ ...schema, required: [], properties: { kind: { type: ["string", "number"] } } }, "one supported type"],
      [{ ...schema, required: [], properties: { kind: { type: "string", enum: [1] } } }, "enum value"],
      [{ ...schema, required: [], properties: { kind: { type: "array", items: { type: "number" } } } }, "items must be strings"],
      [{ ...schema, $defs: {} }, "unknown key $defs"],
    ];
    for (const [bad, error] of invalid) {
      expect(() => validateDefinition({ ...definition, form: { fields: [{ key: "outcome", type: "json", schema: bad }] } })).toThrow(error);
    }
    expect(() => validateDefinition({ ...definition, form: { fields: [{ key: "outcome", type: "text", schema }] } })).toThrow("json-only");
  });

  test("Worker and form reject missing, unknown and mistyped outcome properties", () => {
    const { kind: _kind, ...missing } = outcome;
    const invalid = [
      missing, { ...outcome, extra: true }, { ...outcome, amount_cents: 1.5 },
      { ...outcome, amount_cents: "25" }, { ...outcome, kind: "other" },
      { ...outcome, notice_ids: [1] }, { ...outcome, account_id: null },
      { ...outcome, notice_date: "2026-02-30" }, { ...outcome, notice_date: "11/24/2026" },
      [], null,
    ];
    for (const bad of invalid) {
      expect(Object.keys(parsed(bad).errors).length).toBeGreaterThan(0);
      expect(() => validateAnswer({ choice: "a", fields: { outcome: bad } }, definition, item)).toThrow();
    }
    expect(parsed({ ...outcome, notice_date: "2024-02-29" }).errors).toEqual({});
  });

  test("schema validation does not bypass identity, unknown-field or choice guards", () => {
    const body = { choice: "a", fields: { outcome } };
    expect(() => validateAnswer({ ...body, email: "spoof@example.com" }, definition, item)).toThrow("unknown key email");
    expect(() => validateAnswer({ ...body, fields: { outcome, extra: "x" } }, definition, item)).toThrow("unknown field extra");
    expect(() => validateAnswer({ ...body, choice: "unknown" }, definition, item)).toThrow("choice is not an option");
  });
});

describe("structured form parsing", () => {
  test("prefill and raw/form reads retain the complete object, including null and unknown properties", () => {
    const original = { ...outcome, amount_cents: null, extra: { retained: true } };
    const values = initialValues(definition.form.fields, item, { outcome: original });
    const raw = values.outcome;
    expect(jsonObject(raw)).toEqual(original);
    expect(parsed(original).fields.outcome).toEqual(original);
    expect(parsed(original).errors["outcome.extra"]).toContain("Unknown property");
    expect(jsonObject("{oops")).toBeNull();
    expect(jsonObject("[]")).toBeNull();
  });

  test("prefill and agreement use recorded non-advisory votes, ignoring key order and rationale", () => {
    const reordered = Object.fromEntries(Object.entries(outcome).reverse());
    const agreeing: Item = { key: "agree", options: [
      { id: "a", value: { outcome, rationale: "one" } }, { id: "b", value: { outcome: reordered, rationale: "two" } },
    ] };
    expect(agentAgreement(definition, agreeing)).toEqual({ recorded: 2, absent: 0, agree: true });
    expect(jsonObject(initialValues(definition.form.fields, agreeing, undefined).outcome)).toEqual(outcome);

    // An agent that was not asked is ignored; an advisory panel never counts toward agreement.
    const absent: Item = { key: "absent", options: [...agreeing.options!, { id: "c", value: null }] };
    expect(agentAgreement(definition, absent)).toEqual({ recorded: 2, absent: 1, agree: true });
    const advisory: Item = { key: "advisory", options: [...agreeing.options!, { id: "s", advisory: true, value: { outcome: { ...outcome, kind: "exception" } } }] };
    expect(agentAgreement(definition, advisory).agree).toBe(true);
    expect(jsonObject(initialValues(definition.form.fields, advisory, undefined).outcome)).toEqual(outcome);

    const differing: Item = { key: "differ", options: [
      { id: "a", value: { outcome } }, { id: "b", value: { outcome: { ...outcome, amount_cents: 2600 } } },
    ] };
    expect(agentAgreement(definition, differing).agree).toBe(false);
    const { amount_cents: _, ...shared } = outcome;
    expect(jsonObject(initialValues(definition.form.fields, differing, undefined).outcome)).toEqual(shared);

    // One vote is not agreement: nothing is prefilled and the item stays out of both filters.
    expect(agentAgreement(definition, item).agree).toBeNull();
    expect(initialValues(definition.form.fields, item, undefined).outcome).toBe("");
    // A saved answer always wins over agent prefill.
    expect(jsonObject(initialValues(definition.form.fields, differing, { outcome: { kind: "exception" } }).outcome)).toEqual({ kind: "exception" });
  });

  test("numeric and list controls produce typed JSON without truncating invalid numbers", () => {
    expect(propertyValue(schema.properties.amount_cents, "2500")).toBe(2500);
    expect(propertyValue(schema.properties.ratio, "1.25")).toBe(1.25);
    expect(propertyValue(schema.properties.amount_cents, "1.5")).toBe(1.5);
    expect(propertyValue(schema.properties.amount_cents, "1oops")).toBe("1oops");
    expect(propertyValue(schema.properties.amount_cents, "1.")).toBe("1.");
    expect(propertyValue(schema.properties.amount_cents, "")).toBeUndefined();
    expect(propertyValue(schema.properties.notice_ids, " fake-1, fake-2\n fake-3 \n")).toEqual(["fake-1", "fake-2", "fake-3"]);
    expect(propertyValue(schema.properties.notice_ids, "")).toEqual([]);
    expect(propertyValue(schema.properties.account_id, "000123")).toBe("000123");
  });

  test("a correction clears its error while preserving every other error and property", () => {
    let raw = JSON.stringify({ ...outcome, amount_cents: "bad", notice_date: "2026-02-30" });
    expect(Object.keys(parseAnswer(definition.form.fields, { outcome: raw }).errors)).toEqual(["outcome.amount_cents", "outcome.notice_date"]);
    raw = updateProperty(raw, "amount_cents", propertyValue(schema.properties.amount_cents, "42"));
    expect(Object.keys(parseAnswer(definition.form.fields, { outcome: raw }).errors)).toEqual(["outcome.notice_date"]);
    raw = updateProperty(raw, "notice_date", "2026-11-24");
    expect(parseAnswer(definition.form.fields, { outcome: raw }).errors).toEqual({});
    expect(JSON.parse(raw)).toEqual({ ...outcome, amount_cents: 42 });
    expect(JSON.parse(updateProperty(raw, "amount_cents", null)).amount_cents).toBeNull();
    expect(JSON.parse(updateProperty(raw, "amount_cents", undefined))).not.toHaveProperty("amount_cents");
  });

  test("malformed raw JSON remains an error until corrected", () => {
    expect(parseAnswer(definition.form.fields, { outcome: "{oops" }).errors.outcome).toContain("Not valid JSON");
    expect(parsed(outcome).errors).toEqual({});
  });

  test("the fabricated screenshot votes all fit the dummy schema", () => {
    const dummy = validateDefinition(JSON.parse(readFileSync(new URL("../examples/dummy/artifact.json", import.meta.url), "utf8")));
    const items = readFileSync(new URL("../examples/dummy/items.jsonl", import.meta.url), "utf8").trim().split("\n").map((line) => JSON.parse(line) as Item);
    for (const fake of items) for (const option of fake.options ?? []) {
      if (!option.value) continue;
      if (!isObject(option.value)) throw new Error("Dummy vote must be an object");
      expect(schemaErrors(dummy.form.fields[0].schema!, option.value.outcome)).toEqual({});
    }
  });
});

test("agreed optional fields collapse without hiding required judgements or changing cents", () => {
  const formFields: Definition["form"]["fields"] = [{ key: "outcome", type: "json", from_choice: "outcome", schema: {
    type: "object", properties: {
      kind: { type: "string" }, amount_cents: { type: "integer", display: { format: "usd_cents" } }, category: { type: "string" }, missing: { type: "string" },
    }, required: ["kind"],
  } }];
  const shared = { kind: "new_record", amount_cents: 28900, category: "Fees & Fines" };
  const subject: Item = { key: "readability", options: [
    { id: "a", value: { outcome: shared } }, { id: "b", value: { outcome: shared } },
  ] };
  const values = initialValues(formFields, subject);
  const render = (errors = {}) => renderToStaticMarkup(createElement(AnswerForm, {
    fields: formFields, item: subject, values, errors, onChange() {}, onSubmit() {}, saving: false,
    status: null, onCitation() {}, onChoose() {}, chosen: null,
  }));
  const html = render();
  expect(html).toContain("Agreed: ");
  expect(html).toContain("$289.00");
  expect(html).toContain("Edit 2 agreed fields");
  expect(html).toContain('id="field-outcome-kind"');
  expect(html).toContain('id="field-outcome-missing"');
  expect(html).not.toContain('id="field-outcome-amount_cents"');
  expect(JSON.parse(values.outcome!).amount_cents).toBe(28900);
  expect(render({ "outcome.amount_cents": "Check amount" })).toContain('id="field-outcome-amount_cents"');
});

test("agreement summary labels values, groups nulls and hides identifiers; rationale stays expandable", () => {
  const formFields: Definition["form"]["fields"] = [
    { key: "outcome", type: "json", from_choice: "outcome", schema: {
      type: "object", properties: {
        account_id: { type: "string", display: { identity: true } }, line_key: { type: "string", display: { identity: true } }, kind: { type: "string", title: "Treatment" },
        notice_ids: { type: "array", title: "Notice IDs", items: { type: "string" }, display: { summary: "count" } },
        category: { type: ["string", "null"] }, subcategory: { type: ["string", "null"] },
      },
    } },
    { key: "rationale", type: "textarea", required: true },
  ];
  const outcome = { account_id: "account-hash", line_key: "line-hash", kind: "exception", notice_ids: ["full-notice-id"], category: null, subcategory: null };
  const subject: Item = { key: "summary", options: ["a", "b"].map((id) => ({
    id, value: { outcome }, note: `${id}: ${"Long explanation. ".repeat(40)}`,
  })) };
  const html = renderToStaticMarkup(createElement(AnswerForm, {
    fields: formFields, item: subject, values: initialValues(formFields, subject), errors: {},
    onChange() {}, onSubmit() {}, saving: false, status: null, onCitation() {}, onChoose() {}, chosen: null,
  }));
  const summary = html.slice(0, html.indexOf("<table")).replace(/<[^>]*>/g, "");
  expect(summary).toContain("Treatment: exception");
  expect(summary).toContain("Notice IDs: 1 reference");
  expect(summary).toContain("2 fields not set");
  expect(summary).not.toContain("account-hash");
  expect(summary).not.toContain("line-hash");
  expect(summary).not.toContain("full-notice-id");
  expect(summary).not.toContain("Not set");
  expect(html).toContain('title="full-notice-id"');
  expect(html.match(/\bline-clamp-3\b/g)).toHaveLength(2);
  expect(html).toContain('aria-label="More a rationale"');
  expect(html).toContain('data-review-fields=""');
  expect(html).toContain('data-review-footer=""');
  expect(html).not.toContain("sticky bottom-0");
});

test("only fields an agent supplied join the comparison table; a one-choice select is hidden and submitted", () => {
  const formFields: Definition["form"]["fields"] = [
    { key: "outcome", type: "json", from_choice: "outcome", required: true, schema: {
      type: "object", properties: { kind: { type: "string" }, reason: { type: ["string", "null"] } }, required: ["kind"], additionalProperties: false,
    } },
    { key: "rationale", type: "textarea", required: true },
    { key: "decision", label: "Decision", type: "select", required: true, options: ["accept", "reject"], help: "Reject only null-line subjects." },
  ];
  const def: Definition = { id: "rows", title: "Rows", form: { fields: formFields } };
  const open: Item = { key: "open", options: [
    { id: "a", value: { outcome: { kind: "new_record" }, rationale: "one" } },
    { id: "b", value: { outcome: { kind: "exception" }, rationale: "two" } },
  ] };
  const render = (subject: Item) => renderToStaticMarkup(createElement(AnswerForm, {
    fields: formFields, item: subject, values: initialValues(formFields, subject, undefined), errors: {},
    onChange() {}, onSubmit() {}, saving: false, status: null, onCitation() {}, onChoose() {}, chosen: null,
  }));
  const html = render(open);
  const table = html.slice(html.indexOf("<table"), html.indexOf("</table>"));
  const footer = html.slice(html.indexOf("data-review-footer"));
  expect(table).toContain('id="field-outcome-kind"');
  expect(table).toContain('id="field-rationale-rationale"');
  // A property no vote filled still belongs to its supplied structured field.
  expect(table).toContain('id="field-outcome-reason"');
  expect(table).not.toContain("field-decision");
  expect(footer).toContain('id="field-decision-decision"');
  expect(footer).toContain("Reject only null-line subjects.");
  // Free-text explanations always differ, so only the compared kind carries the hint.
  expect(table.match(/Agents differ: check the source/g)).toHaveLength(1);

  const narrowed: Item = { ...open, field_options: { decision: ["accept"] } };
  expect(render(narrowed)).not.toContain("field-decision");
  const values = initialValues(formFields, narrowed, { decision: "reject" });
  const { fields, errors } = parseAnswer(formFields, { ...values, outcome: JSON.stringify({ kind: "exception" }), rationale: "Checked the notice." });
  expect(errors).toEqual({});
  expect(fields.decision).toBe("accept");
  expect(validateAnswer({ choice: null, fields }, def, narrowed).fields.decision).toBe("accept");
});

test("money is typed in dollars and stored as exact integer cents", () => {
  expect(centsFromDollars("25")).toBe(2500);
  expect(centsFromDollars(" 25.5 ")).toBe(2550);
  expect(centsFromDollars("0.29")).toBe(29);
  expect(centsFromDollars("1.15")).toBe(115);
  expect(centsFromDollars(".05")).toBe(5);
  expect(centsFromDollars("-50.00")).toBe(-5000);
  expect(centsFromDollars("")).toBeUndefined();
  // Sub-cent or malformed input stays text so the schema check names it instead of rounding it away.
  expect(centsFromDollars("1.234")).toBe("1.234");
  expect(centsFromDollars("$25")).toBe("$25");
});

test("a boolean property is a Yes/No select that stores true, false or null", () => {
  const flags: ObjectSchema = { type: "object", properties: { stated: { type: "boolean" }, known: { type: ["boolean", "null"] } }, required: ["stated", "known"], additionalProperties: false };
  const fields: Definition["form"]["fields"] = [{ key: "outcome", type: "json", required: true, from_choice: "outcome", schema: flags }];
  const def = validateDefinition({ id: "flags", title: "Flags", form: { fields } });
  const subject: Item = { key: "flags", options: [{ id: "a", value: { outcome: { stated: true, known: null } } }, { id: "b", value: { outcome: { stated: false, known: false } } }] };
  const html = renderToStaticMarkup(createElement(AnswerForm, {
    fields, item: subject, values: initialValues(fields, subject), errors: {}, onChange() {}, onSubmit() {}, saving: false, status: null, onCitation() {}, onChoose() {}, chosen: null,
  }));
  const select = (id: string) => html.slice(html.indexOf(`id="${id}"`), html.indexOf("</select>", html.indexOf(`id="${id}"`)));
  expect(select("field-outcome-stated")).toContain('value="true">Yes<');
  expect(select("field-outcome-stated")).toContain('value="false">No<');
  expect(select("field-outcome-stated")).not.toContain('value="null"');
  expect(select("field-outcome-known")).toContain('value="null">Not set<');
  for (const answer of [{ stated: true, known: null }, { stated: false, known: true }]) {
    expect(parseAnswer(fields, { outcome: JSON.stringify(answer) }).fields.outcome).toEqual(answer);
    expect(validateAnswer({ choice: null, fields: { outcome: answer } }, def, subject).fields.outcome).toEqual(answer);
  }
  expect(parseAnswer(fields, { outcome: JSON.stringify({ stated: "true", known: null }) }).errors["outcome.stated"]).toBe("Choose Yes or No.");
  expect(() => validateAnswer({ choice: null, fields: { outcome: { stated: null, known: null } } }, def, subject)).toThrow("null is not allowed");
  expect(() => validateDefinition({ ...def, form: { fields: [{ ...fields[0], schema: { ...flags, required: [], properties: { stated: { type: "boolean", enum: [true] } } } }] } })).toThrow("enum needs scalar");
});

test("nullable date controls stay editable and long-form control type is fixed at mount", () => {
  const form = renderToStaticMarkup(createElement(AnswerForm, {
    fields: definition.form.fields, item, values: { outcome: JSON.stringify({ ...outcome, notice_date: null }) },
    errors: {}, onChange() {}, onSubmit() {}, saving: false, status: null, onCitation() {}, onChoose() {}, chosen: null, hasSources: false,
  }));
  const dateInput = form.match(/<input[^>]*id="field-outcome-notice_date"[^>]*>/)?.[0];
  expect(dateInput).toBeDefined();
  expect(dateInput).toContain('type="date"');
  expect(dateInput).not.toMatch(/\sdisabled(?:[=\s>])/);
  const source = readFileSync(new URL("../app/src/components/answer-form.tsx", import.meta.url), "utf8");
  expect(source).toContain("const [longForm] = useState(multiline)");
});

test("structured agent values have whitespace break opportunities without changing their JSON", () => {
  const fields: Definition["form"]["fields"] = [{ key: "details", type: "json", from_choice: "details" }];
  const details = [{ page_start: 1, page_end: 2, role: "original" }];
  const subject: Item = { key: "structured-value", options: [{ id: "a", value: { details } }] };
  const html = renderToStaticMarkup(createElement(AnswerForm, {
    fields, item: subject, values: {}, errors: {}, onChange() {}, onSubmit() {}, saving: false, status: null, onCitation() {}, onChoose() {}, chosen: null,
  }));
  expect(html).toContain('&quot;role&quot;: &quot;original&quot;');
  expect(html).toContain('[\n  {\n');
  expect(details).toEqual([{ page_start: 1, page_end: 2, role: "original" }]);
});

describe("structure-driven requirements", () => {
  // Shaped like the letter page: the reviewer answers the event count, and only those events' fields apply.
  const outcome: ObjectSchema = { type: "object", additionalProperties: false, properties: {
    letter_count: { type: "integer", enum: [0, 1] },
    letter_1_event_count: { type: "integer", enum: [1, 2] },
    letter_1_event_1_status: { type: "string" },
    letter_1_event_2_status: { type: "string" },
    letter_1_event_2_assessed_cents: { type: ["integer", "null"], minimum: 0 },
  }, required: ["letter_count", "letter_1_event_count", "letter_1_event_1_status", "letter_1_event_2_status", "letter_1_event_2_assessed_cents"] };
  const fields: Definition["form"]["fields"] = [{ key: "outcome", type: "json", required: true, from_choice: "outcome", schema: outcome, active_when: {
    letter_1_event_count: { property: "letter_count", min: 1 },
    letter_1_event_1_status: { property: "letter_1_event_count", min: 1 },
    letter_1_event_2_status: { property: "letter_1_event_count", min: 2 },
    letter_1_event_2_assessed_cents: { property: "letter_1_event_count", min: 2 },
  } }];
  const def = validateDefinition({ id: "structure", title: "Structure", form: { fields } });
  // One voter proposed a second event; the others did not.
  const subject = validateItem({ key: "structure", options: [
    { id: "a", value: { outcome: { letter_count: 1, letter_1_event_count: 1, letter_1_event_1_status: "assessed" } } },
    { id: "b", value: { outcome: { letter_count: 1, letter_1_event_count: 2, letter_1_event_1_status: "assessed", letter_1_event_2_status: "threatened", letter_1_event_2_assessed_cents: 500 } } },
  ], prefill: { "outcome.letter_count": { value: 1, note: "2 of 2 voters agree" } } }, def);
  const save = (answer: object) => validateAnswer({ choice: null, fields: { outcome: answer } }, def, subject);

  test("the reviewer selects 1 event: the save succeeds and any event 2 values are dropped", () => {
    const answer = { letter_count: 1, letter_1_event_count: 1, letter_1_event_1_status: "assessed", letter_1_event_2_status: "threatened" };
    const expected = { letter_count: 1, letter_1_event_count: 1, letter_1_event_1_status: "assessed" };
    expect(save(answer).fields.outcome).toEqual(expected);
    expect(parseAnswer(fields, { outcome: JSON.stringify(answer) })).toEqual({ fields: { outcome: expected }, errors: {} });
  });

  test("the reviewer selects 2 events: the save fails until event 2 is answered, on client and Worker alike", () => {
    const answer = { letter_count: 1, letter_1_event_count: 2, letter_1_event_1_status: "assessed" };
    expect(() => save(answer)).toThrow("outcome.letter_1_event_2_status");
    expect(Object.keys(parseAnswer(fields, { outcome: JSON.stringify(answer) }).errors)).toEqual(["outcome.letter_1_event_2_status", "outcome.letter_1_event_2_assessed_cents"]);
    expect(() => save({ ...answer, letter_1_event_2_status: "threatened", letter_1_event_2_assessed_cents: -1 })).toThrow("Enter 0 or more.");
    expect(save({ ...answer, letter_1_event_2_status: "threatened", letter_1_event_2_assessed_cents: null }).fields.outcome).toHaveProperty("letter_1_event_2_status", "threatened");
    // A letter count of 0 deactivates the whole chain beneath it.
    expect(save({ letter_count: 0, letter_1_event_count: 2 }).fields.outcome).toEqual({ letter_count: 0 });
  });

  test("only the answered structure's rows render, and only the producer prefill starts filled in", () => {
    const values = initialValues(fields, subject, undefined);
    expect(JSON.parse(values.outcome!)).toEqual({ letter_count: 1 });
    const render = (raw: string) => renderToStaticMarkup(createElement(AnswerForm, {
      fields, item: subject, values: { outcome: raw }, errors: {}, onChange() {}, onSubmit() {}, saving: false, status: null, onCitation() {}, onChoose() {}, chosen: null,
    }));
    const one = render(values.outcome!);
    expect(one).toContain('id="field-outcome-letter_1_event_count"');
    expect(one).not.toContain('id="field-outcome-letter_1_event_1_status"');
    expect(one).toContain("Prefilled: 2 of 2 voters agree");
    const two = render(JSON.stringify({ letter_count: 1, letter_1_event_count: 2 }));
    expect(two).toContain('id="field-outcome-letter_1_event_2_status"');
  });

  test("prefill and conditions that name no schema property fail closed", () => {
    expect(() => validateItem({ key: "bad", prefill: { "outcome.missing": { value: 1, note: "n" } } }, def)).toThrow("names no json field or schema property");
    expect(() => validateItem({ key: "bad", prefill: { "outcome.letter_count": { value: 3, note: "n" } } }, def)).toThrow("does not fit the schema");
    expect(() => validateItem({ key: "bad", prefill: { "outcome.letter_count": { value: 1, note: "" } } }, def)).toThrow("needs a value and a note");
    expect(() => validateDefinition({ ...def, form: { fields: [{ ...fields[0], active_when: { missing: { property: "letter_count", min: 1 } } }] } })).toThrow("names no schema property");
    expect(() => validateDefinition({ ...def, form: { fields: [{ ...fields[0], active_when: { letter_1_event_count: { property: "letter_1_event_1_status", min: 1 } } }] } })).toThrow("integer schema property");
    expect(() => validateDefinition({ ...def, form: { fields: [{ ...fields[0], active_when: {
      letter_count: { property: "letter_1_event_count", min: 1 }, letter_1_event_count: { property: "letter_count", min: 1 },
    } }] } })).toThrow("cycle");
  });
});

describe("producer-declared dependent choices and missing-value flags", () => {
  const field: Definition["form"]["fields"][number] = {
    key: "outcome", type: "json", required: true, from_choice: "outcome",
    schema: { type: "object", additionalProperties: false, required: ["kind"], properties: {
      kind: { type: "string", enum: ["new_record", "exception"] },
      category: { type: ["string", "null"], enum: ["A", "B", null] },
      subcategory: { type: ["string", "null"], enum: ["Shared", "Empty", null] },
      record_reason: { type: ["string", "null"], enum: ["A reason", "B reason", null] },
    } },
    active_when: { record_reason: { property: "kind", equals: "new_record" } },
    dependent_options: {
      subcategory: { properties: ["category"], options: [{ when: ["A"], values: ["Shared", "Empty"] }, { when: ["B"], values: ["Shared"] }] },
      record_reason: { properties: ["category", "subcategory"], options: [
        { when: ["A", "Shared"], values: ["A reason"] }, { when: ["A", "Empty"], values: [] }, { when: ["B", "Shared"], values: ["B reason"] },
      ] },
    },
    missing_flags: { record_reason: "Record reason missing" },
  };
  const def = validateDefinition({ id: "dependent", title: "Dependent", form: { fields: [field] } });
  const subject: Item = { key: "dependent", options: [] };
  const legacy = { kind: "new_record", category: "A", subcategory: "Shared" };
  const body = (outcome: unknown) => ({ choice: null, fields: { outcome } });
  const save = (outcome: unknown) => validateAnswer(body(outcome), def, subject);
  const render = (outcome: unknown) => renderToStaticMarkup(createElement(AnswerForm, {
    fields: [field], item: subject, values: { outcome: JSON.stringify(outcome) }, errors: {}, onChange() {}, onSubmit() {},
    saving: false, status: null, onCitation() {}, onChoose() {}, chosen: null, hasSources: false,
  }));

  test("client and Worker accept only parent-qualified choices, keep nulls, drop inactive fields", () => {
    const consistent = { ...legacy, record_reason: "A reason" };
    expect(save(consistent)).toEqual(body(consistent));
    expect(parseAnswer([field], { outcome: JSON.stringify(consistent) }).errors).toEqual({});
    expect(() => save({ ...legacy, record_reason: "B reason" })).toThrow("outcome.record_reason");
    expect(parseAnswer([field], { outcome: JSON.stringify({ ...legacy, record_reason: "B reason" }) }).errors["outcome.record_reason"]).toBe("Choose one of the listed values.");
    expect(() => save({ ...legacy, category: "B", subcategory: "Empty" })).toThrow("outcome.subcategory");
    expect(save({ ...legacy, record_reason: null }).fields.outcome).toHaveProperty("record_reason", null);
    const inactive = { ...legacy, kind: "exception", record_reason: "not even in the enum" };
    expect(save(inactive)).toEqual(body({ ...legacy, kind: "exception" }));
    expect(parseAnswer([field], { outcome: JSON.stringify(inactive) })).toEqual({ fields: { outcome: { ...legacy, kind: "exception" } }, errors: {} });
    expect(save(legacy)).toEqual(body(legacy)); // Optional remains optional.
  });

  test("rendered choices follow parents and empty reason lists have a noninteractive empty state", () => {
    const markup = render(legacy);
    expect(markup).toContain(">A reason</option>");
    expect(markup).not.toContain(">B reason</option>");
    expect(render({ ...legacy, category: "B" })).not.toContain(">Empty</option>");
    expect(render({ ...legacy, kind: "exception" })).not.toContain('id="field-outcome-record_reason"');
    expect(render({ ...legacy, subcategory: "Empty" })).toContain("No choices for the selected values.");
    expect(activeSchema(field, { ...legacy, subcategory: "Empty" }).schema.properties.record_reason.enum).toEqual([null]);
    expect(() => save({ ...legacy, subcategory: "Empty", record_reason: "A reason" })).toThrow("outcome.record_reason");
    expect(render({ ...legacy, record_reason: "old saved reason" })).toContain("old saved reason (not in current choices)");
  });

  test("flags use only the current declaration and persisted value, without mutating or validating answers", () => {
    const answer = body(legacy);
    const bytes = JSON.stringify(answer);
    expect(answerFlags(def, answer)).toEqual(["Record reason missing"]);
    expect(answerFlags(def, body({ ...legacy, record_reason: null }))).toEqual(["Record reason missing"]);
    expect(answerFlags(def, body({ ...legacy, record_reason: "A reason" }))).toEqual([]);
    expect(answerFlags(def, body({ ...legacy, kind: "exception" }))).toEqual([]);
    expect(answerFlags(def, body({ ...legacy, subcategory: "Empty" }))).toEqual([]);
    expect(answerFlags(def, null)).toEqual([]);
    const withoutFlag = { ...field, missing_flags: undefined };
    expect(answerFlags({ ...def, form: { fields: [withoutFlag] } }, answer)).toEqual([]);
    expect(answerFlags({ ...def, form: { fields: [] } }, answer)).toEqual([]);
    expect(JSON.stringify(answer)).toBe(bytes);
  });

  test("invalid producer declarations fail closed at the definition boundary", () => {
    const check = (changes: Record<string, unknown>) => () => validateDefinition({ ...def, form: { fields: [{ ...field, ...changes }] } });
    expect(check({ active_when: { record_reason: { property: "kind", equals: "unknown" } } })).toThrow("equals");
    expect(check({ active_when: { record_reason: { property: "kind", equals: "new_record", min: 1 } } })).toThrow("equals");
    expect(check({ active_when: { record_reason: { property: "unknown", equals: "new_record" } } })).toThrow("schema property");
    expect(check({ missing_flags: { unknown: "Missing" } })).toThrow("missing_flags");
    expect(check({ missing_flags: { record_reason: "" } })).toThrow("missing_flags");
    for (const dependency of [
      { properties: ["unknown"], options: [{ when: ["A"], values: [] }] },
      { properties: ["category", "category"], options: [] },
      { properties: ["category"], options: [{ when: ["A", "B"], values: [] }] },
      { properties: ["category"], options: [{ when: ["unknown"], values: [] }] },
      { properties: ["category"], options: [{ when: ["A"], values: ["unknown"] }] },
      { properties: ["category"], options: [{ when: ["A"], values: ["A reason", "A reason"] }] },
      { properties: ["category"], options: [{ when: ["A"], values: [] }, { when: ["A"], values: [] }] },
    ]) expect(check({ dependent_options: { record_reason: dependency } })).toThrow("dependent_options");
  });
});

describe("producer per-kind requirements and item-sourced choices", () => {
  const kinds = ["covered_by_record", "covered_by_schedule", "new_record", "not_billable", "reverses", "exception"];
  const field: Definition["form"]["fields"][number] = {
    key: "outcome", type: "json", required: true, schema: {
      type: "object", additionalProperties: false, required: ["kind"], properties: {
        kind: { type: "string", enum: kinds },
        record_id: { type: ["string", "null"], title: "Record ID" },
        not_billable: { type: ["string", "null"], enum: ["payment", "credit", "pre_ownership", null], title: "Not billable" },
        reason: { type: ["string", "null"], enum: ["unclassified_line", "possible_prior_record", null], title: "Exception reason" },
        reverses_line_key: { type: ["string", "null"] }, line_key: { type: ["string", "null"] },
        amount_cents: { type: ["integer", "null"] }, category: { type: ["string", "null"] },
        notice_date: { type: ["string", "null"], format: "date" },
        outcome_class: { type: "string", enum: ["late_fee", "unknown"], title: "Record type" },
        record_reason: { type: ["string", "null"] },
      },
    },
    value_rules: { property: "kind", cases: {
      covered_by_record: { required: ["record_id"], forbidden: ["record_reason"] },
      covered_by_schedule: { required: ["record_id"], forbidden: ["record_reason"] },
      new_record: { required: ["line_key", "amount_cents", "category", "notice_date", "outcome_class"], excluded: { outcome_class: ["unknown"] } },
      not_billable: { required: ["not_billable"], forbidden: ["record_reason"] },
      reverses: { required: ["reverses_line_key"], forbidden: ["record_reason"] },
      exception: { required: ["reason"], forbidden: ["record_reason"] },
    } },
    active_when: { record_reason: { property: "kind", equals: "new_record" } },
    options_from: { record_id: { path: "case_context.records", value: "record_id", label: [
      { path: "amount_cents", format: "usd_cents" }, { path: "notice_date" }, { path: "subcategory" },
    ] } },
  };
  const def = validateDefinition({ id: "kind-rules", title: "Rules", form: { fields: [field] } });
  const subject = validateItem({ key: "synthetic", data: { case_context: { records: [
    { record_id: "exact-synthetic-id", amount_cents: 2512, notice_date: "2026-01-01", subcategory: "Synthetic subcategory" },
  ] } } }, def);
  const body = (outcome: unknown) => ({ choice: null, fields: { outcome } });
  const newRecord = { kind: "new_record", line_key: "line", amount_cents: 0, category: "Synthetic category", notice_date: "2026-01-01", outcome_class: "late_fee" };

  test("every producer kind refuses absent and null required values in both save paths, but flags old answers", () => {
    for (const [kind, key, label] of [
      ["covered_by_record", "record_id", "Record ID"], ["covered_by_schedule", "record_id", "Record ID"],
      ["not_billable", "not_billable", "Not billable"], ["reverses", "reverses_line_key", "reverses line key"],
      ["exception", "reason", "Exception reason"],
    ]) {
      for (const value of [{ kind }, { kind, [key]: null }]) {
        const answer = body(value);
        const raw = JSON.stringify(answer);
        expect(() => validateAnswer(answer, def, subject)).toThrow(`outcome.${key}`);
        expect(parseAnswer([field], { outcome: JSON.stringify(value) }, subject).errors[`outcome.${key}`]).toStartWith("Required:");
        expect(answerFlags(def, answer)).toEqual([`Incomplete: ${kind.replace(/_/g, " ")} needs ${label}`]);
        expect(JSON.stringify(answer)).toBe(raw);
      }
    }
    expect(validateAnswer(body({ kind: "covered_by_record", record_id: "exact-synthetic-id" }), def, subject).fields.outcome).toEqual({ kind: "covered_by_record", record_id: "exact-synthetic-id" });
    expect(() => validateAnswer(body({ kind: "covered_by_record", record_id: "fabricated-id" }), def, subject)).toThrow("outcome.record_id");
    expect(validateAnswer(body({ kind: "not_billable", not_billable: "payment" }), def, subject).fields.outcome).toHaveProperty("not_billable", "payment");
    expect(validateAnswer(body({ kind: "exception", reason: "unclassified_line", not_billable: "payment" }), def, subject).fields.outcome).toHaveProperty("not_billable", "payment");
    expect(answerFlags(def, body({ kind: "__proto__" }))).toEqual([]);
    const liveShapes = [
      ...Array.from({ length: 3 }, () => ({ kind: "covered_by_record", record_id: null })),
      { kind: "exception", reason: null, not_billable: "payment" },
      ...Array.from({ length: 3 }, () => ({ kind: "not_billable", not_billable: "payment" })),
      { kind: "covered_by_record", record_id: "exact-synthetic-id" },
    ];
    expect(liveShapes.map((value) => answerFlags(def, body(value)).length > 0)).toEqual([true, true, true, true, false, false, false, false]);
  });

  test("new records need their full required tuple and a known outcome class; record reason stays optional", () => {
    expect(validateAnswer(body(newRecord), def, subject)).toEqual(body(newRecord));
    for (const key of ["line_key", "amount_cents", "category", "notice_date", "outcome_class"]) {
      const missing: Record<string, unknown> = { ...newRecord }; delete missing[key];
      expect(() => validateAnswer(body(missing), def, subject)).toThrow(`outcome.${key}`);
      expect(parseAnswer([field], { outcome: JSON.stringify(missing) }, subject).errors[`outcome.${key}`]).toStartWith("Required:");
    }
    expect(() => validateAnswer(body({ ...newRecord, outcome_class: "unknown" }), def, subject)).toThrow("outcome.outcome_class");
    expect(parseAnswer([field], { outcome: JSON.stringify({ ...newRecord, outcome_class: "unknown" }) }, subject).errors["outcome.outcome_class"]).toContain("allowed");
    expect(answerFlags(def, body({ ...newRecord, outcome_class: "unknown" }))).toEqual(["Incomplete: new record needs Record type"]);
    const inactive = { kind: "exception", reason: "unclassified_line", record_reason: "old stray reason" };
    expect(answerFlags(def, body(inactive))).toEqual(["Incomplete: exception needs record reason"]);
    expect(validateAnswer(body(inactive), def, subject)).toEqual(body({ kind: "exception", reason: "unclassified_line" }));
  });

  test("record choices use exact item identities with human-readable labels and enum controls remain selects", () => {
    const markup = renderToStaticMarkup(createElement(AnswerForm, {
      fields: [field], item: subject, values: { outcome: JSON.stringify({ kind: "covered_by_record" }) }, errors: {},
      onChange() {}, onSubmit() {}, saving: false, status: null, onCitation() {}, onChoose() {}, chosen: null, hasSources: false,
    }));
    expect(markup).toContain("$25.12 · Jan 1, 2026 · Synthetic subcategory");
    expect(markup).not.toContain(">exact-synthetic-id</option>");
    expect(markup).toContain('id="field-outcome-record_id"');
    expect(markup).toContain('id="field-outcome-not_billable"');
    expect(markup).toContain(">payment</option>");
    expect(markup).toContain(">unclassified line</option>");
    expect(activeSchema(field, { kind: "covered_by_record" }, subject).schema.required).toContain("record_id");
    expect(() => validateItem({ ...subject, data: { case_context: { records: [{ record_id: "dup" }, { record_id: "dup" }] } } }, def)).toThrow("distinct");
    expect(() => validateItem({ ...subject, data: { case_context: { records: {} } } }, def)).toThrow("array");
    expect(parseAnswer([field], { outcome: JSON.stringify({ kind: "covered_by_record", record_id: "exact-synthetic-id" }) }, { key: "no-source" }).errors["outcome.record_id"]).toContain("listed");
  });

  test("flagged filter includes answered incomplete items independently of agent agreement and renders their badge", () => {
    const items = [{ key: "flagged", agents: { recorded: 2, absent: 0, agree: true } }, { key: "complete" }];
    const status = [
      { key: "flagged", mine: true, reviewers: 1, agree: null, flags: ["Incomplete: covered by record needs Record ID"] },
      { key: "complete", mine: true, reviewers: 1, agree: null, flags: [] },
    ];
    expect(filterQueue(items, status, "flagged").map((item) => item.key)).toEqual(["flagged"]);
    expect(filterQueue(items, status, "all")).toEqual(items);
    expect(filterQueue(items, status, "agree").map((item) => item.key)).toEqual(["flagged"]);
    expect(filterQueue(items, status, "differ")).toEqual([]);
    const markup = renderToStaticMarkup(createElement(SidebarProvider, { open: true },
      createElement(Queue, { items, status, current: "flagged", onOpen() {} })));
    expect(markup).toContain("Incomplete: covered by record needs Record ID");
  });

  test("malformed rule and item-choice declarations are rejected on definition load", () => {
    const check = (change: object) => () => validateDefinition({ ...def, form: { fields: [{ ...field, ...change }] } });
    expect(check({ value_rules: { property: "missing", cases: {} } })).toThrow("value_rules");
    expect(check({ value_rules: { property: "kind", cases: { covered_by_record: { required: ["missing"] } } } })).toThrow("value_rules");
    expect(check({ value_rules: { property: "kind", cases: { new_record: { required: [], excluded: { outcome_class: ["invented"] } } } } })).toThrow("excluded");
    expect(check({ options_from: { missing: field.options_from!.record_id } })).toThrow("options_from");
    expect(check({ options_from: { record_id: { ...field.options_from!.record_id, path: "../bad" } } })).toThrow("options_from");
  });
});

test("gold-error membership filter applies independently of answers and agent agreement", () => {
  const items = [{ key: "gold", flags: { gold_error: true }, agents: { recorded: 2, absent: 0, agree: true } }, { key: "ordinary" }];
  expect(filterQueue(items, [], "gold_error").map((item) => item.key)).toEqual(["gold"]);
  expect(filterQueue(items, [], "all")).toEqual(items);
});

test("the out-of-list vote filter includes unanswered producer-flagged items", () => {
  const items = [{ key: "flagged", flags: { invalid_vote: true } }, { key: "plain" }];
  expect(filterQueue(items, [], "invalid_vote").map((item) => item.key)).toEqual(["flagged"]);
});

test("identical out-of-list values stay reviewable without blocking agreement on valid properties", () => {
  const subject: Item = { key: "synthetic-old-list", options: ["a", "b"].map((id) => ({ id, value: { outcome: { ...outcome, kind: "retired_value" } } })) };
  expect(agentAgreement(definition, subject)).toMatchObject({ agree: false, invalid: true });
  expect(JSON.parse(initialValues(definition.form.fields, subject, undefined).outcome!)).toEqual(Object.fromEntries(Object.entries(outcome).filter(([key]) => key !== "kind")));
  const html = renderToStaticMarkup(createElement(AnswerForm, {
    fields: definition.form.fields, item: subject, values: {}, errors: {}, onChange() {}, onSubmit() {},
    saving: false, status: null, onCitation() {}, onChoose() {}, chosen: null, answered: false, hasSources: false,
  }));
  expect(html).toContain("Agreed: ");
  expect(html).toContain('id="field-outcome-kind"');
});

test("a flagged item collapses identical valid identities but resolves differing accounts and captured lines", () => {
  const fields: Definition["form"]["fields"] = [{ key: "outcome", type: "json", from_choice: "outcome", schema: {
    type: "object", additionalProperties: false, required: ["account", "line", "kind"], properties: {
      account: { type: "string", title: "Account", display: { identity: true, reference: { kind: "subject", path: "subject.0", same: "Subject account", different: "Different account", missing: "Subject account unknown" } } },
      line: { type: "string", title: "Ledger line", display: { identity: true, reference: { kind: "record", path: "records[]", value: "id", label: [{ path: "date" }, { path: "description" }, { path: "amount", format: "usd_cents" }], missing: "Line not in captured ledger" } } },
      kind: { type: "string", enum: ["current"] },
    },
  } }];
  const subject: Item = { key: "identity-review", flags: { invalid_vote: true }, data: {
    subject: ["exact-subject"], records: [
      { id: "exact-first", date: "2026-07-20", description: "Synthetic late fee", amount: 2500 },
      { id: "exact-second", date: "2026-07-21", description: "Synthetic payment", amount: -2500 },
    ],
  }, options: ["a", "b"].map((id) => ({ id, value: { outcome: { account: "exact-subject", line: "exact-first", kind: "retired" } } })) };
  const render = () => renderToStaticMarkup(createElement(AnswerForm, {
    fields, item: subject, values: initialValues(fields, subject), errors: {}, onChange() {}, onSubmit() {},
    saving: false, status: null, onCitation() {}, onChoose() {}, chosen: null,
  }));
  const agreed = render();
  expect(agreed).toContain("Edit 2 agreed fields");
  expect(agreed).not.toContain('id="field-outcome-account-label"');
  expect(agreed).not.toContain('id="field-outcome-line-label"');
  expect(agreed).toContain('id="field-outcome-kind-label"');
  subject.options![1]!.value = { outcome: { account: "another-exact-account", line: "exact-second", kind: "retired" } };
  subject.options!.push({ id: "c", value: { outcome: { account: "another-exact-account", line: "uncaptured-line", kind: "retired" } } });
  const different = render();
  for (const fact of ["Subject account", "Different account", "Jul 20, 2026 · Synthetic late fee · $25.00", "Jul 21, 2026 · Synthetic payment · -$25.00", "Line not in captured ledger"]) expect(different).toContain(fact);
  expect(different).not.toContain("Recorded reference");
  expect(different).not.toContain("another-exact-account");
  expect(different).not.toContain("uncaptured-line");
});

test("long structured agent prose is clamped and has a separate disclosure per field and voter", () => {
  const fields: Definition["form"]["fields"] = [{ key: "letter", type: "json", from_choice: "letter", schema: {
    type: "object", additionalProperties: false, properties: { cure_window: { type: "string", title: "Cure Window" } },
  } }];
  const subject: Item = { key: "long-letter", options: ["a", "b"].map((id) => ({ id, value: { letter: { cure_window: `${id} ${"The owner should correct this condition promptly. ".repeat(8)}` } } })) };
  const html = renderToStaticMarkup(createElement(AnswerForm, {
    fields, item: subject, values: {}, errors: {}, onChange() {}, onSubmit() {}, saving: false,
    status: null, onCitation() {}, onChoose() {}, chosen: null,
  }));
  expect(html.match(/\bline-clamp-3\b/g)).toHaveLength(2);
  expect(html).toContain('aria-label="More a Cure Window"');
  expect(html).toContain('aria-label="More b Cure Window"');
});

test("equal-count but different reference sets expose distinct resolved labels rather than identical counts", () => {
  const fields: Definition["form"]["fields"] = [{ key: "outcome", type: "json", from_choice: "outcome", schema: {
    type: "object", additionalProperties: false, properties: {
      references: { type: "array", title: "Notice IDs", items: { type: "string" }, display: { summary: "count", reference: { kind: "record", path: "documents[]", value: "id", label: [{ path: "kind" }, { path: "date" }, { path: "id", format: "short_reference" }], missing: "Document unavailable" } } },
    },
  } }];
  const first = "11111111-0000-0000-0000-000000000001";
  const second = "22222222-0000-0000-0000-000000000002";
  const subject: Item = { key: "conflicting-notices", data: { documents: [
    { id: first, kind: "Fine notice", date: "2026-07-16" }, { id: second, kind: "Reminder", date: "2026-08-01" },
  ] }, options: [{ id: "a", value: { outcome: { references: [first] } } }, { id: "b", value: { outcome: { references: [second] } } }] };
  const render = () => renderToStaticMarkup(createElement(AnswerForm, {
    fields, item: subject, values: {}, errors: {}, onChange() {}, onSubmit() {}, saving: false,
    status: null, onCitation() {}, onChoose() {}, chosen: null,
  }));
  const different = render();
  expect(different).toContain("Fine notice · Jul 16, 2026 · reference 11111111");
  expect(different).toContain("Reminder · Aug 1, 2026 · reference 22222222");
  expect(different).not.toContain("Use a Notice IDs: 1 reference");
  expect(different).not.toContain("Use b Notice IDs: 1 reference");
  expect(different).not.toContain(first);
  expect(different).not.toContain(second);
  subject.options!.push({ id: "advisory", advisory: true, value: { outcome: { references: ["third-uncaptured-notice"] } } });
  expect(render()).toContain("Reference 3: Document unavailable");
  expect(render()).not.toContain("Reference 0:");
  subject.options!.pop();
  subject.options![1]!.value = { outcome: { references: [first] } };
  expect(render()).toContain("Notice IDs: 1 reference");
  // A missing record and colliding short references still remain distinguishable.
  subject.options![1]!.value = { outcome: { references: ["11111111-0000-0000-0000-000000000099"] } };
  const missing = render();
  expect(missing).toContain("Reference 1: Fine notice");
  expect(missing).toContain("Reference 2: Document unavailable");
});

test("confirmation preserves exact agreed answers and refuses incomplete or differing recorded fields", () => {
  const subject: Item = { key: "confirm", options: ["a", "b"].map((id) => ({ id, value: { outcome } })) };
  const candidate = confirmationValues(definition, subject)!;
  expect(parseAnswer(definition.form.fields, candidate, subject).fields).toEqual({ outcome });
  expect(validateAnswer({ choice: null, fields: parseAnswer(definition.form.fields, candidate, subject).fields }, definition, subject)).toEqual({ choice: null, fields: { outcome } });
  expect(confirmationValues(definition, { ...subject, options: [subject.options![0]] })).toBeNull();
  expect(confirmationValues(definition, { ...subject, options: [...subject.options!, { id: "missing", value: null }] })).toEqual(candidate);
  expect(confirmationValues(definition, { ...subject, options: [...subject.options!, { id: "broken", value: { wrong: outcome } }] })).toBeNull();
  expect(confirmationValues(definition, { ...subject, options: [...subject.options!, { id: "different", value: { outcome: { ...outcome, amount_cents: 50 } } }] })).toBeNull();
  expect(confirmationValues({ ...definition, form: { fields: [{ ...definition.form.fields[0], from_choice: undefined }] } }, subject)).toBeNull();
  const withRationale = { ...definition, form: { fields: [...definition.form.fields, { key: "rationale", type: "textarea" as const, required: true }] } };
  expect(confirmationValues(withRationale, subject)).toBeNull();
  expect(confirmationValues(withRationale, { ...subject, options: subject.options!.map((option, i) => ({ ...option, value: { outcome, rationale: String(i) } })) })).toBeNull();
  const optional = { ...definition, form: { fields: [...definition.form.fields, { key: "rationale", type: "textarea" as const }] } };
  expect(confirmationValues(optional, { ...subject, options: subject.options!.map((option, i) => ({ ...option, value: { outcome, rationale: String(i) } })) })).toBeNull();
  expect(confirmationValues({ ...definition, form: { fields: [{ key: "outcome", type: "json", from_choice: "outcome" }] } }, { key: "no-recorded-votes" })).toBeNull();
  const noted = { ...subject, options: subject.options!.map((option) => ({ ...option, note: "Shared recorded rationale" })) };
  expect(confirmationValues(withRationale, noted)?.rationale).toBe("Shared recorded rationale");
  expect(confirmationValues(optional, { ...noted, options: noted.options.map((option, index) => ({ ...option, note: String(index) })) })).toBeNull();
  const restricted = { ...definition, form: { fields: [{ ...definition.form.fields[0], value_rules: { property: "kind", cases: { new_record: { excluded: { amount_cents: [2500] } } } } }] } };
  expect(confirmationValues(restricted, subject)).toBeNull();
  const empty = { ...definition, form: { fields: [{ key: "outcome", type: "json" as const, from_choice: "outcome" }] } };
  expect(confirmationValues(empty, { key: "empty", options: ["a", "b"].map((id) => ({ id, value: { outcome: null } })) })).toBeNull();
  const numeric = { ...definition, form: { fields: [...definition.form.fields, { key: "count", type: "number" as const }] } };
  expect(confirmationValues(numeric, { ...subject, options: subject.options!.map((option) => ({ ...option, value: { outcome, count: "not a number" } })) })).toBeNull();
});

test("remaining and answered queues follow personal saves without changing agreement filters", () => {
  const items = [{ key: "one", agents: { recorded: 2, absent: 0, agree: true } }, { key: "two", agents: { recorded: 2, absent: 0, agree: false } }];
  const status = [{ key: "one", mine: true, reviewers: 1, agree: null }, { key: "two", mine: false, reviewers: 2, agree: false }];
  expect(filterQueue(items, status, "remaining").map((item) => item.key)).toEqual(["two"]);
  expect(filterQueue(items, status, "answered").map((item) => item.key)).toEqual(["one"]);
  expect(filterQueue(items, status, "agree").map((item) => item.key)).toEqual(["one"]);
  expect(filterQueue(items, status, "differ").map((item) => item.key)).toEqual(["two"]);
});

test("empty agreements add no summary noise and optional notes disclose without hiding required fields", () => {
  const fields: Definition["form"]["fields"] = [
    { key: "outcome", type: "json", from_choice: "outcome", schema: { type: "object", properties: { reason: { type: ["string", "null"] } }, additionalProperties: false } },
    { key: "note", type: "textarea", label: "Note" },
  ];
  const subject: Item = { key: "empty", options: ["a", "b"].map((id) => ({ id, value: { outcome: { reason: null } } })) };
  const render = (note: string, errors = {}) => renderToStaticMarkup(createElement(AnswerForm, {
    fields, item: subject, values: { outcome: '{"reason":null}', note }, errors, onChange() {}, onSubmit() {},
    saving: false, status: null, onCitation() {}, onChoose() {}, chosen: null, reviewed: true,
  }));
  const empty = render("");
  expect(empty).not.toContain("Agreed:");
  expect(empty).not.toContain("agreed fields");
  expect(empty).not.toContain("Check the source before saving");
  expect(empty).toContain("Add note");
  expect(empty).not.toContain('name="note"');
  expect(render("Saved note")).toContain("Saved note</textarea>");
  expect(render("", { note: "Explain the decision" })).toContain("Explain the decision");
});

test("only citations to the single already-open source disappear", () => {
  const sha = "a".repeat(64);
  const option = { id: "a", label: "Agent", value: { outcome } };
  const subject: Item = { key: "single-source", options: [option], sources: [{ file: "synthetic.pdf" }], data: {
    votes: [{ voter: "Agent", vote: option.value, evidence: [{ field: "amount_cents", source: "notice_document", source_ref: sha, status: "verbatim", page: 1 }] }],
    source_manifest: { sources: [{ sha256: sha, status: "available", file_path: "synthetic.pdf" }] },
  } };
  const render = (openSource?: string) => renderToStaticMarkup(createElement(AnswerForm, {
    fields: definition.form.fields, item: subject, values: {}, errors: {}, onChange() {}, onSubmit() {},
    saving: false, status: null, onCitation() {}, onChoose() {}, chosen: null, openSource,
  }));
  expect(render()).toContain("Open Agent source for amount cents");
  expect(render("synthetic.pdf")).not.toContain("Open Agent source for amount cents");
  expect(render("another.pdf")).toContain("Open Agent source for amount cents");
});

describe("evidence-first decisions", () => {
  const choices = [
    { value: "same", label: "Same", status: "success" },
    { value: "different", label: "Different", status: "error" },
    { value: "can't tell", label: "Can't tell", status: "caution" },
  ];
  const make = () => ({
    id: "identity-review", title: "Identity review",
    layout: { question: "Same legal association?", subject: "home", queue_labels: { priority: "Score", other: "Trial" },
      facts: [{ path: "ours.name", group: "Our Organization", label: "Name", badge: "ours.annotation", caution: "ours.caution" },
        { path: "ours.quote", group: "Our Organization", label: "Governing document", citation: "ours.citation" },
        { path: "ours.registry", group: "Our Organization", label: "State registry", href: "ours.url", link_label: "Open source", preview: true }] },
    form: { fields: [{ key: "outcome", type: "json", required: true, from_choice: "outcome",
      schema: { type: "object", additionalProperties: false, required: ["identity"],
        properties: { identity: { type: "string", title: "Your answer", enum: choices.map(choice => choice.value), display: { choices } } } } }] },
  });
  test("labelled decisions preserve exact enum answers and advisory votes stay secondary", () => {
    const def = validateDefinition(make());
    const item = validateItem({ key: "one", options: [1, 2, 3].map(n => ({
      id: String(n), label: `Agent ${n}`, advisory: true, value: { outcome: { identity: "can't tell" } },
    })) }, def);
    const html = renderToStaticMarkup(createElement(AnswerForm, {
      fields: def.form.fields, item, values: { outcome: '{"identity":"different"}' },
      errors: {}, onChange() {}, onSubmit() {}, saving: false, status: null, onCitation() {}, onChoose() {}, chosen: null, hasSources: false, answered: false,
    }));
    expect(html).toContain('data-variant="success"');
    expect(html).toContain('aria-label="Different" aria-pressed="true"');
    expect(html).toContain("can&#x27;t tell ×3 (unverified)");
    expect(html).not.toContain("Use values from");
    for (const identity of choices.map(choice => choice.value))
      expect(validateAnswer({ fields: { outcome: { identity } } }, def, item).fields.outcome).toEqual({ identity });
    for (const bad of [
      [{ ...choices[0], value: "unknown" }, ...choices.slice(1)],
      [{ ...choices[0], status: "blue" }, ...choices.slice(1)],
      choices.slice(1), [choices[0], choices[0], choices[2]],
    ]) {
      const raw = make(); raw.form.fields[0].schema.properties.identity.display.choices = bad;
      expect(() => validateDefinition(raw)).toThrow("choices");
    }
  });
  test("fact actions reject executable URLs and citations outside the supplied source or page", () => {
    const def = validateDefinition(make());
    const base = { key: "one", data: { ours: { name: "Example", quote: "Example association",
      registry: "Active", url: "https://registry.example/search",
      citation: { file: "declaration.pdf", page: 2, quote: "Example association" } } },
      sources: [{ file: "declaration.pdf" }] };
    expect(validateItem(base, def)).toEqual(base);
    for (const url of ["javascript:alert(1)", "data:text/html,no", "//registry.example", "https://user:pass@example.org"])
      expect(() => validateItem({ ...base, data: { ours: { ...base.data.ours, url } } }, def)).toThrow("fact link");
    for (const citation of [{ file: "missing.pdf", page: 2 }, { file: "declaration.pdf", page: 0 }, { file: "declaration.pdf", page: 1.5 }, { file: "declaration.pdf", page: 2, quote: 42 }])
      expect(() => validateItem({ ...base, data: { ours: { ...base.data.ours, citation } } }, def)).toThrow("fact citation");
    expect(() => validateItem({ ...base, data: { ours: { ...base.data.ours, annotation: 42 } } }, def)).toThrow("fact badge");
    expect(validateItem({ ...base, data: { ours: { ...base.data.ours, annotation: "Description, not a legal name" } } }, def).data?.ours).toHaveProperty("annotation", "Description, not a legal name");
    expect(() => validateItem({ ...base, data: { ...base.data, home: { id: "private" } } }, def)).toThrow("layout subject");
    expect(() => validateItem({ ...base, data: { ours: { ...base.data.ours, annotation: ["Web research", 42] } } }, def)).toThrow("fact badge");
    expect(validateItem({ ...base, data: { home: "Home: 10 Example Lane, Example GA", ours: { ...base.data.ours, annotation: ["Web research", "First American"] } } }, def).data?.ours).toHaveProperty("annotation", ["Web research", "First American"]);
    for (const caution of [42, ["Description, not a legal name"], " "])
      expect(() => validateItem({ ...base, data: { ours: { ...base.data.ours, caution } } }, def)).toThrow("fact caution");
    expect(validateItem({ ...base, data: { ours: { ...base.data.ours, caution: "Description, not a legal name" } } }, def).data?.ours).toHaveProperty("caution", "Description, not a legal name");
    const badPreview = make(); Object.assign(badPreview.layout.facts[2], { preview: "yes" });
    expect(() => validateDefinition(badPreview)).toThrow("fact.preview");
  });
});
