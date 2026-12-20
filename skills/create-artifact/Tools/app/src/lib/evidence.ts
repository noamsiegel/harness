import type { Item } from "../../worker/definition";
import { isObject } from "./values";

export type Citation =
  | { file: string; page?: number; quote?: string; lineKey?: never }
  | { lineKey: string; file?: never; page?: never; quote?: never };

// the input producer preserves voter labels and raw evidence, not option indexes or note text.
export function evidenceFor(
  item: Item,
  option: NonNullable<Item["options"]>[number],
  field: string,
): { citation?: Citation; quote?: string; label: string }[] {
  const votes = item.data?.votes;
  if (!option.label || !Array.isArray(votes)) return [];
  const matching = votes.filter((vote) => isObject(vote) && vote.voter === option.label);
  if (matching.length !== 1) return [];
  const vote = matching[0];
  if (!isObject(vote) || !isObject(vote.vote) || !Array.isArray(vote.evidence)) return [];

  const manifest = item.data?.source_manifest;
  const sources = isObject(manifest) && Array.isArray(manifest.sources) ? manifest.sources : null;
  // The producer's Evidence.known_field admits bare outcome keys, not outcome.<key> aliases.
  return vote.evidence.filter((entry): entry is Record<string, unknown> => isObject(entry) && entry.field === field).map((entry) => {
    const quote = typeof entry.quote === "string" && entry.quote.length ? entry.quote : undefined;
    const unresolved = (label: string) => ({ ...(quote !== undefined ? { quote } : {}), label });
    if (entry.source === "unavailable" || entry.status === "unavailable" || entry.status === "not_applicable") {
      return unresolved("Source unavailable");
    }
    if (entry.source === "ledger_capture") {
      if (typeof entry.source_ref !== "string" || !entry.source_ref) return unresolved("Source reference missing");
      const subject = item.data?.subject;
      const context = item.data?.case_context;
      if (!Array.isArray(subject) || typeof subject[0] !== "string" || !subject[0] ||
        !isObject(context) || !Array.isArray(context.accounts)) return unresolved("Ledger account unavailable");
      const accounts = context.accounts.filter((account) => isObject(account) && account.account_id === subject[0]);
      if (!accounts.length) return unresolved("Ledger account not found");
      if (accounts.length !== 1) return unresolved("Ledger account is ambiguous");
      const account = accounts[0];
      if (!isObject(account) || !isObject(account.capture) || !Array.isArray(account.capture.lines)) {
        return unresolved("Ledger capture unavailable");
      }
      // Producer golden.py resolves ledger_capture source_ref as an exact line_key in this account.
      const lines = account.capture.lines.filter((line) => isObject(line) && line.line_key === entry.source_ref);
      if (!lines.length) return unresolved("Ledger row not found in account capture");
      if (lines.length !== 1) return unresolved("Ledger row reference is ambiguous");
      return { citation: { lineKey: entry.source_ref }, ...(quote !== undefined ? { quote } : {}), label: `Ledger row ${entry.source_ref}` };
    }
    // Bundle scalar paths are not document identities.
    if (entry.source !== "notice_document") {
      return unresolved(entry.source === "bundle_contract" ? "Case data (no linked document)" : "Unsupported evidence source");
    }
    if (typeof entry.source_ref !== "string" || !entry.source_ref) return unresolved("Source reference missing");
    if (!sources) return unresolved("Source manifest missing");
    const matches = sources.filter((source) => isObject(source) &&
      (source.sha256 === entry.source_ref || source.notice_id === entry.source_ref));
    if (!matches.length) return unresolved("Source not found in manifest");
    if (matches.some((source) => !isObject(source) || source.status !== "available")) {
      return unresolved("Source unavailable");
    }
    const files = new Set(matches.map((source) =>
      isObject(source) && typeof source.file_path === "string" ? source.file_path.split("/").pop() : undefined));
    if (files.size !== 1) return unresolved("Source reference is ambiguous");
    const file = files.values().next().value;
    const linked = item.sources?.find((source) => source.file === file);
    if (!file || !linked) return unresolved("Source file unavailable");
    const page = typeof entry.page === "number" && Number.isSafeInteger(entry.page) && entry.page > 0 ? entry.page : undefined;
    const citation: Citation = { file, ...(page !== undefined ? { page } : {}), ...(quote !== undefined ? { quote } : {}) };
    const label = linked.label || file;
    return { citation, ...(quote !== undefined ? { quote } : {}), label: `${label}${page !== undefined ? ` · p. ${page}` : ""}` };
  });
}

// Resolve document membership once for both the initial selection and context labelling.
export function citedDocumentFiles(item: Item): Set<string> {
  const cited = new Set<string>();
  for (const option of item.options ?? []) {
    if (option.value === null || option.value === undefined) continue;
    const votes = Array.isArray(item.data?.votes) ? item.data.votes : [];
    const matching = votes.filter((vote) => isObject(vote) && vote.voter === option.label);
    if (matching.length !== 1 || !isObject(matching[0]) || !Array.isArray(matching[0].evidence)) continue;
    const fields = new Set(matching[0].evidence.filter(isObject).map((entry) => entry.field).filter((field): field is string => typeof field === "string"));
    for (const field of fields) for (const entry of evidenceFor(item, option, field)) {
      if (entry.citation?.file) cited.add(entry.citation.file);
    }
  }
  return cited;
}

// Start with a linked document only when a recorded reviewer actually cites it.
export function initialDocumentIndex(item: Item): number | null {
  const cited = citedDocumentFiles(item);
  const index = item.sources?.findIndex((source) => cited.has(source.file)) ?? -1;
  return index < 0 ? null : index;
}

export function citedRecordAgents(item: Item, recordId: unknown): string[] {
  if (typeof recordId !== "string" || !recordId) return [];
  const agents = new Set<string>();
  const mentions = (text: unknown) => typeof text === "string" &&
    text.split(/[^a-zA-Z0-9_-]+/).includes(recordId);
  const namesRecord = (text: unknown) => typeof text === "string" &&
    (text === recordId || text.includes(`records[record_id=${recordId}]`));
  const votes = Array.isArray(item.data?.votes) ? item.data.votes.filter(isObject) : [];
  for (const vote of votes) {
    if (typeof vote.voter !== "string" || !isObject(vote.vote)) continue;
    const evidence = Array.isArray(vote.evidence) ? vote.evidence : [];
    if (mentions(vote.vote.rationale) || evidence.some((entry) => isObject(entry) &&
      (namesRecord(entry.source) || namesRecord(entry.source_ref)))) agents.add(vote.voter);
  }
  for (const option of item.options ?? []) {
    if (option.value == null || votes.some((vote) => vote.voter === option.label)) continue;
    const rationale = isObject(option.value) && typeof option.value.rationale === "string" ? option.value.rationale : option.note;
    if (mentions(rationale)) agents.add(option.label ?? option.id);
  }
  return [...agents];
}
