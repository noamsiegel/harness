export type DecisionRecord = { status: "Decided" | "Deferred"; option: string; comment: string; reason: string };
export const decisionKey = (key: string) => `decision:${key}`;
export const voteKey = (key: string) => `vote:${key}`;
export const emptyDecision: DecisionRecord = { status: "Decided", option: "", comment: "", reason: "" };
export function recordedLabel(record?: DecisionRecord) {
  return !record ? "Not recorded" : record.status === "Deferred" ? "Deferred" : `Decided: ${record.option}${record.reason ? ` (${record.reason})` : ""}`;
}
export function decisionDirty(draft?: DecisionRecord, saved?: DecisionRecord) {
  return !!draft && (draft.status !== (saved?.status ?? "Decided") || draft.option !== (saved?.option ?? "") || draft.comment !== (saved?.comment ?? "") || draft.reason !== (saved?.reason ?? ""));
}
export function decisionLabel(draft?: DecisionRecord, saved?: DecisionRecord) {
  return decisionDirty(draft, saved) ? `Unsaved change: ${draft?.option || draft?.status || "No option"}${draft?.reason ? ` (${draft.reason})` : ""}. Recorded: ${recordedLabel(saved)}` : recordedLabel(saved);
}
export function decisionShortcut(event: Pick<KeyboardEvent, "key" | "defaultPrevented" | "repeat" | "isComposing" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">, blocked: boolean): "yes" | "no" | "skip" | "undo" | null {
  if (blocked || event.defaultPrevented || event.repeat || event.isComposing || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return null;
  switch (event.key.toLowerCase()) {
    case "arrowright": return "yes";
    case "arrowleft": return "no";
    case "s": return "skip";
    case "z": return "undo";
    default: return null;
  }
}
