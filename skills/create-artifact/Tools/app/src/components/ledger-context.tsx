import { useEffect, useRef, useState } from "react";
import { dataDisplayRule, type DataDisplay, type Field, type Item } from "../../worker/definition";
import { recordTargets, updateProperty, type RecordTarget, type FormValues } from "../lib/answer-values";
import { pathGet, readableDate, readableText } from "../lib/values";
import { Button } from "./ui/button";
import { cn } from "../lib/utils";
import { isObject } from "../lib/values";
import { citedRecordAgents } from "../lib/evidence";
import { ScrollArea } from "./ui/scroll-area";
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "./ui/table";
import { Text } from "./ui/typography";
import { Empty, EmptyDescription } from "./ui/empty";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./ui/tabs";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "./ui/collapsible";

const dollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

function knownDate(value: unknown): string | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  return readableDate(value) ? value : null;
}

function runningTotals(lines: Record<string, unknown>[]): (number | null)[] {
  let total: number | null = 0;
  return lines.map((line) => {
    const amount = line.amount_cents;
    total = total !== null && typeof amount === "number" && Number.isSafeInteger(amount) && Number.isSafeInteger(total + amount)
      ? total + amount : null;
    return total;
  });
}

function ExistingRecords({ rows, recordCount, scoped, subject, targets, onUse }: {
  rows: { record: Record<string, unknown>; agents: string[] }[];
  recordCount: number; scoped: boolean; subject: unknown;
  targets: RecordTarget[]; onUse?: (field: string, property: string, value: string) => void;
}) {
  const hasSchedule = rows.some(({ record }) => typeof record.from_payment_schedule === "boolean" || knownDate(record.coverage_start) !== null || knownDate(record.coverage_end) !== null);
  return (
    <section aria-label="Existing records" className="py-3">
      <Text as="p" weight="medium" className="px-3">Existing records</Text>
      <Text as="p" size="caption" tone="muted" className="px-3 py-2">{scoped ? "Records for the subject account" : "All case records; no account key supplied on records"}</Text>
      {!recordCount ? <Text as="p" className="px-3">No existing records on this case</Text> :
        !rows.length ? <Text as="p" className="px-3">{typeof subject === "string" ? "No existing records for the subject account" : "Subject account unavailable; account-scoped records cannot be selected"}</Text> : (
        <Table variant="ledger">
          <TableCaption>Existing records. Cited rows name the AI reviewers who referenced them.</TableCaption>
          <TableHeader>
            <TableRow variant="ledger">
              <TableHead variant="ledger" scope="col" className="text-right">Amount</TableHead>
              <TableHead variant="ledger" scope="col">Notice date</TableHead>
              <TableHead variant="ledger" scope="col">Category / subcategory</TableHead>
              <TableHead variant="ledger" scope="col">Created date</TableHead>
              <TableHead variant="ledger" scope="col">Status</TableHead>
              <TableHead variant="ledger" scope="col">Cited by</TableHead>
              {hasSchedule && <TableHead variant="ledger" scope="col">Payment schedule / period</TableHead>}
              {!!targets.length && onUse && <TableHead variant="ledger" scope="col">Answer</TableHead>}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map(({ record, agents }, index) => {
              const amount = typeof record.amount_cents === "number" && Number.isSafeInteger(record.amount_cents) ? record.amount_cents : null;
              const createdDate = typeof record.created_at === "string" && /^\d{4}-\d{2}-\d{2}T/.test(record.created_at) && Number.isFinite(Date.parse(record.created_at))
                ? knownDate(record.created_at.slice(0, 10)) : knownDate(record.created_at);
              const start = readableDate(record.coverage_start);
              const end = readableDate(record.coverage_end);
              const schedule = record.from_payment_schedule === true ? "From a payment schedule" : record.from_payment_schedule === false ? "Not from a payment schedule" : null;
              return (
                <TableRow variant="ledger" key={typeof record.record_id === "string" ? record.record_id : index}
                  data-state={agents.length ? "selected" : undefined} data-record-cited={agents.length ? "true" : undefined}
                  title={typeof record.record_id === "string" ? record.record_id : undefined}>
                  <TableCell variant="ledger" className="whitespace-nowrap text-right tabular-nums">{amount === null ? "Unknown" : dollars.format(amount / 100)}</TableCell>
                  <TableCell variant="ledger" className="whitespace-nowrap tabular-nums">{readableDate(record.notice_date) ?? "Unknown"}</TableCell>
                  <TableCell variant="ledger">{typeof record.category === "string" ? record.category : "Unknown"} / {typeof record.subcategory === "string" ? record.subcategory : "Unknown"}</TableCell>
                  <TableCell variant="ledger" className="whitespace-nowrap tabular-nums">{readableDate(createdDate) ?? "Unknown"}</TableCell>
                  <TableCell variant="ledger">
                    <Text as="p">{record.draft === true ? "Draft" : record.draft === false ? "Not draft" : "Draft: Unknown"}</Text>
                    <Text as="p">{record.customer_visible === true ? "Visible to customer" : record.customer_visible === false ? "Not visible to customer" : "Customer visibility: Unknown"}</Text>
                  </TableCell>
                  <TableCell variant="ledger">{agents.length ? agents.join(", ") : "Not cited"}</TableCell>
                  {hasSchedule && <TableCell variant="ledger">
                    {schedule && <Text as="p">{schedule}</Text>}
                    {(start || end) && <Text as="p">{start ?? "Start unknown"} to {end ?? "end unknown"}</Text>}
                    {!schedule && !start && !end && "Unknown"}
                  </TableCell>}
                  {!!targets.length && onUse && <TableCell variant="ledger">
                    {targets.map((target) => {
                      const id = pathGet(record, target.source.value);
                      return typeof id === "string" ? <Button key={`${target.field}.${target.property}`} type="button" variant="outline"
                        onClick={() => onUse(target.field, target.property, id)}>Use this record</Button> : null;
                    })}
                  </TableCell>}
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
    </section>
  );
}

export function LedgerContext({ item, citedLineKey, fields = [], values = {}, onChange, display }: {
  item: Item; citedLineKey?: string | null; fields?: Field[]; values?: FormValues; onChange?: (field: string, raw: string) => void; display?: DataDisplay[];
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const target = useRef<HTMLTableRowElement>(null);
  const data = item.data ?? {};
  const bundle = isObject(data.case_context) ? data.case_context : null;
  const subject = Array.isArray(data.subject) ? data.subject : null;
  const accounts = bundle && Array.isArray(bundle.accounts) ? bundle.accounts.filter(isObject) : [];
  const matches = typeof subject?.[0] === "string" ? accounts.filter((account) => account.account_id === subject[0]) : [];
  const capture = matches.length === 1 && isObject(matches[0].capture) ? matches[0].capture : null;
  const capturedSubject = !Object.hasOwn(data, "case_context") && !Object.hasOwn(data, "subject") && isObject(data.ledger_line) ? data.ledger_line : null;
  const subjectKey = subject ? (typeof subject[1] === "string" ? subject[1] : null) :
    capturedSubject && typeof capturedSubject.line_key === "string" ? capturedSubject.line_key : null;
  const lines = capture && Array.isArray(capture.lines) ? capture.lines.filter(isObject) : capturedSubject ? [capturedSubject] : [];
  const lineKeys = new Set(lines.flatMap((line) => typeof line.line_key === "string" ? [line.line_key] : []));
  const citedKey = typeof citedLineKey === "string" && lineKeys.has(citedLineKey) ? citedLineKey : null;
  const targetKey = citedKey ?? subjectKey;
  const [selectedTab, setSelectedTab] = useState({ itemKey: item.key, citedKey, value: "ledger" });
  const activeTab = selectedTab.itemKey === item.key && selectedTab.citedKey === citedKey ? selectedTab.value : "ledger";
  if (selectedTab.itemKey !== item.key || selectedTab.citedKey !== citedKey) {
    setSelectedTab({ itemKey: item.key, citedKey, value: "ledger" });
  }
  const records = Array.isArray(bundle?.records) ? bundle.records.filter(isObject) : null;
  // organization_id identifies an association, not an account. Only an explicit account key can scope this table.
  const scopedRecords = records?.some((record) => Object.hasOwn(record, "account_id")) ?? false;
  const shownRecords = (records ?? []).filter((record) => !scopedRecords || (typeof subject?.[0] === "string" && record.account_id === subject[0]))
    .map((record) => ({ record, agents: citedRecordAgents(item, record.record_id) }));
  const citedRecordCount = shownRecords.filter(({ agents }) => agents.length > 0).length;
  const targets = recordTargets(fields, values, item);
  const totals = runningTotals(lines);
  const evidenceKeys = new Set<string>();
  for (const voter of Array.isArray(data.votes) ? data.votes : []) {
    if (!capture || !isObject(voter) || !Array.isArray(voter.evidence)) continue;
    for (const evidence of voter.evidence) {
      if (isObject(evidence) && evidence.source === "ledger_capture" && typeof evidence.source_ref === "string" &&
        lineKeys.has(evidence.source_ref) && (evidence.account_id === undefined || evidence.account_id === subject?.[0])) {
        evidenceKeys.add(evidence.source_ref);
      }
    }
  }
  const context = isObject(data.context) ? data.context : {};
  const ownershipStart = knownDate(Object.hasOwn(context, "ownership_start") ? context.ownership_start : bundle?.ownership_start);
  const ownershipEnd = knownDate(Object.hasOwn(context, "ownership_end") ? context.ownership_end : bundle?.ownership_end);
  const coverageStart = knownDate(capture?.covered_from);
  const coverageEnd = knownDate(capture?.covered_to);
  const boundary = Object.hasOwn(context, "decision_boundary") ? context.decision_boundary : bundle?.decision_boundary;
  const boundaryDate = typeof boundary === "string" && /^\d{4}-\d{2}-\d{2}T/.test(boundary) && Number.isFinite(Date.parse(boundary)) ? knownDate(boundary.slice(0, 10)) : knownDate(boundary);
  const boundaryLabels = dataDisplayRule({ layout: { data_display: display } }, "case_context.decision_boundary_source")?.value_labels;
  const boundarySource = typeof bundle?.decision_boundary_source === "string" ? boundaryLabels?.[bundle.decision_boundary_source] ?? "Source unknown" : "Source unknown";
  const caption = [
    capturedSubject ? "Only the line under review is available; full ledger unavailable" : `Captured records from ${coverageStart ?? "an unknown start date"} through ${coverageEnd ?? "an unknown end date"}`,
    `Owned from ${ownershipStart ?? "an unknown start date"}; ${ownershipEnd ? `ownership ended ${ownershipEnd}` : "ownership end date unknown"}`,
    boundaryDate ? `New lines after ${readableDate(boundaryDate)} (${boundarySource.toLowerCase()})` : `Cut-off date unknown (${boundarySource.toLowerCase()})`,
    "Running total of captured lines",
  ].join(" · ");
  const summary = `${capturedSubject ? "Only the line under review is available" : `Records ${readableDate(coverageStart) ?? "start unknown"} to ${readableDate(coverageEnd) ?? "end unknown"}`} · ${boundaryDate ? `New lines after ${readableDate(boundaryDate)}` : "Cut-off date unknown"}`;

  useEffect(() => {
    if (activeTab !== "ledger") return;
    const viewport = scroller.current;
    const row = target.current;
    if (!viewport) return;
    if (!row) {
      viewport.scrollTop = 0;
      return;
    }
    const rowBox = row.getBoundingClientRect();
    const viewportBox = viewport.getBoundingClientRect();
    const headerHeight = viewport.querySelector("thead")?.getBoundingClientRect().height ?? 0;
    viewport.scrollTop += rowBox.top - viewportBox.top - headerHeight - (viewport.clientHeight - headerHeight - rowBox.height) / 2;
  }, [item, targetKey, activeTab]);

  const ledger = (
      <ScrollArea viewportRef={scroller} viewportProps={{ role: "region", "aria-label": "Account ledger rows", tabIndex: 0 }} className="relative min-h-0 flex-1">
      {lines.length ? (
          <Table variant="ledger" className="w-full table-auto border-collapse">
            <TableCaption className="sr-only">{capturedSubject ? "Captured subject only" : "Captured account ledger"}. Running total of captured lines. Subject identifies the item under review; cited marks vote evidence; viewing marks the selected citation.</TableCaption>
            <TableHeader className="sticky top-0 z-10 bg-background">
              <TableRow variant="ledger">
                <TableHead variant="ledger" scope="col" className="whitespace-nowrap">Date</TableHead>
                <TableHead variant="ledger" scope="col" className="w-full">Description</TableHead>
                <TableHead variant="ledger" scope="col" className="text-right">Amount</TableHead>
                <TableHead variant="ledger" scope="col" className="whitespace-nowrap text-right">Running total</TableHead>
                <TableHead variant="ledger" scope="col" className="whitespace-nowrap" title="Whether the producer recorded this line as coming from a payment schedule.">Scheduled?</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {lines.map((line, index) => {
                const key = typeof line.line_key === "string" ? line.line_key : null;
                const isSubject = key !== null && key === subjectKey;
                const isCited = key !== null && key === citedKey;
                const hasEvidence = key !== null && evidenceKeys.has(key);
                const postedOn = knownDate(line.posted_on ?? (capturedSubject ? line.date : null));
                const outsideOwnership = postedOn !== null && ((ownershipStart !== null && postedOn < ownershipStart) || (ownershipEnd !== null && postedOn > ownershipEnd));
                const amount = typeof line.amount_cents === "number" && Number.isSafeInteger(line.amount_cents) ? line.amount_cents : null;
                const runningTotal = totals[index];
                const description = typeof line.description === "string" ? line.description : "Description unavailable";
                return (
                  <TableRow variant="ledger" key={key ?? index} ref={key !== null && key === targetKey ? target : undefined}
                    aria-current={isSubject ? "true" : undefined} data-subject={isSubject || undefined} data-cited={isCited || undefined}
                    data-evidence={hasEvidence || undefined} data-outside-ownership={outsideOwnership || undefined}
                    className={cn("border-b border-border/50", isSubject && "bg-accent", isCited && "outline-1 -outline-offset-1 outline-ring")}>
                    <TableCell variant="ledger" className="whitespace-nowrap tabular-nums" title={outsideOwnership ? "Outside known ownership dates" : undefined}><Text tone={outsideOwnership ? "muted" : "default"}>{readableDate(postedOn) ?? "Unknown"}</Text></TableCell>
                    <TableCell variant="ledger"><div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                      <Text tone={outsideOwnership ? "muted" : "default"} weight={isSubject ? "medium" : "normal"}>{description}</Text>
                      {isSubject && <Text size="caption" weight="medium">Under review</Text>}
                      {hasEvidence && <Text size="caption">Agent evidence</Text>}
                      {isCited && <Text size="caption" weight="medium">Evidence selected</Text>}
                    </div></TableCell>
                    <TableCell variant="ledger" className="whitespace-nowrap text-right tabular-nums"><Text tone={outsideOwnership ? "muted" : "default"}>{amount === null ? "Unknown" : <>{amount < 0 && <Text size="caption" className="mr-1">Credit</Text>}{dollars.format(amount / 100)}</>}</Text></TableCell>
                    <TableCell variant="ledger" className="whitespace-nowrap text-right tabular-nums">{runningTotal === null ? "Unknown" : dollars.format(runningTotal / 100)}</TableCell>
                    <TableCell variant="ledger"><Text size="caption" tone={outsideOwnership ? "muted" : "default"}>{line.scheduled === true ? "Yes" : line.scheduled === false ? "No" : "Unknown"}</Text></TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
      ) : <Empty className="items-start px-3 py-4"><EmptyDescription>{capture ? "No ledger rows in this account’s capture." : "No ledger capture available for this subject account."}</EmptyDescription></Empty>}
      </ScrollArea>
  );

  return (
    <section aria-label="Ledger context" className="@container flex max-h-max min-h-0 basis-80 grow shrink-0 flex-col overflow-hidden border-b bg-background">
      <Collapsible open={detailsOpen} onOpenChange={setDetailsOpen} className="shrink-0 px-3 py-2">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <Text as="div" size="caption" tone="muted">{summary}</Text>
          <CollapsibleTrigger asChild><Button type="button" variant="ghost" size="sm">Dates and ownership</Button></CollapsibleTrigger>
        </div>
        <CollapsibleContent forceMount hidden={!detailsOpen} className="space-y-2 py-2">
          <Text as="p" size="caption" tone="muted">{readableText(caption)}</Text>
          <Text as="p" size="caption" data-case-data="">Source record: {typeof bundle?.decision_boundary_record === "string" ? bundle.decision_boundary_record : "Unknown"}</Text>
        </CollapsibleContent>
      </Collapsible>
      {records === null ? ledger : (
        <Tabs value={activeTab} onValueChange={(value) => setSelectedTab({ itemKey: item.key, citedKey, value })} className="min-h-0 flex-1">
          <TabsList aria-label="Case context" className="mx-3 shrink-0">
            <TabsTrigger value="ledger">Ledger lines ({lines.length})</TabsTrigger>
            <TabsTrigger value="records">Existing records ({shownRecords.length}) · {citedRecordCount} cited</TabsTrigger>
          </TabsList>
          <TabsContent value="ledger" forceMount hidden={activeTab !== "ledger"} className={cn("min-h-0", activeTab === "ledger" ? "flex flex-col" : "hidden")}>
            {ledger}
          </TabsContent>
          <TabsContent value="records" forceMount hidden={activeTab !== "records"} className={cn("min-h-0", activeTab === "records" ? "flex flex-col" : "hidden")}>
            <ScrollArea viewportProps={{ role: "region", "aria-label": "Existing record rows", tabIndex: 0 }} className="relative min-h-0 flex-1">
              <ExistingRecords rows={shownRecords} recordCount={records.length} scoped={scopedRecords} subject={subject?.[0]} targets={targets}
                onUse={onChange ? (field, property, value) => onChange(field, updateProperty(values[field] ?? "", property, value)) : undefined} />
            </ScrollArea>
          </TabsContent>
        </Tabs>
      )}
    </section>
  );
}
