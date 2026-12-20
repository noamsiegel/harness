// Artifact definition, item, and answer shapes plus their validation. Shared by Worker and CLI.
import { validFileName } from "../sdk/protocol";

export type FieldType = "text" | "textarea" | "number" | "select" | "json";

type BaseType = "string" | "number" | "integer" | "boolean" | "array";
export type SchemaProperty = {
  type: BaseType | (BaseType | "null")[];
  title?: string;
  description?: string;
  default?: unknown;
  enum?: (string | number | null)[];
  format?: "date";
  display?: { choices?: { value: string; label: string; status: "success" | "error" | "caution" }[]; format?: "usd_cents"; identity?: boolean; summary?: "count"; reference?:
    { kind: "subject"; path: string; same: string; different: string; missing: string } |
    { kind: "record"; path: string; value: string; label: { path: string; format?: "usd_cents" | "short_reference" }[]; missing: string } };
  minimum?: number; // integer and number only
  maximum?: number; // integer and number only
  minLength?: number; // string only, Unicode code points
  minItems?: number; // array only
  items?: { type: "string"; title?: string; description?: string };
};

export type ObjectSchema = {
  type: "object";
  title?: string;
  description?: string;
  properties: Record<string, SchemaProperty>;
  required?: string[];
  additionalProperties: false;
};

export type Field = {
  key: string;
  label?: string;
  type: FieldType;
  options?: string[]; // select only
  default?: string; // select only: preselected in the page
  required?: boolean;
  from_choice?: string; // json only: path into the chosen option's value that prefills this field
  schema?: ObjectSchema; // json only: flat JSON Schema object rendered as structured controls
  // Inactive properties are hidden, never required, and dropped only on submission.
  active_when?: Record<string, { property: string; min: number } | { property: string; equals: string | number | null }>;
  dependent_options?: Record<string, { properties: string[]; options: { when: (string | number | null)[]; values: (string | number | null)[] }[] }>;
  value_rules?: { property: string; cases: Record<string, { required: string[]; excluded?: Record<string, (string | number | null)[]>; forbidden?: string[] }> };
  options_from?: Record<string, { path: string; value: string; label: { path: string; format?: "usd_cents" }[] }>;
  missing_flags?: Record<string, string>; // property -> non-blocking saved-answer review label
  help?: string;
};

export type DataDisplay = {
  path: string; // leaf family: [] for array elements, * for one key, ** for an opaque producer subtree
  display: "show" | "on_demand" | "hidden";
  label?: string;
  format?: "usd_cents" | "date" | "text";
  value_labels?: Record<string, string>; // producer enum value -> human meaning
};

export type Definition = {
  kind?: "document";
  entry?: string;
  files?: Record<string, { private?: boolean; server_only?: boolean }>; // document bundle manifest
  id: string;
  title: string;
  description?: string;
  expires_at?: string; // ISO; after it only admins can open or export
  allow?: string[]; // optional allow-list that narrows the domain-wide Access policy
  layout?: {
    question?: string;
    subject?: string;
    queue_labels?: { priority: string; other: string };
    facts?: { path: string; label?: string; group?: string; href?: string; link_label?: string; citation?: string; badge?: string; caution?: string; preview?: boolean }[];
    data_display?: DataDisplay[]; // when supplied, every emitted item.data leaf must be classified
    options_label?: string; // heading for the options, e.g. "Votes"
    agreement?: string[]; // answer paths compared for agreement; default ["choice"]
  };
  form: { choose?: boolean | "required"; fields: Field[] };
};

export type ItemOption = { id: string; label?: string; value?: unknown; note?: string; advisory?: boolean };
export type ItemSource = { file: string; label?: string; page?: number };

export type Item = {
  key: string;
  label?: string; // document answerable-key label
  schema?: ObjectSchema; // document answer body, using the existing closed flat JSON Schema subset
  choices?: string[]; // document body.choice values
  title?: string;
  subtitle?: string;
  flags?: { disagreement?: boolean; gold_error?: boolean; invalid_vote?: boolean };
  data?: Record<string, unknown>;
  options?: ItemOption[];
  sources?: ItemSource[];
  field_options?: Record<string, string[]>; // narrows a select field for this item
  // Producer-supplied starting values keyed by answer path ("field" or "field.property"), each with a caption
  // naming its source. When present it replaces the agent-agreement prefill for this item.
  prefill?: Record<string, { value: unknown; note: string }>;
  on_page?: false; // server/export annotation; never accepted from producer input
};

export type AnswerBody = { choice: string | null; fields: Record<string, unknown> };

export class InvalidInput extends Error {}

export const ARTIFACT_ID = /^[a-z0-9][a-z0-9-]{0,62}$/;
// New pages use purpose names; existing pages and synthetic reload checks retain their ids.
export const EPHEMERAL_ARTIFACT_ID = /-(?:\d{8}[a-z]?|v\d+|r\d+|round\d+)$/;
export const ITEM_KEY = /^[A-Za-z0-9._:-]{1,200}$/;
export const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const FIELD_KEY = /^[a-z][a-z0-9_]{0,63}$/;
// Both the host and Worker enforce the manifest, independently of the untrusted page.
export function documentFileAllowed(def: Definition, name: string): boolean {
  if (def.kind !== "document" || !validFileName(name) || name === def.entry || !def.files || !Object.hasOwn(def.files, name)) return false;
  const file = def.files[name]!;
  return file.private !== true && file.server_only !== true;
}
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const FIELD_TYPES: FieldType[] = ["text", "textarea", "number", "select", "json"];
const MAX_TEXT = 20_000;

function fail(msg: string): never {
  throw new InvalidInput(msg);
}

export function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function onlyKeys(v: Record<string, unknown>, allowed: string[], what: string) {
  for (const k of Object.keys(v)) if (!allowed.includes(k)) fail(`${what}: unknown key ${k}`);
}

function stringList(v: unknown, what: string): string[] {
  if (!Array.isArray(v) || v.some((s) => typeof s !== "string")) fail(`${what} must be a string array`);
  return v as string[];
}

function validateSchema(raw: unknown, where: string): asserts raw is ObjectSchema {
  if (!isObject(raw)) fail(`${where} must be an object schema`);
  onlyKeys(raw, ["type", "title", "description", "properties", "required", "additionalProperties"], where);
  if (raw.type !== "object" || raw.additionalProperties !== false || !isObject(raw.properties))
    fail(`${where} needs type object, properties and additionalProperties false`);
  for (const key of ["title", "description"])
    if (raw[key] !== undefined && typeof raw[key] !== "string") fail(`${where}.${key} must be text`);
  const required = raw.required === undefined ? [] : stringList(raw.required, `${where}.required`);
  if (new Set(required).size !== required.length || required.some((key) => !Object.hasOwn(raw.properties as object, key)))
    fail(`${where}.required must name distinct properties`);
  for (const [key, property] of Object.entries(raw.properties)) {
    const path = `${where}.${key}`;
    if (!FIELD_KEY.test(key) || !isObject(property)) fail(`${path} must be a named property schema`);
    onlyKeys(property, ["type", "title", "description", "default", "enum", "format", "items", "minimum", "maximum", "minLength", "minItems", "display"], path);
    const types = Array.isArray(property.type) ? property.type : [property.type];
    const bases = types.filter((type) => type !== "null");
    if (bases.length !== 1 || !["string", "number", "integer", "boolean", "array"].includes(bases[0] as string) ||
      types.some((type) => type !== bases[0] && type !== "null") || new Set(types).size !== types.length)
      fail(`${path}: use one supported type, optionally with null`);
    for (const meta of ["title", "description"])
      if (property[meta] !== undefined && typeof property[meta] !== "string") fail(`${path}.${meta} must be text`);
    if (property.format !== undefined && (bases[0] !== "string" || property.format !== "date"))
      fail(`${path}: only string format date is supported`);
    if (property.display !== undefined) {
      if (!isObject(property.display)) fail(`${path}: display must be an object`);
      onlyKeys(property.display, ["choices", "format", "identity", "summary", "reference"], `${path}.display`);
      if (property.display.choices !== undefined) {
        const choices = property.display.choices;
        if (bases[0] !== "string" || !Array.isArray(property.enum) || !Array.isArray(choices) ||
          choices.length !== property.enum.length || new Set(choices.map(choice => isObject(choice) ? choice.value : undefined)).size !== choices.length ||
          choices.some(choice => !isObject(choice) || Object.keys(choice).some(key => !["value", "label", "status"].includes(key)) ||
            typeof choice.value !== "string" || !(property.enum as unknown[]).includes(choice.value) || typeof choice.label !== "string" || !choice.label.trim() ||
            !["success", "error", "caution"].includes(String(choice.status))))
          fail(`${path}: choices must label every string enum value with a supported status`);
      }
      if (property.display.format !== undefined && (property.display.format !== "usd_cents" || !["integer", "number"].includes(bases[0] as string))) fail(`${path}: money display requires a number`);
      if (property.display.identity !== undefined && typeof property.display.identity !== "boolean") fail(`${path}: identity display must be boolean`);
      if (property.display.summary !== undefined && (property.display.summary !== "count" || bases[0] !== "array")) fail(`${path}: count summary requires an array`);
      if (property.display.reference !== undefined) {
        const reference = property.display.reference;
        if ((!property.display.identity && property.display.summary !== "count") || !isObject(reference)) fail(`${path}: reference requires identity or count display`);
        const keys = reference.kind === "subject" ? ["kind", "path", "same", "different", "missing"] : ["kind", "path", "value", "label", "missing"];
        onlyKeys(reference, keys, `${path}.display.reference`);
        if (!["subject", "record"].includes(reference.kind as string) || typeof reference.path !== "string" || !/^\w+(?:\[\])?(?:\.\w+(?:\[\])?)*$/.test(reference.path) || typeof reference.missing !== "string" || !reference.missing.trim()) fail(`${path}: invalid reference display`);
        if (reference.kind === "subject" && (bases[0] !== "string" || [reference.same, reference.different].some((label) => typeof label !== "string" || !label.trim()))) fail(`${path}: reference labels require a string subject`);
        if (reference.kind === "record" && (typeof reference.value !== "string" || !/^\w+(?:\.\w+)*$/.test(reference.value) || !Array.isArray(reference.label) || !reference.label.length || reference.label.some((part) => !isObject(part) || Object.keys(part).some((key) => !["path", "format"].includes(key)) || typeof part.path !== "string" || !/^\w+(?:\.\w+)*$/.test(part.path) || (part.format !== undefined && !["usd_cents", "short_reference"].includes(part.format as string))))) fail(`${path}: invalid reference record labels`);
      }
    }
    for (const bound of ["minimum", "maximum"])
      if (property[bound] !== undefined && (!["integer", "number"].includes(bases[0] as string) || typeof property[bound] !== "number" || !Number.isFinite(property[bound])))
        fail(`${path}: ${bound} bounds numbers only`);
    for (const [bound, type] of [["minLength", "string"], ["minItems", "array"]] as const)
      if (property[bound] !== undefined && (bases[0] !== type || !Number.isSafeInteger(property[bound]) || (property[bound] as number) < 0))
        fail(`${path}: ${bound} must be a nonnegative integer for ${type}`);
    if (bases[0] === "array") {
      if (!isObject(property.items) || property.items.type !== "string") fail(`${path}: array items must be strings`);
      onlyKeys(property.items, ["type", "title", "description"], `${path}.items`);
      for (const meta of ["title", "description"])
        if (property.items[meta] !== undefined && typeof property.items[meta] !== "string") fail(`${path}.items.${meta} must be text`);
    } else if (property.items !== undefined) fail(`${path}: items is array-only`);
    if (property.enum !== undefined) {
      if (!Array.isArray(property.enum) || !property.enum.length || bases[0] === "array" || bases[0] === "boolean") fail(`${path}: enum needs scalar values`);
      const candidate: ObjectSchema = {
        type: "object",
        properties: { value: { type: property.type as SchemaProperty["type"], format: property.format as SchemaProperty["format"] } },
        additionalProperties: false,
      };
      for (const value of property.enum) {
        if (Object.keys(schemaErrors(candidate, { value })).length) fail(`${path}: enum value does not match its type`);
      }
    }
  }
}

// One wording for every empty required control, so a failed save always says what to enter.
export function requiredMessage(control: { type: FieldType | SchemaProperty["type"]; enum?: unknown[]; format?: string; label?: string }): string {
  const types: string[] = Array.isArray(control.type) ? control.type : [control.type];
  const what = control.enum || types.includes("select") || types.includes("boolean") ? "choose a value"
    : control.format === "date" ? "enter a date (YYYY-MM-DD)"
    : types.includes("integer") || types.includes("number") ? "enter a number"
    : types.includes("array") ? "enter values separated by commas"
    : types.includes("json") ? "enter a JSON object"
    : control.label ? `enter the ${control.label.toLowerCase()}` : "enter text";
  return `Required: ${what}${types.includes("null") && !control.enum && !types.includes("boolean") ? ", or use Null if there is none" : ""}.`;
}

// Shared by the form and Worker so a raw edit has exactly the same constraints.
export function schemaErrors(schema: ObjectSchema, value: unknown, prefix = ""): Record<string, string> {
  const errors: Record<string, string> = Object.create(null);
  const path = (key: string) => prefix ? `${prefix}.${key}` : key;
  if (!isObject(value)) return { [prefix]: "Enter a JSON object." };
  for (const key of Object.keys(value))
    if (!Object.hasOwn(schema.properties, key)) errors[path(key)] = "Unknown property. Remove it in raw JSON.";
  for (const [key, property] of Object.entries(schema.properties)) {
    const v = value[key];
    const types = Array.isArray(property.type) ? property.type : [property.type];
    let error: string | undefined;
    if (v === undefined) {
      if (schema.required?.includes(key)) error = requiredMessage(property);
    } else if (v === null) {
      if (!types.includes("null")) error = "Enter a value; null is not allowed.";
    } else if (types.includes("string")) {
      if (typeof v !== "string") error = "Enter text.";
      else if (property.format === "date" && (!/^\d{4}-\d{2}-\d{2}$/.test(v) ||
        Number.isNaN(Date.parse(v)) || new Date(v).toISOString().slice(0, 10) !== v))
        error = "Enter a valid date (YYYY-MM-DD).";
      else if (property.minLength !== undefined) {
        let length = 0;
        for (const _character of v) length++;
        if (length < property.minLength) error = `Enter at least ${property.minLength} characters.`;
      }
    } else if (types.includes("boolean")) {
      if (typeof v !== "boolean") error = "Choose Yes or No.";
    } else if (types.includes("number") || types.includes("integer")) {
      if (typeof v !== "number" || !Number.isFinite(v)) error = "Enter a number.";
      else if (types.includes("integer") && !Number.isInteger(v)) error = "Enter a whole number.";
      else if (property.minimum !== undefined && v < property.minimum) error = `Enter ${property.minimum} or more.`;
      else if (property.maximum !== undefined && v > property.maximum) error = `Enter ${property.maximum} or less.`;
    } else if (!Array.isArray(v) || v.some((entry) => typeof entry !== "string")) error = "Enter a list of text values.";
    else if (property.minItems !== undefined && v.length < property.minItems) error = `Enter at least ${property.minItems} items.`;
    if (v !== undefined && !error && property.enum && !property.enum.includes(v as string | number | null))
      error = "Choose one of the listed values.";
    if (error) errors[path(key)] = error;
  }
  return errors;
}

export function validateDefinition(raw: unknown): Definition {
  if (!isObject(raw)) fail("definition must be an object");
  onlyKeys(raw, ["id", "title", "description", "expires_at", "allow", "layout", "form", "kind", "entry", "files"], "definition");
  const { id, title, description, expires_at, allow, layout } = raw;
  if (raw.kind !== undefined && raw.kind !== "document") fail("unknown artifact kind");
  if (raw.kind === "document") {
    if (typeof raw.entry !== "string" || !FILE_NAME.test(raw.entry) || !/\.html?$/.test(raw.entry)) fail("document entry must be one HTML file name");
    if (!validFileName(raw.entry)) fail("document entry must be a plain file name");
    if (raw.files !== undefined) {
      if (!isObject(raw.files)) fail("document files must be a filename manifest");
      for (const [name, file] of Object.entries(raw.files)) {
        if (!validFileName(name) || !isObject(file)) fail("invalid document file manifest");
        onlyKeys(file, ["private", "server_only"], "document file");
        if (Object.values(file).some(value => typeof value !== "boolean")) fail("document file flags must be boolean");
        if (name === raw.entry) fail("entry must not appear in the data file manifest");
      }
    }
    if (raw.form !== undefined && (!isObject(raw.form) || Object.keys(raw.form).some((key) => key !== "fields") ||
      !Array.isArray(raw.form.fields) || raw.form.fields.length)) fail("documents declare answer contracts on items, not form");
  } else if (raw.entry !== undefined || raw.files !== undefined) fail("entry/files are document-only");
  const form = raw.kind === "document" ? { fields: [] } : raw.form;
  if (typeof id !== "string" || !ARTIFACT_ID.test(id)) fail("id must match " + ARTIFACT_ID);
  if (typeof title !== "string" || !title.trim()) fail("title required");
  if (description !== undefined && typeof description !== "string") fail("description must be a string");
  if (expires_at !== undefined && (typeof expires_at !== "string" || Number.isNaN(Date.parse(expires_at))))
    fail("expires_at must be an ISO date");
  const allowList = allow === undefined ? undefined : stringList(allow, "allow").map((e) => e.toLowerCase());
  if (allowList?.some((e) => !EMAIL.test(e))) fail("allow must list emails");
  if (layout !== undefined) {
    if (!isObject(layout)) fail("layout must be an object");
    onlyKeys(layout, ["question", "subject", "queue_labels", "facts", "options_label", "agreement", "data_display"], "layout");
    if (layout.question !== undefined && (typeof layout.question !== "string" || !layout.question.trim())) fail("layout.question must be text");
    if (layout.subject !== undefined && (typeof layout.subject !== "string" || !layout.subject.trim())) fail("layout.subject must be a data path");
    if (layout.queue_labels !== undefined && (!isObject(layout.queue_labels) ||
      Object.keys(layout.queue_labels).some(key => !["priority", "other"].includes(key)) ||
      [layout.queue_labels.priority, layout.queue_labels.other].some(value => typeof value !== "string" || !value.trim())))
      fail("layout.queue_labels needs priority and other labels");
    if (layout.facts !== undefined) {
      if (!Array.isArray(layout.facts)) fail("layout.facts must be an array");
      for (const f of layout.facts) {
        if (!isObject(f) || typeof f.path !== "string" || !f.path) fail("layout.facts[].path required");
        onlyKeys(f, ["path", "label", "group", "href", "link_label", "citation", "badge", "caution", "preview"], "fact");
        for (const key of ["label", "group", "href", "link_label", "citation", "badge", "caution"])
          if (f[key] !== undefined && (typeof f[key] !== "string" || !f[key].trim())) fail(`fact.${key} must be text`);
        if (f.preview !== undefined && typeof f.preview !== "boolean") fail("fact.preview must be boolean");
      }
    }
    if (layout.agreement !== undefined) stringList(layout.agreement, "layout.agreement");
    if (layout.data_display !== undefined) {
      if (!Array.isArray(layout.data_display) || !layout.data_display.length) fail("layout.data_display must be a nonempty array");
      const paths = new Set<string>();
      for (const rule of layout.data_display) {
        if (!isObject(rule)) fail("data display rule must be an object");
        onlyKeys(rule, ["path", "display", "label", "format", "value_labels"], "data display rule");
        if (typeof rule.path !== "string" || !rule.path || paths.has(rule.path)) fail("data display path must be nonempty and unique");
        paths.add(rule.path);
        if (!["show", "on_demand", "hidden"].includes(String(rule.display))) fail("data display class must be show, on_demand or hidden");
        if (rule.display !== "hidden" && (typeof rule.label !== "string" || !rule.label.trim())) fail("visible data display rules need a human label");
        if (rule.format !== undefined && !["usd_cents", "date", "text"].includes(String(rule.format))) fail("unsupported data display format");
        if (rule.value_labels !== undefined && (!isObject(rule.value_labels) || !Object.keys(rule.value_labels).length ||
          Object.values(rule.value_labels).some((label) => typeof label !== "string" || !label.trim()))) fail("data display value labels must be nonempty text");
      }
    }
  }
  if (!isObject(form)) fail("form required");
  onlyKeys(form, ["choose", "fields"], "form");
  if (form.choose !== undefined && form.choose !== true && form.choose !== false && form.choose !== "required")
    fail("form.choose must be true, false or \"required\"");
  if (!Array.isArray(form.fields)) fail("form.fields must be an array");
  const seen = new Set<string>();
  for (const f of form.fields) {
    if (!isObject(f)) fail("form.fields[] must be objects");
    onlyKeys(f, ["key", "label", "type", "options", "default", "required", "from_choice", "help", "schema", "active_when", "dependent_options", "missing_flags", "value_rules", "options_from"], "field");
    if (typeof f.key !== "string" || !FIELD_KEY.test(f.key)) fail(`field key must match ${FIELD_KEY}`);
    if (seen.has(f.key)) fail(`duplicate field ${f.key}`);
    seen.add(f.key);
    if (!FIELD_TYPES.includes(f.type as FieldType)) fail(`field ${f.key}: bad type`);
    if (f.type === "select") {
      const opts = stringList(f.options, `field ${f.key} options`);
      if (!opts.length) fail(`field ${f.key}: select needs options`);
      if (f.default !== undefined && !opts.includes(f.default as string)) fail(`field ${f.key}: default not in options`);
    } else if (f.options !== undefined || f.default !== undefined) fail(`field ${f.key}: options/default are select-only`);
    if (f.from_choice !== undefined && (f.type !== "json" || typeof f.from_choice !== "string"))
      fail(`field ${f.key}: from_choice is a json-field path`);
    if (f.schema !== undefined) {
      if (f.type !== "json") fail(`field ${f.key}: schema is json-only`);
      validateSchema(f.schema, `field ${f.key} schema`);
    }
    if (f.active_when !== undefined) {
      const properties = isObject(f.schema) && isObject(f.schema.properties) ? f.schema.properties as Record<string, SchemaProperty> : null;
      if (!properties || !isObject(f.active_when)) fail(`field ${f.key}: active_when needs a schema`);
      const conditions = f.active_when;
      for (const [key, condition] of Object.entries(conditions)) {
        const where = `field ${f.key} active_when.${key}`;
        if (!Object.hasOwn(properties, key) || !isObject(condition)) fail(`${where}: names no schema property`);
        onlyKeys(condition, ["property", "min", "equals"], where);
        const counter = typeof condition.property === "string" && Object.hasOwn(properties, condition.property) ? properties[condition.property] : null;
        if (!counter) fail(`${where}: property must name a schema property`);
        if (Object.hasOwn(condition, "equals")) {
          if (condition.min !== undefined || !counter.enum?.includes(condition.equals as string | number | null))
            fail(`${where}: equals must be a value in the controlling enum, without min`);
        } else {
          if (!(Array.isArray(counter.type) ? counter.type : [counter.type]).includes("integer"))
            fail(`${where}: property must name an integer schema property`);
          if (typeof condition.min !== "number" || !Number.isSafeInteger(condition.min) || condition.min < 1) fail(`${where}: min must be a positive integer`);
        }
      }
      // A chain of conditions must end at an unconditional property.
      for (const start of Object.keys(conditions)) {
        const seen = new Set<string>();
        for (let key: string | undefined = start; key !== undefined; key = (conditions[key] as { property: string } | undefined)?.property) {
          if (seen.has(key)) fail(`field ${f.key} active_when: conditions form a cycle at ${key}`);
          seen.add(key);
        }
      }
    }
    if (f.dependent_options !== undefined) {
      const properties = (f.schema as ObjectSchema | undefined)?.properties;
      if (!properties || !isObject(f.dependent_options)) fail(`field ${f.key}: dependent_options needs a schema`);
      for (const [key, dependency] of Object.entries(f.dependent_options)) {
        const where = `field ${f.key} dependent_options.${key}`;
        if (!Object.hasOwn(properties, key) || !properties[key].enum || !isObject(dependency)) fail(`${where}: needs an enum property`);
        onlyKeys(dependency, ["properties", "options"], where);
        const parents = stringList(dependency.properties, `${where}.properties`);
        if (!parents.length || new Set(parents).size !== parents.length || parents.includes(key) ||
          parents.some((parent) => !Object.hasOwn(properties, parent) || !properties[parent].enum))
          fail(`${where}: properties must name distinct controlling enums`);
        if (!Array.isArray(dependency.options) || !dependency.options.length) fail(`${where}: options required`);
        const seen = new Set<string>();
        for (const row of dependency.options) {
          if (!isObject(row)) fail(`${where}: option must be an object`);
          onlyKeys(row, ["when", "values"], where);
          if (!Array.isArray(row.when) || row.when.length !== parents.length ||
            row.when.some((value, i) => !properties[parents[i]].enum!.includes(value as string | number | null)))
            fail(`${where}: when must match controlling enum values`);
          const signature = JSON.stringify(row.when);
          if (seen.has(signature)) fail(`${where}: duplicate condition`);
          seen.add(signature);
          if (!Array.isArray(row.values) || new Set(row.values).size !== row.values.length ||
            row.values.some((value) => !properties[key].enum!.includes(value as string | number | null)))
            fail(`${where}: values must be distinct members of the dependent enum`);
        }
      }
    }
    if (f.missing_flags !== undefined) {
      const properties = (f.schema as ObjectSchema | undefined)?.properties;
      if (!properties || !isObject(f.missing_flags)) fail(`field ${f.key}: missing_flags needs a schema`);
      for (const [key, label] of Object.entries(f.missing_flags))
        if (!Object.hasOwn(properties, key) || typeof label !== "string" || !label.trim())
          fail(`field ${f.key}: missing_flags must name schema properties with nonempty labels`);
    }
    if (f.value_rules !== undefined) {
      const properties = (f.schema as ObjectSchema | undefined)?.properties;
      if (!properties || !isObject(f.value_rules)) fail(`field ${f.key}: value_rules needs a schema`);
      onlyKeys(f.value_rules, ["property", "cases"], "value_rules");
      const control = typeof f.value_rules.property === "string" ? properties[f.value_rules.property] : undefined;
      if (!control?.enum || !isObject(f.value_rules.cases) || !Object.keys(f.value_rules.cases).length)
        fail(`field ${f.key}: value_rules needs a controlling enum and cases`);
      for (const [value, rule] of Object.entries(f.value_rules.cases)) {
        if (!control.enum.includes(value) || !isObject(rule)) fail(`field ${f.key}: invalid value_rules case`);
        onlyKeys(rule, ["required", "excluded", "forbidden"], "value_rules case");
        const required = stringList(rule.required, "value_rules required");
        const forbidden = rule.forbidden === undefined ? [] : stringList(rule.forbidden, "value_rules forbidden");
        if (new Set(required).size !== required.length || new Set(forbidden).size !== forbidden.length ||
          [...required, ...forbidden].some((key) => !Object.hasOwn(properties, key)) || required.some((key) => forbidden.includes(key)))
          fail(`field ${f.key}: value_rules names invalid or duplicate properties`);
        if (rule.excluded !== undefined) {
          if (!isObject(rule.excluded)) fail("value_rules excluded must be an object");
          for (const [key, values] of Object.entries(rule.excluded))
            if (!Object.hasOwn(properties, key) || !Array.isArray(values) || !values.length || new Set(values).size !== values.length ||
              values.some((value) => !properties[key].enum?.includes(value as string | number | null)))
              fail("value_rules excluded must list distinct schema enum values");
        }
      }
    }
    if (f.options_from !== undefined) {
      const properties = (f.schema as ObjectSchema | undefined)?.properties;
      if (!properties || !isObject(f.options_from)) fail(`field ${f.key}: options_from needs a schema`);
      for (const [key, source] of Object.entries(f.options_from)) {
        if (!Object.hasOwn(properties, key) || !isObject(source) ||
          !(Array.isArray(properties[key].type) ? properties[key].type : [properties[key].type]).includes("string"))
          fail("options_from must name a string schema property");
        onlyKeys(source, ["path", "value", "label"], "options_from");
        if (typeof source.path !== "string" || !/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*$/.test(source.path) ||
          typeof source.value !== "string" || !FIELD_KEY.test(source.value) || !Array.isArray(source.label) || !source.label.length)
          fail("options_from needs a data path, value key and label parts");
        for (const part of source.label) {
          if (!isObject(part)) fail("options_from label part must be an object");
          onlyKeys(part, ["path", "format"], "options_from label");
          if (typeof part.path !== "string" || !FIELD_KEY.test(part.path) || part.format !== undefined && part.format !== "usd_cents")
            fail("options_from label part needs a key and supported format");
        }
      }
    }
  }
  return { ...(raw as Definition), form: form as Definition["form"], allow: allowList };
}

export function validateItem(raw: unknown, def: Definition): Item {
  if (!isObject(raw)) fail("item must be an object");
  onlyKeys(raw, ["key", "title", "subtitle", "flags", "data", "options", "sources", "field_options", "prefill", "label", "schema", "choices"], "item");
  if (typeof raw.key !== "string" || !ITEM_KEY.test(raw.key)) fail("item key must match " + ITEM_KEY);
  const where = `item ${raw.key}`;
  if (def.kind === "document") {
    if (typeof raw.label !== "string" || !raw.label.trim()) fail(`${where}: label required`);
    if (raw.schema !== undefined) validateSchema(raw.schema, `${where} schema`);
    if (raw.choices !== undefined) {
      const choices = stringList(raw.choices, `${where} choices`);
      if (!choices.length || new Set(choices).size !== choices.length) fail(`${where}: choices must be nonempty and distinct`);
    }
    onlyKeys(raw, ["key", "label", "schema", "choices"], "document item");
    return raw as Item;
  }
  if (raw.label !== undefined || raw.schema !== undefined || raw.choices !== undefined) fail("label/schema/choices are document-only");
  if (raw.data !== undefined && !isObject(raw.data)) fail(`${where}: data must be an object`);
  if (def.layout?.data_display && isObject(raw.data))
    for (const path of dataLeafPaths(raw.data))
      if (!dataDisplayRule(def, path)) fail(`${where}: unclassified data path ${path}`);
  if (raw.flags !== undefined) {
    if (!isObject(raw.flags)) fail(`${where}: flags must be an object`);
    onlyKeys(raw.flags, ["disagreement", "gold_error", "invalid_vote"], `${where}: flags`);
    for (const flag of Object.values(raw.flags)) if (typeof flag !== "boolean") fail(`${where}: flags must be boolean`);
  }
  if (raw.options !== undefined) {
    if (!Array.isArray(raw.options)) fail(`${where}: options must be an array`);
    const ids = new Set<string>();
    for (const o of raw.options) {
      if (!isObject(o) || typeof o.id !== "string" || !o.id) fail(`${where}: option id required`);
      if (ids.has(o.id)) fail(`${where}: duplicate option ${o.id}`);
      if (o.advisory !== undefined && typeof o.advisory !== "boolean") fail(`${where}: option ${o.id} advisory must be boolean`);
      ids.add(o.id);
    }
  }
  if (raw.sources !== undefined) {
    if (!Array.isArray(raw.sources)) fail(`${where}: sources must be an array`);
    for (const s of raw.sources)
      if (!isObject(s) || typeof s.file !== "string" || !FILE_NAME.test(s.file)) fail(`${where}: source file must match ${FILE_NAME}`);
  }
  const subject = def.layout?.subject && pathGet(raw.data, def.layout.subject);
  if (subject !== undefined && typeof subject !== "string") fail("layout subject must be text");
  for (const fact of def.layout?.facts ?? []) {
    const badge = fact.badge && pathGet(raw.data, fact.badge);
    if (badge !== undefined && (Array.isArray(badge) ? badge.some(value => typeof value !== "string") : typeof badge !== "string")) fail("fact badge must be text or a list of text");
    const caution = fact.caution && pathGet(raw.data, fact.caution);
    if (caution !== undefined && (typeof caution !== "string" || !caution.trim())) fail("fact caution must be text");
    const href = fact.href && pathGet(raw.data, fact.href);
    if (href !== undefined && href !== false) {
      let url: URL;
      try { url = new URL(String(href)); } catch { fail("fact link must be an absolute HTTPS URL"); }
      if (typeof href !== "string" || url.protocol !== "https:" || url.username || url.password) fail("fact link must be an absolute HTTPS URL");
    }
    const citation = fact.citation && pathGet(raw.data, fact.citation);
    if (citation !== undefined && citation !== false && (!isObject(citation) ||
      !(raw.sources as ItemSource[] | undefined)?.some(source => source.file === citation.file) ||
      !Number.isSafeInteger(citation.page) || Number(citation.page) < 1 ||
      (citation.quote !== undefined && typeof citation.quote !== "string")))
      fail("fact citation must name a supplied source and positive page");
  }
  if (raw.field_options !== undefined) {
    if (!isObject(raw.field_options)) fail(`${where}: field_options must be an object`);
    for (const [k, v] of Object.entries(raw.field_options)) {
      const field = def.form.fields.find((f) => f.key === k);
      if (field?.type !== "select") fail(`${where}: field_options.${k} names no select field`);
      const opts = stringList(v, `${where}: field_options.${k}`);
      if (!opts.length || opts.some((o) => !field.options!.includes(o))) fail(`${where}: field_options.${k} must narrow ${k}`);
    }
  }
  if (raw.prefill !== undefined) {
    if (!isObject(raw.prefill)) fail(`${where}: prefill must be an object`);
    for (const [path, entry] of Object.entries(raw.prefill)) {
      const [fieldKey, property, ...rest] = path.split(".");
      const field = def.form.fields.find((f) => f.key === fieldKey);
      if (!field || field.type !== "json" || rest.length || (property === undefined) !== !field.schema ||
        (property !== undefined && !Object.hasOwn(field.schema!.properties, property)))
        fail(`${where}: prefill.${path} names no json field or schema property`);
      if (!isObject(entry) || typeof entry.note !== "string" || !entry.note.trim() || entry.value === undefined)
        fail(`${where}: prefill.${path} needs a value and a note`);
      onlyKeys(entry, ["value", "note"], `${where}: prefill.${path}`);
      if (property !== undefined) {
        const single: ObjectSchema = { type: "object", properties: { [property]: field.schema!.properties[property] }, additionalProperties: false };
        if (Object.keys(schemaErrors(single, { [property]: entry.value })).length) fail(`${where}: prefill.${path} does not fit the schema`);
      } else if (JSON.stringify(entry.value).length > MAX_TEXT) fail(`${where}: prefill.${path} too large`);
    }
  }
  for (const field of def.form.fields)
    for (const key of Object.keys(field.options_from ?? {})) propertyOptions(field, key, raw as Item);
  return raw as Item;
}

// Empty containers and nulls are leaves too, so missing context cannot escape the contract.
export function dataLeafPaths(value: unknown, prefix = ""): string[] {
  if (Array.isArray(value)) return value.length ? [...new Set(value.flatMap((entry) => dataLeafPaths(entry, `${prefix}[]`)))] : [`${prefix}[]`];
  if (isObject(value) && Object.keys(value).length)
    return Object.entries(value).flatMap(([key, entry]) => dataLeafPaths(entry, prefix ? `${prefix}.${key}` : key));
  return prefix ? [prefix] : [];
}

// Rules compile once per rule list: a load checks every data path of every item against every rule,
// and recompiling per check cost more CPU than a Worker request allows (2026-11-26, HTTP 1102).
const compiledRules = new WeakMap<DataDisplay[], { rule: DataDisplay; test: (path: string) => boolean }[]>();
function compileRules(rules: DataDisplay[]) {
  let compiled = compiledRules.get(rules);
  if (compiled) return compiled;
  compiled = rules.map((rule) => {
    const pattern = new RegExp(`^${rule.path.split(".").map((part) => part === "**" ? ".*" : part === "*" ? "[^.]+" : part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\.")}$`);
    const subtree = rule.path.endsWith(".**") ? rule.path.slice(0, -3) : null;
    return { rule, test: (path: string) => pattern.test(path) || (subtree !== null && (path === subtree || path.startsWith(`${subtree}[]`))) };
  });
  compiledRules.set(rules, compiled);
  return compiled;
}

export function dataDisplayRule(def: Pick<Definition, "layout">, path: string): DataDisplay | undefined {
  const rules = def.layout?.data_display;
  return rules ? compileRules(rules).find((entry) => entry.test(path))?.rule : undefined;
}

// The schema properties active for this answer, and the answer without the inactive ones. One function for
// the form, parseAnswer and the Worker, so the client and the server cannot disagree about what is required.
export function activeSchema(field: Field, value: unknown, item?: Item): { schema: ObjectSchema; value: unknown } {
  const schema = field.schema!;
  const conditions = field.active_when;
  if ((!conditions && !field.dependent_options && !field.value_rules && !field.options_from) || !isObject(value)) return { schema, value };
  const active = (key: string): boolean => {
    const condition = conditions?.[key];
    if (!condition) return true;
    const controlling = value[condition.property];
    return ("equals" in condition ? controlling === condition.equals : typeof controlling === "number" && controlling >= condition.min) && active(condition.property);
  };
  const keys = Object.keys(schema.properties).filter(active);
  const ruleValue = field.value_rules && value[field.value_rules.property];
  const rule = field.value_rules && typeof ruleValue === "string" && Object.hasOwn(field.value_rules.cases, ruleValue)
    ? field.value_rules.cases[ruleValue] : undefined;
  const properties = Object.fromEntries(keys.map((key) => {
    let property = schema.properties[key];
    const dependency = field.dependent_options?.[key];
    if (dependency) {
      const options = dependency.options.find((row) => row.when.every((expected, i) => value[dependency.properties[i]] === expected));
      property = { ...property, enum: [...(options?.values ?? []), ...(property.enum?.includes(null) && !options?.values.includes(null) ? [null] : [])] };
    }
    if (field.options_from?.[key]) property = {
      ...property, enum: [...propertyOptions(field, key, item).map((option) => option.value),
        ...((Array.isArray(property.type) ? property.type : [property.type]).includes("null") ? [null] : [])],
    };
    const excluded = rule?.excluded?.[key];
    if (excluded && property.enum) property = { ...property, enum: property.enum.filter((choice) => !excluded.includes(choice)) };
    return [key, property];
  }));
  return {
    schema: { ...schema, properties, required: [...new Set([...(schema.required ?? []), ...(rule?.required ?? [])])].filter((key) => keys.includes(key)) },
    value: Object.fromEntries(Object.entries(value).filter(([key]) => !Object.hasOwn(schema.properties, key) || keys.includes(key))),
  };
}

const optionDollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

// A producer-selected data source supplies exact values; labels never substitute for their identities.
export function propertyOptions(field: Field, key: string, item?: Item): { value: string; label: string }[] {
  const source = field.options_from?.[key];
  if (!source) return [];
  const rows = pathGet(item?.data, source.path);
  if (rows === undefined || rows === null) return [];
  if (!Array.isArray(rows)) fail(`options_from ${key}: source must be an array`);
  const seen = new Set<string>();
  return rows.map((row) => {
    const value = pathGet(row, source.value);
    if (typeof value !== "string" || !value.trim() || seen.has(value)) fail(`options_from ${key}: values must be distinct nonempty strings`);
    seen.add(value);
    return { value, label: source.label.map((part) => {
      const value = pathGet(row, part.path);
      if (part.format === "usd_cents") return typeof value === "number" && Number.isSafeInteger(value) ? optionDollars.format(value / 100) : "Amount unavailable";
      return typeof value === "string" && value.trim() ? value : "Unknown";
    }).join(" · ") };
  });
}

// One rule evaluator for new client/Worker submissions and nondestructive saved-answer annotations.
export function valueRuleErrors(field: Field, value: unknown, prefix = ""): Record<string, string> {
  const rules = field.value_rules;
  if (!rules || !isObject(value)) return {};
  const ruleValue = value[rules.property];
  const rule = typeof ruleValue === "string" && Object.hasOwn(rules.cases, ruleValue) ? rules.cases[ruleValue] : undefined;
  if (!rule) return {};
  const errors: Record<string, string> = {};
  const path = (key: string) => prefix ? `${prefix}.${key}` : key;
  for (const key of rule.required)
    if (value[key] === undefined || value[key] === null) errors[path(key)] = requiredMessage(field.schema!.properties[key]);
  for (const [key, excluded] of Object.entries(rule.excluded ?? {}))
    if (excluded.includes(value[key] as string | number | null)) errors[path(key)] = "Choose a value allowed for this treatment.";
  for (const key of rule.forbidden ?? [])
    if (value[key] !== undefined && value[key] !== null) errors[path(key)] = "Leave this unset for this treatment.";
  return errors;
}

// Read-time annotations only. Never validate or normalize the persisted answer to compute these.
export function answerFlags(def: Definition, answer: AnswerBody | null | undefined): string[] {
  if (!answer) return [];
  return def.form.fields.flatMap((field) => {
    if (!field.schema) return [];
    const value = answer.fields[field.key];
    const errors = valueRuleErrors(field, value);
    const flags: string[] = [];
    if (Object.keys(errors).length && field.value_rules && isObject(value)) {
      const kind = String(value[field.value_rules.property]).replace(/_/g, " ");
      const labels = Object.keys(errors).map((key) => field.schema!.properties[key].title ?? key.replace(/_/g, " "));
      flags.push(`Incomplete: ${kind} needs ${labels.join(", ")}`);
    }
    if (!field.missing_flags) return flags;
    const properties = activeSchema(field, isObject(value) ? value : {}).schema.properties;
    return [...flags, ...Object.entries(field.missing_flags).flatMap(([key, label]) =>
      Object.hasOwn(properties, key) && (!properties[key].enum || properties[key].enum.some((choice) => choice !== null)) &&
      (!isObject(value) || value[key] === undefined || value[key] === null) ? [label] : [])];
  });
}

export function itemFlags(item?: Pick<Item, "flags">): string[] {
  return [
    ...(item?.flags?.gold_error ? ["Possible gold error: review required"] : []),
    ...(item?.flags?.invalid_vote ? ["An AI vote uses a value outside the current list"] : []),
  ];
}

// The browser sends only the answer content. Identity and time are stamped by the server.
export function validateAnswer(raw: unknown, def: Definition, item: Item): AnswerBody {
  if (!isObject(raw)) fail("answer must be an object");
  if (def.kind === "document") {
    if (["email", "identity", "me", "user", "admin"].some((key) => Object.hasOwn(raw, key))) fail("identity is host-owned");
    if (JSON.stringify(raw).length > MAX_TEXT || !Object.keys(raw).length) fail("document answer empty or too large");
    if (item.choices && (typeof raw.choice !== "string" || !item.choices.includes(raw.choice))) fail("choice is not declared");
    if (item.schema) {
      const errors = schemaErrors(item.schema, raw);
      if (Object.keys(errors).length) fail(JSON.stringify(errors));
    }
    return { choice: typeof raw.choice === "string" ? raw.choice : null, fields: raw };
  }
  onlyKeys(raw, ["choice", "fields"], "answer");
  const choose = def.form.choose ?? false;
  const choice = raw.choice ?? null;
  if (choice !== null) {
    if (!choose) fail("this artifact takes no choice");
    if (typeof choice !== "string" || !(item.options ?? []).some((o) => o.id === choice)) fail("choice is not an option");
  } else if (choose === "required") fail("choice required");

  const rawFields = raw.fields ?? {};
  if (!isObject(rawFields)) fail("fields must be an object");
  const fields: Record<string, unknown> = {};
  for (const k of Object.keys(rawFields)) if (!def.form.fields.some((f) => f.key === k)) fail(`unknown field ${k}`);
  for (const f of def.form.fields) {
    const v = rawFields[f.key];
    const empty = v === undefined || v === null || v === "";
    if (empty) {
      if (f.required) fail(`${f.key} required`);
      continue;
    }
    if (f.type === "text" || f.type === "textarea") {
      if (typeof v !== "string" || v.length > MAX_TEXT) fail(`${f.key} must be text`);
    } else if (f.type === "number") {
      if (typeof v !== "number" || !Number.isFinite(v)) fail(`${f.key} must be a number`);
    } else if (f.type === "select") {
      const opts = item.field_options?.[f.key] ?? f.options!;
      if (typeof v !== "string" || !opts.includes(v)) fail(`${f.key} must be one of ${opts.join(", ")}`);
    } else {
      if (JSON.stringify(v).length > MAX_TEXT) fail(`${f.key} too large`);
      if (f.schema) {
        const settled = activeSchema(f, v, item);
        const errors = { ...schemaErrors(settled.schema, settled.value, f.key), ...valueRuleErrors(f, settled.value, f.key) };
        const first = Object.entries(errors)[0];
        if (first) fail(`${first[0]}: ${first[1]}`);
        fields[f.key] = settled.value;
        continue;
      }
    }
    fields[f.key] = v;
  }
  if (choice === null && !Object.keys(fields).length) fail("empty answer");
  return { choice, fields };
}

export function pathGet(v: unknown, path: string): unknown {
  if (!path) return v;
  let cur = v;
  for (const part of path.split(".")) {
    if (!isObject(cur) && !Array.isArray(cur)) return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

// The producer may record an explanation in value.rationale or the option's note.
export function voteValue(option: NonNullable<Item["options"]>[number], path: string): unknown {
  if (path === "rationale" && isObject(option.value) && typeof option.value.rationale === "string") return option.value.rationale;
  if (path === "rationale") return option.note;
  return pathGet(option.value, path);
}

const canonical = (v: unknown): string => JSON.stringify(v, (_, x) =>
  isObject(x) ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, x[k]])) : x) ?? "undefined";

// Agents agree when at least two non-advisory options recorded a vote and all give identical values
// on every from_choice path. Absent votes (an agent that was not asked) and advisory panels are ignored.
export type AgentAgreement = { recorded: number; absent: number; agree: boolean | null; invalid?: true };
export function agentAgreement(def: Definition, item: Item): AgentAgreement {
  const agents = (item.options ?? []).filter((o) => !o.advisory);
  const votes = agents.filter((o) => o.value !== null && o.value !== undefined);
  const paths = def.form.fields.flatMap((f) => (f.from_choice === undefined ? [] : [f.from_choice]));
  const values = votes.map((o) => paths.map((p) => voteValue(o, p)));
  let invalid = false;
  const malformed = values.some((row) => row.some((value) => value === undefined)) ||
    votes.some((o) => !isObject(o.value) || def.form.fields.some((field) => {
      if (field.from_choice === undefined || !field.schema) return false;
      const value = pathGet(o.value, field.from_choice);
      if (!Object.keys(schemaErrors(field.schema, value)).length) return false;
      // Current enum lists may change independently of a well-shaped recorded vote.
      // Only that incompatibility is a reviewable disagreement, never a dropped subject.
      const shape = { ...field.schema, properties: Object.fromEntries(Object.entries(field.schema.properties)
        .map(([key, property]) => { const { enum: _enum, ...rest } = property; return [key, rest]; })) };
      if (Object.keys(schemaErrors(shape, value)).length) return true;
      invalid = true;
      return false;
    }));
  const sigs = new Set(values.map(canonical));
  return { recorded: votes.length, absent: agents.length - votes.length, agree: votes.length < 2 || !paths.length || malformed ? null : !invalid && sigs.size === 1, ...(invalid ? { invalid: true as const } : {}) };
}

// The value every recorded non-advisory vote gives at `path`; undefined unless at least two exist and all match.
export function agreedValue(item: Item, path: string, field: Field): unknown {
  const votes = (item.options ?? []).filter((option) => !option.advisory && option.value !== null && option.value !== undefined);
  if (field.schema) {
    const key = path.slice((field.from_choice ?? field.key).length + 1);
    const property = field.schema.properties[key];
    const schema = property ? { type: "object" as const, properties: { [key]: property }, additionalProperties: false as const, ...(field.schema.required?.includes(key) ? { required: [key] } : {}) } : field.schema;
    if (votes.some((option) => Object.keys(schemaErrors(schema, property ? { [key]: pathGet(option.value, path) } : pathGet(option.value, field.from_choice ?? field.key))).length)) return undefined;
  }
  const values = votes.map((option) => voteValue(option, path));
  if (values.length < 2 || values.some((value) => value === undefined)) return undefined;
  return values.every((v) => canonical(v) === canonical(values[0])) ? values[0] : undefined;
}
