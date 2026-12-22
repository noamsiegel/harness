import { readFileSync } from "node:fs";

type Row = { session: string; agent: string; scope: string; action: string; attempt: string; allowed: boolean; gates: string[]; requirements: string[]; missing: string[]; carried?: Record<string, string> };
/** Counts decisions, not executions. Session-scoped Codex evidence stays separate. */
export function summarize(rows: Row[]) {
  const coverage: Record<string, { decisions: number; allowed: number; receiptCompliant: number; firstAttempts: number; firstReady: number; blocks: Record<string, number> }> = {};
  const seen = new Set<string>();
  for (const row of rows) {
    const group = coverage[row.scope] ??= { decisions: 0, allowed: 0, receiptCompliant: 0, firstAttempts: 0, firstReady: 0, blocks: {} };
    group.decisions++;
    if (row.allowed) { group.allowed++; if (!row.missing.length && !row.carried) group.receiptCompliant++; }
    for (const gate of row.gates) {
      const attempt = JSON.stringify([row.session, row.agent, gate, row.attempt]);
      if (!seen.has(attempt)) { group.firstAttempts++; if (row.allowed) group.firstReady++; seen.add(attempt); }
      if (!row.allowed) group.blocks[gate] = (group.blocks[gate] ?? 0) + 1;
    }
  }
  return Object.fromEntries(Object.entries(coverage).map(([scope, g]) => [scope, { ...g, receiptCompliance: g.allowed ? g.receiptCompliant / g.allowed : null, firstAttemptReadiness: g.firstAttempts ? g.firstReady / g.firstAttempts : null }]));
}
if (import.meta.main) {
  const path = process.argv[2];
  if (!path || process.argv.includes("--help")) { console.log("Usage: bun hooks/read-gate/metrics.ts <decisions.jsonl>\nReports decision-level compliance, first-attempt readiness and gate block counts, separated by agent/session coverage."); process.exit(path ? 0 : 2); }
  console.log(JSON.stringify(summarize(readFileSync(path, "utf8").split("\n").filter(Boolean).map(line => JSON.parse(line))), null, 2));
}
