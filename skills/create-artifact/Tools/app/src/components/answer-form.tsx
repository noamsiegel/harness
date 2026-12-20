// Each answer stays beside the producer values and their source citations.
import { BookOpen, Check, ChevronDown, HelpCircle, Loader2, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldGroup } from "@/components/ui/field";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Kbd } from "@/components/ui/kbd";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Text } from "@/components/ui/typography";
import { Badge } from "@/components/ui/badge";
import type { Definition, Item } from "@/lib/api";
import { activeSchema, agreedValue, propertyOptions, voteValue, type SchemaProperty } from "../../worker/definition";
import { centsFromDollars, jsonObject, propertyValue, selectOptions, updateProperty, type FormValues } from "@/lib/answer-values";
import { evidenceFor, type Citation } from "@/lib/evidence";
import { formatValue, labelFor, pathGet, propertyLabel, readableText } from "@/lib/values";
import { cn } from "@/lib/utils";

type FormField = Definition["form"]["fields"][number];
type Row = { field: FormField; property?: SchemaProperty; key: string; label: string; path: string; required: boolean };
const rowErrorKey = (row: Row) => row.property ? `${row.field.key}.${row.key}` : row.field.key;

function display(value: unknown) {
  if (value === undefined) return "Not supplied";
  if (value === null) return "Not set";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (Array.isArray(value) && !value.length) return "None";
  // JSON whitespace gives structured values legal line breaks without splitting words.
  return readableText(typeof value === "object" ? JSON.stringify(value, null, 2) : formatValue(value));
}
const dollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
export function fieldDisplay(property: SchemaProperty | undefined, value: unknown, item?: Item, referenceSet?: unknown[]): string {
  const reference = property?.display?.reference;
  if (property?.display?.summary === "count" && Array.isArray(value)) {
    if (!referenceSet) return `${value.length} ${value.length === 1 ? "reference" : "references"}`;
    const scalar = { ...property, display: { ...property.display, summary: undefined } };
    return value.length ? value.map((id) => `Reference ${referenceSet.indexOf(id) + 1}: ${reference ? fieldDisplay(scalar, id, item) : `reference ${String(id).replace(/^.*:/, "").slice(0, 8)}`}`).join("; ") : "None";
  }
  if (reference && value != null) {
    if (reference.kind === "subject") {
      const subject = pathGet(item?.data, reference.path);
      return subject === undefined || subject === null ? reference.missing : value === subject ? reference.same : reference.different;
    }
    let records: unknown[] = [item?.data];
    for (const segment of reference.path.split(".")) records = records.flatMap((record) => {
      const next = pathGet(record, segment.replace(/\[\]$/, ""));
      return segment.endsWith("[]") ? Array.isArray(next) ? next : [] : [next];
    });
    const matches = records.filter((record) => pathGet(record, reference.value) === value);
    return matches.length === 1 ? reference.label.map((part) => {
      const fact = pathGet(matches[0], part.path);
      return part.format === "usd_cents" && typeof fact === "number" && Number.isSafeInteger(fact) ? dollars.format(fact / 100) : part.format === "short_reference" && typeof fact === "string" ? `reference ${fact.replace(/^.*:/, "").slice(0, 8)}` : fact == null ? "Unknown" : display(fact);
    }).join(" · ") : reference.missing;
  }
  if (property?.display?.identity && value != null) return "Recorded reference";
  return property?.display?.format === "usd_cents" && typeof value === "number" && Number.isSafeInteger(value)
    ? dollars.format(value / 100) : display(value);
}

// Sentences (a cure window, a quoted clause) need room to read and edit; short values stay on one line.
const longText = (value: unknown) => typeof value === "string" && (value.length > 60 || value.includes("\n"));

function PropertyInput({ id, property, raw, propertyKey, error, multiline, choiceLabels, onChange }: {
  id: string; property: SchemaProperty; raw: string; propertyKey: string;
  error?: string; multiline?: boolean; choiceLabels?: Record<string, string>; onChange: (value: string) => void;
}) {
  const value = jsonObject(raw)?.[propertyKey];
  // Fixed for the life of this control: switching Input/Textarea mid-typing would drop focus and keystrokes.
  const [longForm] = useState(multiline);
  const types = Array.isArray(property.type) ? property.type : [property.type];
  const isArray = types.includes("array");
  const isNumber = types.includes("integer") || types.includes("number");
  // A boolean is a choice too: Yes, No and, when the schema allows null, Not set.
  const choices: unknown[] | undefined = property.enum ?? (types.includes("boolean") ? [true, false, ...(types.includes("null") ? [null] : [])] : undefined);
  // Cents are entered and shown as dollars; the answer keeps integer cents.
  const cents = isNumber && property.display?.format === "usd_cents";
  const [draft, setDraft] = useState<{ raw: string; text: string } | null>(null);
  const text = draft?.raw === raw ? draft.text : value == null ? "" : Array.isArray(value) ? value.join(", ")
    : cents && typeof value === "number" ? (value / 100).toFixed(2) : String(value);
  const change = (text: string) => {
    const next = updateProperty(raw, propertyKey, cents ? centsFromDollars(text) : propertyValue(property, text));
    setDraft({ raw: next, text });
    onChange(next);
  };
  const common = { id, name: id, "aria-invalid": !!error, "aria-describedby": error ? `${id}-error` : undefined };
  return (
    <div className="flex min-w-0 items-center gap-1">
      {cents && <Text aria-hidden="true">USD</Text>}
      {choices && !choices.some((choice) => choice !== null) ? (
        <Text tone="muted">{value == null ? "No choices for the selected values." : `${display(value)} (not in current choices)`}</Text>
      ) : choices ? (
        <NativeSelect {...common} className="w-full" value={value === undefined ? "" : JSON.stringify(value)}
          onChange={(event) => onChange(updateProperty(raw, propertyKey, event.target.value === "" ? undefined : JSON.parse(event.target.value)))}>
          <NativeSelectOption value="">Choose...</NativeSelectOption>
          {value !== undefined && !choices.some((choice) => JSON.stringify(choice) === JSON.stringify(value)) &&
            <NativeSelectOption value={JSON.stringify(value)}>{choiceLabels ? "Saved selection" : display(value)} (not in current choices)</NativeSelectOption>}
          {choices.map((option) => <NativeSelectOption key={JSON.stringify(option)} value={JSON.stringify(option)}>{choiceLabels?.[String(option)] ? readableText(choiceLabels[String(option)]!) : display(option)}</NativeSelectOption>)}
        </NativeSelect>
      ) : (
        <>
          {longForm && !isArray && !isNumber && property.format !== "date" ? (
            <Textarea {...common} value={text} rows={3}
              placeholder={value === null ? "Not set (null)" : ""} onChange={(event) => change(event.target.value)} />
          ) : (
            // Never disabled: typing over a null answer replaces it, with no separate unlock step.
            <Input {...common} value={text}
              placeholder={value === null ? "Not set (null)" : isArray ? "IDs, separated by commas" : cents ? "Dollars, e.g. 25.00" : ""}
              type={property.format === "date" ? "date" : isNumber ? "number" : "text"}
              data-unit={cents ? "USD" : undefined}
              step={cents ? 0.01 : isNumber ? types.includes("integer") ? 1 : "any" : undefined}
              onChange={(event) => change(event.target.value)} />
          )}
          {types.includes("null") && (
            <Button type="button" variant={value === null ? "secondary" : "ghost"}
              aria-label={`Null ${labelFor(propertyKey)}`}
              title={value === null ? "Answer is null (not set). Type a value to replace it, or click to clear." : "Use null (not set)"} aria-pressed={value === null}
              onClick={() => onChange(updateProperty(raw, propertyKey, value === null ? undefined : null))}>
              Null
            </Button>
          )}
        </>
      )}
    </div>
  );
}

// A schema description opens on hover and keyboard focus of its label; the dotted underline is the only cue.
// Help stays open while the pointer is on it (WCAG 1.4.13). Inside the field scroller it is kept within that
// scroller and hidden once its label scrolls out; z-30 sits under the footer's z-40, so even a misplaced
// bubble (focus-opened at 1920x784 in the operator capture) never covers Save and next.
function FieldLabel({ id, label, description, required, boundary }: { id: string; label: string; description?: string; required: boolean; boundary?: HTMLElement | null }) {
  const text = <>{label}{required && <><Text tone="muted" className="ml-0.5" aria-hidden="true">*</Text><span className="sr-only"> (required)</span></>}</>;
  if (!description) return <Label id={`${id}-label`} htmlFor={id}>{text}</Label>;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Label id={`${id}-label`} htmlFor={id} tabIndex={0} className="inline-block min-h-6 cursor-help rounded-sm py-1 underline decoration-dotted underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-ring">{text}</Label>
      </TooltipTrigger>
      <TooltipContent side="top" className={boundary ? "z-30" : undefined} collisionBoundary={boundary ?? []} hideWhenDetached={Boolean(boundary)}>{description}</TooltipContent>
    </Tooltip>
  );
}

function FieldControl({ id, field, item, raw, error, describedBy, className, onChange, onRawEdit }: {
  id: string; field: FormField; item: Item; raw: string; error?: string; describedBy?: string; className?: string;
  onChange: (value: string) => void;
  onRawEdit?: () => void;
}) {
  const common = { id, name: field.key, "aria-invalid": !!error, "aria-describedby": describedBy };
  if (field.type === "select") return (
    <NativeSelect {...common} className={className} value={raw} onChange={(event) => onChange(event.target.value)}>
      <NativeSelectOption value="">Choose...</NativeSelectOption>
      {selectOptions(field, item).map((value) => <NativeSelectOption key={value} value={value}>{display(value)}</NativeSelectOption>)}
    </NativeSelect>
  );
  if (field.type === "json") return <Button {...common} type="button" variant="outline" onClick={onRawEdit}>Edit JSON in Case data</Button>;
  if (field.type === "textarea") return (
    <Textarea {...common} className={className} value={raw} rows={1} onChange={(event) => onChange(event.target.value)} />
  );
  return <Input {...common} className={className} value={raw} onChange={(event) => onChange(event.target.value)} />;
}

export function AnswerForm({ fields, item, values, errors, onChange, onSubmit, saving, status, onCitation, onChoose, chosen, hasSources, answered, reviewed = false, openSource, confirming = false, onReveal, facts, votes, onRawEdit }: {
  fields: Definition["form"]["fields"];
  item: Item;
  /** The reviewer has a saved answer here; its values, not the producer prefill, filled the form. */
  answered: boolean;
  values: FormValues;
  errors: Record<string, string>;
  onChange: (key: string, value: string) => void;
  onSubmit: () => void;
  saving: boolean;
  status: string | null;
  onCitation: (citation: Citation) => void;
  onChoose: (id: string) => void;
  chosen: string | null;
  hasSources: boolean;
  onRawEdit?: () => void;
  reviewed?: boolean;
  openSource?: string;
  confirming?: boolean;
  onReveal?: () => void;
  facts?: ReactNode;
  votes?: ReactNode;
}) {
  const [showAgreed, setShowAgreed] = useState(false);
  const [editingReferences, setEditingReferences] = useState<Set<string>>(() => new Set());
  const [expandedRationales, setExpandedRationales] = useState<Set<string>>(() => new Set());
  const [noteOpen, setNoteOpen] = useState(false);
  // Rows below the field scroller's fold, so required inputs are never hidden without a cue.
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  // State copy of the scroller for field help's collision boundary; the ref alone would not re-render the labels.
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  const viewportRef = useCallback((element: HTMLDivElement | null) => { scrollerRef.current = element; setScroller(element); }, []);
  const [below, setBelow] = useState({ count: 0, required: 0 });
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const measure = () => {
      const fold = scroller.getBoundingClientRect().bottom - 1;
      const hidden = [...scroller.querySelectorAll<HTMLElement>("tbody > tr")].filter((row) => row.getBoundingClientRect().top >= fold);
      const required = hidden.filter((row) => row.dataset.required !== undefined).length;
      setBelow((previous) => previous.count === hidden.length && previous.required === required ? previous : { count: hidden.length, required });
    };
    const observer = new ResizeObserver(measure);
    observer.observe(scroller);
    for (const child of scroller.children) observer.observe(child);
    scroller.addEventListener("scroll", measure, { passive: true });
    return () => {
      observer.disconnect();
      scroller.removeEventListener("scroll", measure);
    };
  });
  const options = (item.options ?? []).filter((option) => option.value !== null && option.value !== undefined);
  const absent = (item.options ?? []).filter((option) => option.value === null || option.value === undefined);
  const allRows = fields.flatMap<Row>((field) => {
    if (!field.schema) return [{ field, property: undefined, key: field.key, label: field.label ?? labelFor(field.key), path: field.from_choice ?? field.key, required: !!field.required }];
    // Rows outside the answered structure are not shown; the same function decides what the Worker requires.
    const active = activeSchema(field, jsonObject(values[field.key] ?? "") ?? {}, item).schema;
    return Object.entries(active.properties).map(([key, property]) => ({
      field, property, key, label: propertyLabel(key, property),
      path: `${field.from_choice ?? field.key}.${key}`, required: !!active.required?.includes(key),
    }));
  });
  // A select narrowed to one choice is already decided: it stays hidden and initialValues submits that choice.
  const rows = allRows.filter((row) => row.property || row.field.type !== "select" || selectOptions(row.field, item).length !== 1);
  // The comparison table holds only form fields some recorded agent supplied (all properties of a supplied
  // structured field stay together); fields no agent supplies sit beside Save and next.
  const tableRows = options.length ? rows.filter((row) => options.some((option) => voteValue(option, row.field.from_choice ?? row.field.key) !== undefined)) : rows;
  const ownRows = rows.filter((row) => !tableRows.includes(row));
  const decisionRows = tableRows.filter(row => row.property?.display?.choices);
  const collapsed = tableRows.filter((row) => agreedValue(item, row.path, row.field) !== undefined && (!row.required || row.property?.display?.identity) && !errors[rowErrorKey(row)]);
  const visibleRows = (showAgreed ? tableRows : tableRows.filter((row) => !collapsed.includes(row))).filter(row => !decisionRows.includes(row));
  const summaryRows = tableRows.filter((row) => !row.property?.display?.identity && agreedValue(item, row.path, row.field) !== undefined);
  const agreedNulls = summaryRows.filter((row) => agreedValue(item, row.path, row.field) === null).length;
  const nonemptyAgreement = tableRows.some((row) => {
    const value = agreedValue(item, row.path, row.field);
    return value !== undefined && value !== null && value !== "" && (!Array.isArray(value) || value.length > 0);
  });
  const errorText = (id: string, error?: string, className?: string) =>
    error && <FieldError id={`${id}-error`} className={className}>{error}</FieldError>;
  // A producer prefill names its source while the answer still holds that value and no saved answer replaced it.
  const prefillNote = (row: Row) => {
    const entry = item.prefill?.[rowErrorKey(row)];
    if (!entry || answered) return null;
    const raw = values[row.field.key] ?? "";
    let current: unknown;
    if (row.property) current = jsonObject(raw)?.[row.key];
    else try { current = JSON.parse(raw); } catch { current = undefined; }
    return JSON.stringify(current) === JSON.stringify(entry.value) && <Text as="p" size="caption" tone="muted" className="mt-1">Prefilled: {entry.note}</Text>;
  };
  const propertyInput = (row: Row, id: string): ReactNode => {
    const raw = values[row.field.key] ?? "";
    const current = jsonObject(raw)?.[row.key];
    const multiline = longText(current) || options.some((option) => longText(voteValue(option, row.path)));
    const choiceLabels = row.field.options_from?.[row.key]
      ? Object.fromEntries(propertyOptions(row.field, row.key, item).map((option) => [option.value, option.label])) : undefined;
    if ((row.property?.display?.identity || row.property?.display?.summary === "count") && !editingReferences.has(id))
      return <Button type="button" variant="outline" onClick={() => setEditingReferences((previous) => new Set([...previous, id]))}>{fieldDisplay(row.property, current, item)} · Edit references</Button>;
    return <><div data-case-data={row.property?.display?.identity || row.property?.display?.summary === "count" ? "" : undefined}><PropertyInput id={id} property={row.property!} propertyKey={row.key} raw={raw} error={errors[rowErrorKey(row)]} multiline={multiline} choiceLabels={choiceLabels} onChange={(value) => onChange(row.field.key, value)} /></div>
      {row.property?.display?.format === "usd_cents" && typeof current === "number" && <Text as="p" size="caption" tone="muted" className="mt-1">{fieldDisplay(row.property, current)}</Text>}
      {prefillNote(row)}</>;
  };
  const confirmValue = (row: (typeof allRows)[number]) =>
    row.property ? jsonObject(values[row.field.key])?.[row.key] : values[row.field.key];
  const isUnset = (value: unknown) =>
    value === null || value === undefined || value === "" || (Array.isArray(value) && value.length === 0);
  const confirmCandidates = confirming ? allRows.filter((row) => row.property || values[row.field.key]) : [];
  // Empty agreed values are counted, not listed, matching the Agreed summary.
  const confirmRows = {
    set: confirmCandidates.filter((row) => !isUnset(confirmValue(row))),
    unset: confirmCandidates.filter((row) => isUnset(confirmValue(row))).length,
  };
  if (confirming) return (
    <form noValidate onSubmit={(event) => { event.preventDefault(); onSubmit(); }} className="flex max-h-full min-h-0 flex-initial flex-col">
      <ScrollArea className="min-h-0 flex-initial" viewportProps={{ "data-review-fields": "", className: "@container relative" }}>
        {facts}
        <Text as="p" className="py-3"><Text weight="medium">All agents: </Text>
          {confirmRows.set.map((row, index) =>
            <span key={row.path}>{index > 0 && " · "}{row.label}: {fieldDisplay(row.property, confirmValue(row), item)}</span>)}
          {confirmRows.unset > 0 && <span>{confirmRows.set.length > 0 && " · "}{confirmRows.unset} {confirmRows.unset === 1 ? "field" : "fields"} not set</span>}
        </Text>
        {absent.length > 0 && <Text as="p" tone="muted">No recorded vote: {absent.map((option) => option.label ?? option.id).join(", ")}.</Text>}
        {votes}
      </ScrollArea>
      <div data-review-footer="" className="flex shrink-0 flex-wrap items-center gap-3 border-t py-3">
        <Button type="button" disabled={saving} onClick={onSubmit}>{saving && <Loader2 className="animate-spin" />}Confirm<Kbd>Enter</Kbd></Button>
        <Button type="button" variant="outline" onClick={onReveal}>Change</Button>
        {status && <Text role="status" tone="muted" className="basis-full">{status}</Text>}
      </div>
    </form>
  );
  return (
    <form noValidate onSubmit={(event) => { event.preventDefault(); onSubmit(); }} className="flex max-h-full min-h-0 flex-initial flex-col">
      {/* relative: absolutely positioned descendants (sr-only labels) stay clipped here instead of stretching the page. */}
      <ScrollArea className="min-h-0 flex-initial" viewportRef={viewportRef}
        viewportProps={{ "data-review-fields": "", className: "@container relative" }}>
      {facts}
      <div className={votes ? "grid min-w-0 gap-4 @7xl:grid-cols-5" : undefined}><div className={votes ? "min-w-0 @7xl:col-span-3" : "min-w-0"}>
      {absent.length > 0 && <Text as="p" tone="muted" className="py-2">No recorded vote: {absent.map((option) => option.label ?? option.id).join(", ")}.</Text>}
      <div className="flex flex-wrap gap-2 py-2 @min-[44rem]:hidden">
        {options.map((option) => <Button key={option.id} type="button" variant="outline" aria-pressed={chosen === option.id} onClick={() => onChoose(option.id)}>Use: {option.label ?? option.id}</Button>)}
      </div>
      {collapsed.length > 0 && nonemptyAgreement && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b py-3">
          <Text as="p" tone="muted" className="min-w-0 flex-[1_1_20rem]">
            <Text weight="medium">Agreed: </Text>
            {summaryRows.filter((row) => agreedValue(item, row.path, row.field) !== null).map((row, index) => {
              const value = agreedValue(item, row.path, row.field);
              const isIds = row.property?.display?.summary === "count";
              return <span key={row.path} title={isIds ? formatValue(value) : undefined}>{index > 0 && " · "}{row.label}: {fieldDisplay(row.property, value)}</span>;
            })}
            {agreedNulls > 0 && <span>{summaryRows.some((row) => agreedValue(item, row.path, row.field) !== null) && " · "}{agreedNulls} {agreedNulls === 1 ? "field" : "fields"} not set</span>}
            {summaryRows.length === 0 && "Subject identity confirmed"}
          </Text>
          <Button type="button" variant="ghost" aria-expanded={showAgreed} onClick={() => setShowAgreed((open) => !open)}>
            {showAgreed ? "Collapse agreed fields" : `Edit ${collapsed.length} agreed fields`}
          </Button>
        </div>
      )}
      {visibleRows.length > 0 && <div>
        <Table variant="comparison" className="block w-full border-collapse @min-[44rem]:table @min-[44rem]:table-fixed" aria-label="Confirm each field against the model values">
          <colgroup className="hidden @min-[44rem]:table-column-group">
            <col className="w-1/5" />
            {options.map((option) => <col key={option.id} />)}
            <col className="w-1/3" />
          </colgroup>
          <TableHeader className="hidden bg-background @min-[44rem]:table-header-group">
            <TableRow variant="comparison">
              <TableHead variant="comparison" scope="col" title="* Required. Click an agent value to copy one field."><Text tone="muted" weight="medium">Confirm field</Text></TableHead>
              {options.map((option) => (
                <TableHead variant="comparison" scope="col" key={option.id}>
                  <Text weight="medium" className="block" title={option.label ?? option.id}>{option.label ?? option.id}</Text>
                  <Button type="button" variant="outline" size="sm" className="mt-1"
                    aria-pressed={chosen === option.id} disabled={option.value == null} onClick={() => onChoose(option.id)}
                    title={`Use all values from ${option.label ?? option.id}`}>
                    Use<span className="sr-only"> values from {option.label ?? option.id}</span>
                  </Button>
                </TableHead>
              ))}
              <TableHead variant="comparison" scope="col"><Text weight="semibold">Your answer</Text></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody className="block @min-[44rem]:table-row-group">
            {visibleRows.map((row) => {
              const { field, property, key, label, path, required } = row;
              const id = `field-${field.key}-${key}`;
              const error = errors[rowErrorKey(row)];
              const votes = options.map((option) => voteValue(option, path));
              // Only compared answer values can differ; free-text explanations always do. Advisory columns never count.
              const agentVotes = options.flatMap((option, index) => option.advisory ? [] : [votes[index]]);
              const differs = field.from_choice !== undefined && agentVotes.length > 1 && new Set(agentVotes.map((value) => JSON.stringify(value ?? null))).size > 1;
              const raw = values[field.key] ?? "";
              const current = property ? jsonObject(raw)?.[key] : raw;
              return (
                <TableRow variant="comparison" key={rowErrorKey(row)} data-required={required || undefined} className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,12rem),1fr))] py-2 @min-[44rem]:table-row">
                  <TableHead variant="comparison" scope="row" className="col-span-full">
                    <FieldLabel id={id} label={label} description={property ? property.description : field.help} required={required} boundary={scroller} />
                    {differs && !reviewed && <Text size="caption" tone="muted" className="block">Agents differ: check the source</Text>}
                  </TableHead>
                  {options.map((option, index) => {
                    const evidence = evidenceFor(item, option, key);
                    const value = votes[index];
                    const canCopy = value !== undefined;
                    const expansionKey = `${option.id}:${path}`;
                    const referenceSet = property?.display?.summary === "count" && new Set(votes.map((vote) => JSON.stringify(Array.isArray(vote) ? [...new Set(vote)].sort() : vote))).size > 1
                      ? [...new Set(votes.flatMap((vote) => Array.isArray(vote) ? vote : []))] : undefined;
                    const shown = fieldDisplay(property, value, item, referenceSet);
                    const expandable = longText(shown);
                    const expanded = expandedRationales.has(expansionKey);
                    const matches = canCopy && JSON.stringify(current) === JSON.stringify(value);
                    return (
                      <TableCell variant="comparison" key={option.id} className={cn("min-w-0", differs && "bg-accent/50")}>
                        <Text size="caption" weight="medium" className="mb-1 block @min-[44rem]:hidden">{option.label ?? option.id}</Text>
                        <div className="flex min-w-0 flex-wrap items-start gap-1">
                          <Button type="button" variant="recommendation" disabled={!canCopy}
                            title={`${shown}${canCopy ? " · Click to use this value" : ""}`}
                            aria-label={`Use ${option.label ?? option.id} ${label}: ${shown}${matches ? " (matches your answer)" : ""}`}
                            onClick={() => onChange(field.key, property ? updateProperty(raw, key, value) : typeof value === "string" ? value : JSON.stringify(value))}>
                            <Text weight={differs ? "medium" : "normal"} className={cn("min-w-0", expandable && !expanded && "line-clamp-3")} title={expandable ? shown : undefined}>{shown}</Text>
                            {matches && <Check aria-hidden="true" data-icon="inline-end" />}
                          </Button>
                          {expandable && (
                            <Button type="button" variant="ghost" className="basis-full justify-start" aria-expanded={expanded}
                              aria-label={`${expanded ? "Less" : "More"} ${option.label ?? option.id} ${key === "rationale" ? "rationale" : label}`}
                              onClick={() => setExpandedRationales((previous) => {
                                const next = new Set(previous); if (next.has(expansionKey)) next.delete(expansionKey); else next.add(expansionKey); return next;
                              })}>{expanded ? "Less" : "More"}</Button>
                          )}
                          {evidence.filter((record) => !openSource || record.citation?.file !== openSource).map((record, n) => record.citation ? (
                            <Button key={n} type="button" variant="ghost" size="icon"
                              aria-label={`Open ${option.label ?? option.id} source for ${label}: ${record.label}`}
                              title={`${record.label}${record.quote ? `: ${record.quote}` : ""}`}
                              onClick={() => onCitation(record.citation!)}>
                              <BookOpen data-icon="inline-start" />
                            </Button>
                          ) : <Text key={n} tone="muted" className="shrink-0" title={record.label} aria-label={record.label}>?</Text>)}
                        </div>
                      </TableCell>
                    );
                  })}
                  <TableCell variant="comparison" className="col-span-full min-w-0">
                    <Field data-invalid={!!error} aria-labelledby={`${id}-label`}>
                      <Text size="caption" weight="medium" className="block @min-[44rem]:hidden">Your answer</Text>
                      {property ? propertyInput(row, id)
                        : <FieldControl id={id} field={field} item={item} raw={raw} error={error} className="w-full"
                          describedBy={error ? `${id}-error` : undefined} onRawEdit={onRawEdit} onChange={(value) => onChange(field.key, value)} />}
                      {!property && prefillNote(row)}
                      {errorText(id, error)}
                    </Field>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>}
      </div>
      {votes && <div className="min-w-0 @7xl:col-span-2">{votes}</div>}
      </div>
      </ScrollArea>
      <FieldGroup data-review-footer="" className="relative z-40 shrink-0 gap-2 border-t bg-background py-3">
      {decisionRows.map(row => {
        const current = jsonObject(values[row.field.key] ?? "")?.[row.key];
        const counts = new Map<string, number>();
        for (const option of options) {
          const value = voteValue(option, row.path);
          if (value !== undefined) {
            const label = `${String(value)}${option.advisory ? " (unverified)" : ""}`;
            counts.set(label, (counts.get(label) ?? 0) + 1);
          }
        }
        return <Field key={row.path} className="gap-3 py-4" data-invalid={!!errors[rowErrorKey(row)]}>
          <Label>{row.label}</Label>
          <div className="flex flex-wrap gap-3" role="group" aria-label={row.label}>
            {row.property!.display!.choices!.map(choice => {
              const Icon = choice.status === "success" ? Check : choice.status === "error" ? X : HelpCircle;
              return <Button key={choice.value} type="button" size="lg" variant={choice.status}
                aria-label={choice.label} aria-pressed={current === choice.value}
                onClick={() => onChange(row.field.key, updateProperty(values[row.field.key] ?? "", row.key, choice.value))}>
                <Icon aria-hidden="true" />{choice.label}
              </Button>;
            })}
          </div>
          <div role="group" className="flex flex-wrap gap-2" aria-label="Agent votes">
            {[...counts].map(([label, count]) => <Badge key={label} variant="secondary">{label.replace(/ \(unverified\)$/, "")} ×{count}{label.endsWith("(unverified)") ? " (unverified)" : ""}</Badge>)}
          </div>
          {errorText(`field-${row.field.key}-${row.key}`, errors[rowErrorKey(row)])}
        </Field>;
      })}
        {Object.entries(errors).filter(([key]) => !allRows.some((row) => key === rowErrorKey(row)))
          .map(([key, message]) => <FieldError key={key}>{labelFor(key)}: {message}</FieldError>)}
        {ownRows.map((row) => {
          const id = `field-${row.field.key}-${row.key}`;
          const error = errors[rowErrorKey(row)];
          const help = !row.property && row.field.help;
          const optionalNote = row.field.key === "note" && !row.required && !row.property && row.field.type === "textarea";
          if (optionalNote && !noteOpen && !values[row.field.key] && !error) return <Button key={row.field.key} type="button" variant="link" className="self-start" aria-expanded={false} onClick={() => {
            setNoteOpen(true);
            requestAnimationFrame(() => document.getElementById(id)?.focus());
          }}>Add note</Button>;
          return (
            <Field key={rowErrorKey(row)} orientation="horizontal" data-invalid={!!error} className="flex-wrap gap-x-3 gap-y-1" data-own-field={row.field.key}>
              <FieldLabel id={id} label={row.label} description={row.property?.description} required={row.required} />
              {row.property ? <div className="min-w-0 flex-[1_1_12rem]">{propertyInput(row, id)}</div>
                : <FieldControl id={id} field={row.field} item={item} raw={values[row.field.key] ?? ""} error={error} onRawEdit={onRawEdit}
                  className={row.field.type === "select" ? undefined : "min-w-0 flex-[1_1_20rem]"}
                  describedBy={[error && `${id}-error`, help && `${id}-help`].filter(Boolean).join(" ") || undefined}
                  onChange={(value) => onChange(row.field.key, value)} />}
              {help && <FieldDescription id={`${id}-help`} className="min-w-0 flex-[1_1_16rem]">{help}</FieldDescription>}
              {errorText(id, error, "basis-full")}
            </Field>
          );
        })}
        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" onClick={onSubmit} disabled={saving}>{saving && <Loader2 data-icon="inline-start" className="animate-spin" />}Save and next<Kbd className="ml-1">⌘ Enter</Kbd></Button>
          <Text tone="muted" role="status" className="min-w-0 flex-[1_1_20rem]">{status ?? (!reviewed && !decisionRows.length ? (hasSources ? "* Required · Check the source before saving."
            : "* Required · This item has no source document: decide from the ledger and the agents' rationales.") : null)}</Text>
          {below.count > 0 && (
            <Button type="button" variant="ghost" onClick={() => scrollerRef.current?.scrollBy({ top: scrollerRef.current.clientHeight * 0.8, behavior: "smooth" })}>
              <ChevronDown data-icon="inline-start" />{below.count} more {below.count === 1 ? "field" : "fields"} below{below.required ? `, ${below.required} required` : ""}
            </Button>
          )}
        </div>
      </FieldGroup>
    </form>
  );
}
