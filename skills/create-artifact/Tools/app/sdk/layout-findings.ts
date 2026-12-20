import type { LayoutIssue } from "./layout-measure";
export type LayoutFinding = { id: string; viewport: string; gate: string; label: string; nodeId?: string; tag: string; status: "open" | "queued" | "recurring" | "resolved"; checkedAt: number };
export type LayoutCheck = { viewport: string; checkedAt: number; full: boolean; issues: readonly LayoutIssue[] };
export function updateLayoutFindings(previous: LayoutFinding[], check: LayoutCheck): LayoutFinding[] {
  const present = new Set<string>();
  const result = previous.map(f => ({ ...f }));
  for (const issue of check.issues) {
    const label = issue.element?.label || issue.gate;
    const id = JSON.stringify([check.viewport, issue.gate, issue.element?.id ?? label, issue.element?.tag ?? "body"]);
    present.add(id);
    const old = result.find(f => f.id === id);
    if (old) {
      if (check.checkedAt <= old.checkedAt) continue;
      if (old.status === "resolved" || old.status === "queued") old.status = "recurring";
      old.checkedAt = check.checkedAt;
    } else result.push({ id, viewport: check.viewport, gate: issue.gate, label, nodeId: issue.element?.id, tag: issue.element?.tag ?? "body", status: "open", checkedAt: check.checkedAt });
  }
  for (const finding of result) {
    if (finding.viewport === check.viewport && check.full && check.checkedAt > finding.checkedAt && !present.has(finding.id)) {
      finding.status = "resolved"; finding.checkedAt = check.checkedAt;
    }
  }
  return result;
}
