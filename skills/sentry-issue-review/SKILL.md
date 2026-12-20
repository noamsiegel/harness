---
name: sentry-issue-review
description: Sentry issue triage and root-cause workflow. USE WHEN reviewing Sentry issues OR debugging production errors OR triaging unresolved exceptions OR analyzing Sentry URLs OR deciding whether to resolve, ignore, assign, or ticket an issue OR turning Sentry errors into code fixes.
license: MIT
compatibility: Requires authorized Sentry access through its CLI, API, MCP server, or web UI. Repository access is needed for code-level analysis.
---

# sentry-issue-review

Triage Sentry issues. Return root cause, code fix path, verification, and issue-state recommendation. Keep triage read-only until the user approves exact external actions after seeing the findings.

## Load and Route

Read [Policy.md](Policy.md) first, then one workflow:

| Trigger | Workflow |
|---|---|
| Sentry queue, highest-impact unresolved errors, issues assigned to me | [Issue queue](Workflows/issue-queue.md) |
| Direct Sentry issue URL or ID, selected issues, stack trace with Sentry context | [Review selected issues](Workflows/review-selected.md) |
| Resolve, ignore, assign, create a ticket in the team's tracker, or post an update after review | [Post approved updates](Workflows/post-updates.md) |

Policy owns durable rules. Workflows own steps. Use user-supplied project settings; no private configuration directory is required.

## Non-Negotiables

- Fetch Sentry evidence before judging. Issue title alone is not evidence.
- Inspect repo code around stack frames when code is available.
- Prefer real root cause over symptom suppression.
- Distinguish real product bug, data/config problem, deploy regression, noisy instrumentation, and third-party failure.
- Every selected issue gets recommended disposition: fix, create ticket, assign, ignore, resolve, needs more data, or no-op.
- Use Seer only when user explicitly asks or issue evidence is insufficient for root-cause analysis.
- Verify package/API/CVE/deprecation claims with web search.
- No resolve, ignore, assign, comment, or ticket creation until the user approves the exact action through the host's approval prompt or an explicit chat reply.

## Reviewer Families

| Signal | Reviewer |
|---|---|
| Stack trace points at changed business logic, bad state transition, null/undefined path | Root-cause correctness |
| Browser JS, React, route, session replay, frontend network/error boundary | Frontend/runtime |
| SQL, migrations, ETL, persistence, idempotency, inconsistent records | Data correctness |
| Deploy config, env vars, queues, cron, infrastructure boundary | Infra/config |
| Hot path, timeouts, memory, unbounded queries, N+1, retries | Performance/reliability |
| Logging gaps, noisy grouping, bad fingerprinting, missing breadcrumbs/tags | Observability/noise |
| Missing reproduction, tests, fixtures, regression coverage | Reproduction/tests |

## Examples

```text
Review this Sentry issue: <issue URL>
-> Review selected issues -> evidence -> code inspection -> root cause + fix plan + disposition

Find my highest-impact unresolved Sentry errors
-> Issue queue -> select issues -> review each -> grouped report

Create tickets for findings 1 and 3 in the team's tracker
-> Post approved updates -> re-fetch state -> confirm exact plan -> create approved tickets only
```
