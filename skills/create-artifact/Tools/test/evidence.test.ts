import { expect, test } from "bun:test";
import type { Item } from "../app/worker/definition";
import { citedRecordAgents, citedDocumentFiles, evidenceFor, initialDocumentIndex } from "../app/src/lib/evidence";
import { measurePdfCanvas } from "../app/scripts/shots";

test("PDF pixel gate rejects blank, transparent and solid canvases against a readable reference", () => {
  const canvas = (pixels: number[]) => ({
    width: 2, height: 2,
    getContext: () => ({ getImageData: () => ({ data: new Uint8ClampedArray(pixels) }) }),
  }) as unknown as HTMLCanvasElement;
  const white = [255, 255, 255, 255], black = [0, 0, 0, 255], transparent = [0, 0, 0, 0];
  expect(measurePdfCanvas(canvas([...white, ...white, ...white, ...white]), 0.2).pass).toBe(false);
  expect(measurePdfCanvas(canvas([...transparent, ...transparent, ...transparent, ...transparent]), 0.2).pass).toBe(false);
  expect(measurePdfCanvas(canvas([...black, ...black, ...black, ...black]), 0.2).pass).toBe(false);
  expect(measurePdfCanvas(canvas([...white, ...black, ...white, ...white]), 0.2).pass).toBe(true);
});

const sha = "a".repeat(64);
const neighborSha = "b".repeat(64);
const option = { id: "vote-1", label: "agent-two", value: { outcome: { amount_cents: 2500 } } };
const evidence = { field: "amount_cents", source: "notice_document", source_ref: sha, page: 3, quote: "Synthetic fee: $25.00", status: "verbatim" };
const source = { status: "available", sha256: sha, notice_id: "synthetic-notice", source_kind: "synthetic", file_path: `sources/${sha}.pdf` };
function fixture(records: unknown[] = [evidence], sources: unknown[] = [source]): Item {
  return {
    key: "synthetic-evidence", options: [option],
    data: {
      votes: [
        { voter: "agent-one", vote: { outcome: { amount_cents: 5000 } }, evidence: [{ ...evidence, source_ref: neighborSha }] },
        { voter: "agent-two", vote: option.value, evidence: records },
      ],
      source_manifest: { sources },
    },
    sources: [{ file: `${neighborSha}.pdf`, label: "Neighbor document", page: 8 }, { file: `${sha}.pdf`, label: "Synthetic document", page: 9 }],
  };
}

const ledgerLineKey = "c".repeat(64);
const neighborLineKey = "d".repeat(64);
const otherAccountLineKey = "e".repeat(64);
function ledgerFixture(sourceRef: unknown = ledgerLineKey, subjectLine: string | null = ledgerLineKey): Item {
  const item = fixture([{ ...evidence, source: "ledger_capture", source_ref: sourceRef }]);
  item.data!.subject = ["account-one", subjectLine, []];
  item.data!.case_context = { accounts: [
    { account_id: "account-two", capture: { lines: [{ line_key: neighborLineKey, description: "Synthetic fee", amount_cents: 2500 }] } },
    { account_id: "account-one", capture: { lines: [
      { line_key: ledgerLineKey, description: "Synthetic fee", amount_cents: 2500 },
      { line_key: otherAccountLineKey, description: "Synthetic reversal target", amount_cents: 2500 },
    ] } },
  ] };
  return item;
}

test("exact voter, field and manifest source supply the citation's own page and quote", () => {
  const item = fixture();
  expect(evidenceFor(item, option, "amount_cents")).toEqual([{
    citation: { file: `${sha}.pdf`, page: 3, quote: evidence.quote },
    quote: evidence.quote, label: "Synthetic document · p. 3",
  }]);
  expect(evidenceFor(item, { ...option, id: "reordered-option" }, "amount_cents")).toEqual(evidenceFor(item, option, "amount_cents"));
  expect(evidenceFor(fixture([{ ...evidence, source_ref: source.notice_id }]), option, "amount_cents")[0]?.citation?.file).toBe(`${sha}.pdf`);
});

test("unresolvable evidence retains its quote and a reason, never a nearby source link", () => {
  const missingManifest = fixture();
  delete missingManifest.data!.source_manifest;
  const missingFile = fixture();
  missingFile.sources = [{ file: `${neighborSha}.pdf` }, { file: `prefix-${sha}.pdf` }];
  const cases: [Item, string][] = [
    [missingManifest, "Source manifest missing"],
    [fixture([{ ...evidence, source_ref: null }]), "Source reference missing"],
    [fixture([{ ...evidence, source_ref: `${sha}-not-exact` }]), "Source not found in manifest"],
    [fixture([evidence], [{ ...source, status: "missing" }]), "Source unavailable"],
    [fixture([{ ...evidence, status: "unavailable" }]), "Source unavailable"],
    [fixture([{ ...evidence, status: "not_applicable" }]), "Source unavailable"],
    [missingFile, "Source file unavailable"],
    [fixture([evidence], [{ ...source, file_path: null }]), "Source file unavailable"],
    [fixture([evidence], [source, { ...source, file_path: `sources/${neighborSha}.pdf` }]), "Source reference is ambiguous"],
  ];
  for (const [item, label] of cases) {
    expect(evidenceFor(item, option, "amount_cents")).toEqual([{ quote: evidence.quote, label }]);
  }
});

test("neighboring voters, fields, option IDs and note text cannot supply evidence", () => {
  const item = fixture([{ ...evidence, field: "outcome.amount_cents" }, { ...evidence, field: "rationale" }]);
  expect(evidenceFor(item, option, "amount_cents")).toEqual([]);
  expect(evidenceFor(item, option, "rationale")[0]?.citation?.page).toBe(3);
  expect(evidenceFor(fixture(), { ...option, label: "vote-1", note: `amount_cents ${sha} page 3: ${evidence.quote}` }, "amount_cents")).toEqual([]);
  expect(evidenceFor(fixture([]), { ...option, note: `amount_cents ${sha} page 3: ${evidence.quote}` }, "amount_cents")).toEqual([]);
  expect(evidenceFor(fixture(), { id: "vote-1" }, "amount_cents")).toEqual([]);
});

test("non-document producer references do not turn into document citations", () => {
  for (const kind of ["ledger_capture", "bundle_contract", "unavailable", "spoofed"]) {
    const result = evidenceFor(fixture([{ ...evidence, source: kind }]), option, "amount_cents");
    expect(result).toHaveLength(1);
    expect(result[0]?.citation).toBeUndefined();
    expect(result[0]?.quote).toBe(evidence.quote);
    expect(result[0]?.label).toBeTruthy();
  }
});

test("missing pages never inherit a source's unrelated default page", () => {
  for (const page of [null, undefined, 0, -1, 1.5, "3"]) {
    expect(evidenceFor(fixture([{ ...evidence, page }]), option, "amount_cents")).toEqual([{
      citation: { file: `${sha}.pdf`, quote: evidence.quote }, quote: evidence.quote, label: "Synthetic document",
    }]);
  }
  expect(evidenceFor(fixture([{ ...evidence, quote: null }]), option, "amount_cents")).toEqual([{
    citation: { file: `${sha}.pdf`, page: 3 }, label: "Synthetic document · p. 3",
  }]);
});

test("absent or ambiguous votes and absent evidence produce no invented evidence", () => {
  expect(evidenceFor({ key: "empty" }, option, "amount_cents")).toEqual([]);
  expect(evidenceFor(fixture([]), option, "amount_cents")).toEqual([]);
  for (const votes of [
    [{ voter: option.label, vote: null, evidence: [evidence] }],
    [{ voter: option.label, vote: option.value, evidence: null }],
    [{ voter: option.label, vote: option.value, evidence: [evidence] }, { voter: option.label, vote: option.value, evidence: [evidence] }],
  ]) {
    expect(evidenceFor({ key: "absent", data: { votes } }, option, "amount_cents")).toEqual([]);
  }
  expect(evidenceFor(fixture([null, {}, "spoofed"]), option, "amount_cents")).toEqual([]);
});

test("ledger source_ref opens the exact account row, with quote only on the evidence record", () => {
  const item = ledgerFixture();
  delete item.data!.source_manifest;
  item.sources = [];
  expect(evidenceFor(item, option, "amount_cents")).toEqual([{
    citation: { lineKey: ledgerLineKey }, quote: evidence.quote, label: `Ledger row ${ledgerLineKey}`,
  }]);
  item.data!.votes = [{ voter: option.label, vote: option.value, evidence: [
    { ...evidence, source: "ledger_capture", source_ref: ledgerLineKey, quote: null },
  ] }];
  expect(evidenceFor(item, option, "amount_cents")).toEqual([{
    citation: { lineKey: ledgerLineKey }, label: `Ledger row ${ledgerLineKey}`,
  }]);
});

test("ledger evidence never borrows an equal-looking row from a neighboring account", () => {
  expect(evidenceFor(ledgerFixture(neighborLineKey), option, "amount_cents")).toEqual([{
    quote: evidence.quote, label: "Ledger row not found in account capture",
  }]);
});

test("unknown ledger references remain unresolved without prefix, path or alias matching", () => {
  for (const sourceRef of ["unknown-line", `${ledgerLineKey}-suffix`, ` ${ledgerLineKey}`, `lines[${ledgerLineKey}]`]) {
    expect(evidenceFor(ledgerFixture(sourceRef), option, "amount_cents")).toEqual([{
      quote: evidence.quote, label: "Ledger row not found in account capture",
    }]);
  }
  for (const sourceRef of [null, "", 3]) {
    expect(evidenceFor(ledgerFixture(sourceRef), option, "amount_cents")).toEqual([{
      quote: evidence.quote, label: "Source reference missing",
    }]);
  }
});

test("null-line subjects can cite an exact row from their own account's full capture", () => {
  const item = ledgerFixture(otherAccountLineKey, null);
  item.data!.ledger_line = null;
  expect(evidenceFor(item, option, "amount_cents")).toEqual([{
    citation: { lineKey: otherAccountLineKey }, quote: evidence.quote, label: `Ledger row ${otherAccountLineKey}`,
  }]);
  expect(evidenceFor(ledgerFixture(neighborLineKey, null), option, "amount_cents")).toEqual([{
    quote: evidence.quote, label: "Ledger row not found in account capture",
  }]);
});

test("missing or ambiguous ledger context never invents a row link", () => {
  const cases: [Record<string, unknown>, string][] = [
    [{ subject: null }, "Ledger account unavailable"],
    [{ subject: ["", ledgerLineKey] }, "Ledger account unavailable"],
    [{ case_context: null }, "Ledger account unavailable"],
    [{ case_context: { accounts: [] } }, "Ledger account not found"],
    [{ case_context: { accounts: [
      { account_id: "account-one", capture: null },
      { account_id: "account-one", capture: { lines: [{ line_key: ledgerLineKey }] } },
    ] } }, "Ledger account is ambiguous"],
    [{ case_context: { accounts: [{ account_id: "account-one", capture: null }] } }, "Ledger capture unavailable"],
    [{ case_context: { accounts: [{ account_id: "account-one", capture: { lines: [
      { line_key: ledgerLineKey }, { line_key: ledgerLineKey },
    ] } }] } }, "Ledger row reference is ambiguous"],
  ];
  for (const [data, label] of cases) {
    const item = ledgerFixture();
    Object.assign(item.data!, data);
    expect(evidenceFor(item, option, "amount_cents")).toEqual([{ quote: evidence.quote, label }]);
  }
});

test("uncited items preselect no document even with available case documents", () => {
  const item = fixture([]);
  item.data!.votes = [{ voter: option.label, vote: option.value, evidence: [] }];
  expect(initialDocumentIndex(item)).toBeNull();
  expect(initialDocumentIndex({ ...item, data: {} })).toBeNull();
  expect(initialDocumentIndex(fixture([{ ...evidence, source: "bundle_contract" }]))).toBeNull();
  expect(initialDocumentIndex(fixture([{ ...evidence, status: "unavailable" }]))).toBeNull();
  expect(initialDocumentIndex(fixture([{ ...evidence, source_ref: "unknown-document" }]))).toBeNull();
});

test("a linked evidence document, not the first available document, supplies the default", () => {
  expect(initialDocumentIndex(fixture())).toBe(1);
  expect(initialDocumentIndex(ledgerFixture())).toBeNull();
  const item = fixture();
  item.data!.votes = [{ voter: "not-an-option", vote: option.value, evidence: [evidence] }];
  expect(initialDocumentIndex(item)).toBeNull();
});

test("document citation state distinguishes other case documents from recorded evidence", () => {
  const item = fixture();
  const cited = citedDocumentFiles(item);
  expect(cited.has(item.sources![0]!.file)).toBe(false);
  expect(cited.has(item.sources![1]!.file)).toBe(true);
  expect(citedDocumentFiles(fixture([])).size).toBe(0);
  expect(citedDocumentFiles(fixture([{ ...evidence, status: "unavailable" }])).size).toBe(0);
  expect(citedDocumentFiles(fixture([{ ...evidence, source_ref: "unknown-document" }])).size).toBe(0);
  const absent = fixture();
  absent.options = [{ ...option, value: null }];
  expect(citedDocumentFiles(absent).size).toBe(0);
});

test("record citations use evidence source/source_ref paths and raw voter rationale, naming every agent once", () => {
  const item: Item = { key: "fake-records", data: { votes: [
    { voter: "claude", vote: { rationale: "Compare this record." }, evidence: [
      { source: "bundle_contract", source_ref: "records[record_id=fake-record-1].amount_cents" },
      { source: "bundle_contract", source_ref: "records[record_id=fake-record-1].notice_date" },
    ] },
    { voter: "codex", vote: { rationale: "Existing (fake-record-1) covers the fee; fake-record-2 is unrelated." }, evidence: [] },
    { voter: "gemini", vote: {}, evidence: [{ source: "records[record_id=fake-record-1]", source_ref: null }] },
    { voter: "absent", vote: null, evidence: [{ source_ref: "records[record_id=fake-record-1]" }] },
    { voter: "neighbor", vote: { rationale: "fake-record-10 is a different record." }, evidence: [
      { source: "bundle_contract", source_ref: "records[record_id=fake-record-10].amount_cents" },
      { source: "notice_document", source_ref: "unrelated", quote: "fake-record-1" },
    ] },
  ] } };
  expect(citedRecordAgents(item, "fake-record-1")).toEqual(["claude", "codex", "gemini"]);
  expect(citedRecordAgents(item, "fake-record-2")).toEqual(["codex"]);
  expect(citedRecordAgents(item, "fake-record")).toEqual([]);
  expect(citedRecordAgents(item, null)).toEqual([]);
  expect(citedRecordAgents(item, "")).toEqual([]);
});

test("simple option rationales are supported without treating an absent vote or a note as a document citation", () => {
  const item: Item = { key: "fake-simple", options: [
    { id: "one", label: "one", value: { rationale: "Review fake-record-1." } },
    { id: "two", label: "two", value: {}, note: "Review fake-record-1." },
    { id: "absent", label: "absent", value: null, note: "fake-record-1" },
  ], sources: [{ file: "fake.pdf" }] };
  expect(citedRecordAgents(item, "fake-record-1")).toEqual(["one", "two"]);
  expect(initialDocumentIndex(item)).toBeNull();
});
