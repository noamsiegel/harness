import { expect, test } from "bun:test";
import { createRequire } from "node:module";
import type { Field, Item } from "../app/worker/definition";
import { LedgerContext } from "../app/src/components/ledger-context";
import { recordTargets } from "../app/src/lib/answer-values";
import { SourceViewer } from "../app/src/components/source-viewer";

const appRequire = createRequire(new URL("../app/package.json", import.meta.url));
const { createElement } = appRequire("react");
const { renderToStaticMarkup } = appRequire("react-dom/server");
const line = (line_key: string, posted_on: string, amount_cents = 2500) => ({ line_key, posted_on, description: `Synthetic ${line_key}`, amount_cents, scheduled: false });
const lines = [line("before", "2026-09-30"), line("subject", "2026-10-01"), { ...line("credit", "2026-10-02", -5000), scheduled: true }, line("after", "2026-11-01")];
function fixture(subject: string | null = "subject"): Item {
  return {
    key: "synthetic-ledger", data: {
      subject: ["account-b", subject, []], ledger_line: line("incorrect-fallback", "2026-10-01"),
      case_context: {
        ownership_start: "2026-10-01", ownership_end: "2026-10-31",
        accounts: [
          { account_id: "account-a", capture: { lines: [line("neighbor", "2026-10-01")] } },
          { account_id: "account-b", capture: { covered_from: "2026-09-01", covered_to: "2026-11-30", lines } },
        ],
      },
      votes: [
        { voter: "one", evidence: [{ source: "ledger_capture", source_ref: "credit", account_id: "account-b" }] },
        { voter: "two", evidence: [{ source: "ledger_capture", source_ref: "subject", account_id: "account-b" }] },
      ],
    },
  };
}
const render = (item: Item, citedLineKey?: string | null): string => renderToStaticMarkup(createElement(LedgerContext, { item, citedLineKey }));
const row = (html: string, key: string) => [...html.matchAll(/<tr\b[^>]*>[\s\S]*?<\/tr>/g)].map((match) => match[0]).find((value) => value.includes(`Synthetic ${key}`)) ?? "";

test("exact subject account supplies the complete capture in producer order, not the first account or fallback", () => {
  const html = render(fixture());
  for (const key of ["before", "subject", "credit", "after"]) expect(row(html, key)).not.toBe("");
  expect(html).not.toContain("Synthetic neighbor");
  expect(html).not.toContain("Synthetic incorrect-fallback");
  expect(html.indexOf("Synthetic before")).toBeLessThan(html.indexOf("Synthetic subject"));
  expect(html.indexOf("Synthetic subject")).toBeLessThan(html.indexOf("Synthetic credit"));
  expect(html).toContain("Captured records from Sep 1, 2026 through Nov 30, 2026");
  expect(html).toContain("Owned from Oct 1, 2026; ownership ended Oct 31, 2026");
  expect(row(html, "subject")).toContain('data-subject="true"');
  expect(row(html, "credit")).not.toContain("data-subject");
  expect(html).toContain('scope="col"');
});

test("null-line subjects retain all ledger rows with no subject highlight", () => {
  const html = render(fixture(null));
  expect(row(html, "subject")).not.toBe("");
  expect(row(html, "credit")).not.toBe("");
  expect(html).not.toContain("data-subject");
  expect(html).not.toContain("aria-current");
});

test("selected citation and evidence marks remain separate from the subject", () => {
  const html = render(fixture(), "credit");
  expect(row(html, "subject")).toContain('data-subject="true"');
  expect(row(html, "subject")).toContain('data-evidence="true"');
  expect(row(html, "subject")).not.toContain("data-cited");
  expect(row(html, "credit")).toContain('data-cited="true"');
  expect(row(html, "credit")).toContain('data-evidence="true"');
  expect(row(html, "credit")).not.toContain("data-subject");
  expect(render(fixture(), "neighbor")).not.toContain("data-cited");
});

test("ledger evidence requires an exact current-account line and the ledger producer", () => {
  const item = fixture();
  item.data!.votes = [{ evidence: [
    { source: "notice_document", source_ref: "subject" },
    { source: "ledger_capture", source_ref: "subject-suffix" },
    { source: "ledger_capture", source_ref: "neighbor" },
    { source: "ledger_capture", source_ref: "subject", account_id: "account-a" },
    null,
  ] }];
  expect(render(item)).not.toContain("data-evidence");
});

test("only known posting and ownership dates dim rows, with inclusive boundaries", () => {
  const html = render(fixture());
  expect(row(html, "before")).toContain('data-outside-ownership="true"');
  expect(row(html, "after")).toContain('data-outside-ownership="true"');
  expect(row(html, "subject")).not.toContain("data-outside-ownership");
  const item = fixture();
  item.data!.context = { ownership_start: null, ownership_end: "2026-99-99" };
  expect(render(item)).not.toContain("data-outside-ownership");
  item.data!.context = { ownership_start: "2026-10-02", ownership_end: "2026-10-02" };
  expect(row(render(item), "credit")).not.toContain("data-outside-ownership");
});

test("signed cents display dollars, credits are named, and scheduled state is explicit", () => {
  const html = render(fixture());
  expect(row(html, "subject")).toContain("$25.00");
  expect(row(html, "subject")).toContain(">No<");
  expect(row(html, "credit")).toContain("Credit");
  expect(row(html, "credit")).toContain("-$50.00");
  expect(row(html, "credit")).toContain(">Yes<");
  const item = fixture();
  item.data!.case_context = { accounts: [{ account_id: "account-b", capture: { lines: [{ ...line("unknown", "2026-02-30"), amount_cents: "2500", scheduled: undefined }] } }] };
  const unknown = row(render(item), "unknown");
  expect(unknown).toContain("Unknown");
  expect(unknown).not.toContain("$25.00");
  expect(unknown).not.toContain("2026-02-30");
  expect(unknown).not.toContain("data-outside-ownership");
});

test("missing or ambiguous account capture never borrows neighboring or subject-only data", () => {
  for (const accounts of [
    [{ account_id: "account-a", capture: { lines } }],
    [{ account_id: "account-b", capture: null }],
    [{ account_id: "account-b", capture: { lines } }, { account_id: "account-b", capture: { lines } }],
  ]) {
    const item = fixture();
    item.data!.case_context = { accounts };
    const html = render(item);
    expect(html).toContain("No ledger capture available for this subject account.");
    expect(html).not.toContain("<table");
  }
  const empty = fixture();
  empty.data!.case_context = { accounts: [{ account_id: "account-b", capture: { lines: [] } }] };
  expect(render(empty)).toContain("No ledger rows in this account’s capture.");
  expect(render({ key: "empty" })).toContain("No ledger capture available");
});

test("legacy synthetic subject fallback is honestly labeled and cannot override an explicit subject", () => {
  const item: Item = { key: "synthetic-legacy", data: { ledger_line: { line_key: "legacy", date: "2026-10-01", description: "Synthetic legacy", amount_cents: 2500 } } };
  const html = render(item);
  expect(html).toContain("Only the line under review is available; full ledger unavailable");
  expect(row(html, "legacy")).toContain('data-subject="true"');
  expect(row(html, "legacy")).toContain("Oct 1, 2026");
  expect(html).not.toContain("Captured account ledger");
  expect(render({ ...item, data: { ...item.data, subject: ["account-b", null, []] } })).not.toContain("<table");
  expect(render({ ...item, data: { ...item.data, case_context: null } })).not.toContain("<table");
});

test("running totals sum every captured line in captured order, including credits", () => {
  const html = render(fixture());
  const cells = (key: string) => [...row(html, key).matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/g)].map((match) => match[1].replace(/<[^>]*>/g, ""));
  expect(cells("before")[3]).toBe("$25.00");
  expect(cells("subject")[3]).toBe("$50.00");
  expect(cells("credit")[3]).toBe("$0.00");
  expect(cells("after")[3]).toBe("$25.00");
  expect(html).toContain("Running total of captured lines");
  expect(html).toMatch(/<th\b[^>]*class="[^"]*whitespace-nowrap[^"]*"[^>]*>Running total<\/th>/);
});

test("an unknown or unsafe amount makes the running total unknown from that row on", () => {
  for (const amount_cents of [null, "100", 1.5, Number.MAX_SAFE_INTEGER]) {
    const item = fixture();
    item.data!.case_context = { accounts: [{ account_id: "account-b", capture: { lines: [
      line("first", "2026-10-01"), { ...line("unknown", "2026-10-02"), amount_cents }, line("last", "2026-10-03"),
    ] } }] };
    const html = render(item);
    const total = (key: string) => [...row(html, key).matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/g)][3][1];
    expect(total("first")).toBe("$25.00");
    expect(total("unknown")).toBe("Unknown");
    expect(total("last")).toBe("Unknown");
  }
});

test("existing records show signed dollars, dates, statuses and every citing reviewer", () => {
  const item = fixture();
  const bundle = item.data!.case_context as Record<string, unknown>;
  bundle.records = [
    { record_id: "fake-record", organization_id: "association-not-an-account", amount_cents: -1250, notice_date: "2026-10-01", category: "Fees", subcategory: "Late fee", created_at: "2026-10-02T12:34:56.000000Z", draft: true, customer_visible: true },
    { record_id: "unknown-record", amount_cents: null, notice_date: "2026-02-30", created_at: null },
  ];
  item.data!.votes = [
    { voter: "one", vote: {}, evidence: [{ source: "bundle_contract", source_ref: "records[record_id=fake-record].amount_cents" }] },
    { voter: "two", vote: { rationale: "Already recorded as fake-record." }, evidence: [] },
  ];
  const html = render(item);
  expect(html).toContain("Ledger lines (4)");
  expect(html).toContain("Existing records (2) · 1 cited");
  expect(html).toMatch(/role="tab"[^>]*aria-selected="true"[^>]*>Ledger lines \(4\)/);
  expect(html).toMatch(/data-state="inactive"[^>]*hidden=""[^>]*>[\s\S]*aria-label="Existing records"/);
  expect(html).toContain("All case records; no account key supplied on records");
  const recordRow = [...html.matchAll(/<tr\b[^>]*>[\s\S]*?<\/tr>/g)].find(([text]) => text.includes('title="fake-record"'))![0];
  expect(recordRow).toContain('data-record-cited="true"');
  expect(recordRow).toContain('data-state="selected"');
  for (const value of ["-$12.50", "Oct 1, 2026", "Fees", "Late fee", "Oct 2, 2026", ">Draft<", "Visible to customer", "one, two"]) expect(recordRow).toContain(value);
  expect(recordRow).not.toContain("12:34:56");
  const unknown = [...html.matchAll(/<tr\b[^>]*>[\s\S]*?<\/tr>/g)].find(([text]) => text.includes('title="unknown-record"'))![0];
  expect(unknown).toContain("Draft: Unknown");
  expect(unknown).toContain("Customer visibility: Unknown");
  expect(unknown).not.toContain("2026-02-30");
  expect(unknown).not.toContain("data-record-cited");
});

test("records hide without an array, distinguish empty and filter only an explicit account key", () => {
  const item = fixture();
  expect(render(item)).not.toContain('aria-label="Existing records"');
  expect(render(item)).not.toContain('aria-label="Case context"');
  const bundle = item.data!.case_context as Record<string, unknown>;
  bundle.records = [];
  expect(render(item)).toContain("No existing records on this case");
  expect(render(item)).toContain("Existing records (0) · 0 cited");
  bundle.records = [
    { record_id: "own-record", account_id: "account-b", amount_cents: 100, draft: false, customer_visible: false },
    { record_id: "other-record", account_id: "account-a", amount_cents: 200 },
    { record_id: "cited-other-record", account_id: "account-a", amount_cents: 200 },
    { record_id: "unscoped-record", amount_cents: 300 },
  ];
  item.data!.votes = [{ voter: "one", vote: {}, evidence: [{ source: "bundle_contract", source_ref: "records[record_id=cited-other-record].amount_cents" }] }];
  const html = render(item);
  expect(html).toContain("Records for the subject account");
  expect(html).toContain("Existing records (1) · 0 cited");
  expect(html).toContain('title="own-record"');
  expect(html).not.toContain('title="other-record"');
  expect(html).not.toContain('title="unscoped-record"');
  expect(html).toContain("Not draft");
  expect(html).toContain("Not visible to customer");
});

test("uncited source panels render other case documents without opening any document", () => {
  const html: string = renderToStaticMarkup(createElement(SourceViewer, {
    artifactId: "fake", sources: [{ file: "fake.pdf", label: "Fake notice" }, { file: "case.txt", label: "Complete case evidence bundle (JSON text)" }],
    active: null, citedFiles: new Set<string>(), onActiveChange: () => {}, onCaseData: () => {}, fileUrl: (_id: string, file: string) => `/fake/${file}`, citation: null,
  }));
  expect(html).toContain("No document cited by the AI reviewers for this line");
  expect(html).toContain("Other documents on this case");
  expect(html).toContain("Fake notice");
  expect(html).toContain("Case data");
  expect(html).not.toContain("<iframe");
  expect(html).not.toContain('aria-pressed="true"');
  expect(html).not.toContain("Loading PDF");
});

test("opened context documents stay explicitly uncited and offer a return only when no reviewer cited a document", () => {
  const renderSource = (active: number | null, citedFiles: ReadonlySet<string>) => renderToStaticMarkup(createElement(SourceViewer, {
    artifactId: "fake", sources: [{ file: "fake.html", label: "Fake notice" }],
    active, citedFiles, onActiveChange: () => {}, fileUrl: (_id: string, file: string) => `/fake/${file}`, citation: null,
  }));
  const opened = renderSource(0, new Set());
  expect(opened).toContain("Not cited by the AI reviewers");
  expect(opened).toContain("Back to: no document cited");
  expect(opened).toContain("<iframe");
  const restored = renderSource(null, new Set());
  expect(restored).toContain("No document cited by the AI reviewers for this line");
  expect(restored).not.toContain("<iframe");
  expect(restored).not.toContain("Back to: no document cited");
  const cited = renderSource(0, new Set(["fake.html"]));
  expect(cited).not.toContain("Not cited by the AI reviewers");
  expect(cited).not.toContain("Back to: no document cited");
  const otherDocument = renderSource(0, new Set(["other.html"]));
  expect(otherDocument).toContain("Not cited by the AI reviewers");
  expect(otherDocument).not.toContain("Back to: no document cited");
});

test("a single open source removes duplicate chrome without inventing notice identity", () => {
  const renderSource = (files: string[], active: number | null) => renderToStaticMarkup(createElement(SourceViewer, {
    artifactId: "fake", sources: files.map((file) => ({ file, label: "Pattern details" })),
    data: { source_manifest: { sources: [{ file_path: "pattern.html", source_kind: "document", notice_id: "not-a-notice" }] } },
    active, citedFiles: new Set(["pattern.html"]), onActiveChange() {}, fileUrl: (_id: string, file: string) => `/fake/${file}`,
  }));
  const single = renderSource(["pattern.html"], 0);
  expect(single).toContain("<iframe");
  expect(single).not.toContain('aria-label="Source documents"');
  expect(single).not.toContain("Document");
  expect(single).not.toContain("Notice ");
  const multi = renderSource(["pattern.html", "other.html"], 0);
  expect(multi).toContain('aria-label="Source documents"');
  expect(multi).toContain("HTML 1");
  expect(multi).not.toContain("Notice ");
  expect(renderSource(["pattern.html"], null)).toContain("Other documents on this case");
});

test("row record adoption follows declared source identities and the active kind without field-name special cases", () => {
  const field: Field = { key: "verdict", type: "json", schema: { type: "object", additionalProperties: false,
    properties: { treatment: { type: "string" }, selected: { type: ["string", "null"] } } },
    options_from: { selected: { path: "case_context.records", value: "producer_id", label: [{ path: "producer_id" }] } },
    value_rules: { property: "treatment", cases: { covered: { required: ["selected"] }, other: { required: [] } } },
    active_when: { selected: { property: "treatment", equals: "covered" } },
  };
  const item = fixture();
  item.data!.case_context = { records: [{ producer_id: "  exact-id  ", record_id: "not-the-declared-value" }] };
  expect(recordTargets([field], { verdict: '{"treatment":"other"}' }, item)).toEqual([]);
  expect(recordTargets([field], { verdict: "invalid" }, item)).toEqual([]);
  expect(recordTargets([{ ...field, active_when: undefined }], { verdict: '{"treatment":"other"}' }, item)).toEqual([]);
  expect(recordTargets([field], { verdict: '{"treatment":"covered"}' }, item)).toEqual([
    { field: "verdict", property: "selected", source: field.options_from!.selected },
  ]);
  const html = renderToStaticMarkup(createElement(LedgerContext, { item, fields: [field], values: { verdict: '{"treatment":"covered"}' }, onChange: () => {} }));
  expect(html).toContain("Use this record");
  const inactive = renderToStaticMarkup(createElement(LedgerContext, { item, fields: [field], values: { verdict: '{"treatment":"other"}' }, onChange: () => {} }));
  expect(inactive).not.toContain("Use this record");
});

test("timed review boundaries use their date and producer-declared source meaning, with records on demand", () => {
  const item = fixture();
  Object.assign(item.data!.case_context as object, { decision_boundary: "2026-07-31T19:01:57.645592Z", decision_boundary_source: "synthetic_review", decision_boundary_record: "synthetic-row:42" });
  const html = renderToStaticMarkup(createElement(LedgerContext, { item, display: [{
    path: "case_context.decision_boundary_source", display: "on_demand", label: "Cutoff source", value_labels: { synthetic_review: "Completed review" },
  }] }));
  expect(html).toContain("New lines after Jul 31, 2026 (completed review)");
  expect(html).toContain("Dates and ownership");
  expect(html).toContain('data-case-data="">Source record: synthetic-row:42');
  expect(html).not.toContain("2026-07-31T19:01");
  expect(html).not.toContain("synthetic_review");
  expect(html).toContain(">Scheduled?</th>");
});

test("unknown cutoffs are explicit and an entirely unknown record schedule column is absent", () => {
  const item = fixture();
  const bundle = item.data!.case_context as Record<string, unknown>;
  bundle.records = [{ record_id: "schedule-unknown", coverage_start: null, coverage_end: null, from_payment_schedule: null }];
  const unknown = render(item);
  expect(unknown).toContain("Cut-off date unknown");
  expect(unknown).not.toContain("after unknown");
  expect(unknown).not.toContain("Payment schedule / period");
  expect(unknown).not.toContain("Start unknown to end unknown");
  (bundle.records as Record<string, unknown>[]).push({ record_id: "schedule-known", coverage_start: "2026-10-01", from_payment_schedule: true });
  const mixed = render(item);
  expect(mixed).toContain("Payment schedule / period");
  expect(mixed).toContain("Oct 1, 2026 to end unknown");
  const unknownRow = [...mixed.matchAll(/<tr\b[^>]*>[\s\S]*?<\/tr>/g)].find(([text]) => text.includes('title="schedule-unknown"'))![0];
  expect(unknownRow).toMatch(/<td[^>]*>Unknown<\/td>/);
  expect(mixed).not.toContain("Payment schedule unknown");
});
