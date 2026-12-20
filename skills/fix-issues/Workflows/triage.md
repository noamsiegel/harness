# Triage and hand off an issue

Read [the entry point and safety rules](../SKILL.md) and only the applicable source workflow. Queue requests start at step 1. A selected URL/ID establishes scope in step 1, then skips queue selection. Triage-only never authorizes code edits or external writes.

## 1. Establish scope and access

Record source, region/host, organization/account, project/service, environment, time window with timezone and issue identity. Prefer the supplied URL and explicit request over saved defaults; never silently cross accounts or broaden projects.

Read current interface help, schema or official documentation. Prove access with a bounded read of the intended issue or queue. A configured connection is not proof. Ask only for scope that cannot be discovered safely. Use supported operations; API fields, CLI options and MCP arguments are not interchangeable.

## 2. Queue and select

1. List 10-25 unresolved/open/active candidates with source-native filters. Retain query, window, sort and pagination coverage.
2. Rank by affected users/accounts, event rate, failed operations, severity and recency. Group likely shared failures without merging issues or assuming identical messages imply identical causes.
3. Hydrate the highest-risk candidates with environment, release/version and last-occurrence evidence. Mark missing metadata unavailable without hiding a candidate.
4. Present numbered evidence cards: source URL/ID/title, impact and measurement window, environment/release, last seen and recommended order with reasons. Do not hide raw facts behind a combined score.
5. Follow the user's selection or bounded selection rule. Otherwise obtain a selection through the host's selection interface or an explicit reply. Selection is not authority for external mutations.

If nothing matches, report exact scope and coverage. Failed reads are not an empty queue.

## 3. Review selected evidence and route diagnosis

Fetch current state, first/last seen, counts with windows, representative recent occurrences, exception chain/stack, in-app frames, breadcrumbs, relevant request context and tags. Include environment, release/deployed version, service, impact distributions, linked traces/spans/replays/profiles, existing activity/tracking links and deployment evidence when available.

Compare recent and earlier occurrences when context differs. Trace one failing operation through parent/child spans or invocation logs. Do not mix issues without evidence of a shared cause. Map deployed frames to repository revisions, then read the surrounding flow, callers, configuration and tests using language-server references where available. Missing source maps or repository access stay explicit.

Use [fix-bug's evidence and safety policy](../../fix-bug/Policy.md), then its [diagnosis method](../../fix-bug/Workflows/diagnose.md) through root, why-now, blast-radius, escape and intent analysis. For triage-only, stop before code changes and return the proposed correction and next check. For a requested code fix, hand off to [fix-bug](../../fix-bug/SKILL.md) in the authorized worktree and delivery lifecycle; do not start a competing run. Sentry issue-to-PR work uses [its orchestration](sentry-to-fix.md).

Classify real bug, likely bug, noise, stale, duplicate or unknown. State impact, activity and confidence separately. Use only reviewer roles with concrete risks: root correctness, frontend/runtime, data correctness, infrastructure/config, performance/reliability, observability/noise or reproduction/tests. If isolated reviewers are available, give each a minimal redacted packet, relevant code/tests and one question. Acceptance: evidence-backed cause or exact missing data, fix path, verification, disposition and no mutations. Otherwise make separate inline passes and do not call them independent reviews. Consolidate duplicates and verify retained claims against their producers.

## 4. Recommend disposition and obtain approval

| Disposition | Required basis |
|---|---|
| Fix now | Current defect, supported cause, code owner path and regression check. |
| Create tracking ticket | Search existing links first; draft evidence, impact, cause, fix, verification and owner. |
| Assign | Exact owner/team supported by source evidence. |
| Ignore | Acceptable noise with source-supported mode, duration/threshold and reason; never suppress a real defect to clear the queue. |
| Resolve | Fix or other closure reason verified in the affected environment; old last-seen time is insufficient. |
| Needs more data | Exact missing occurrence, attribute, trace, revision, permission or test. |
| No-op | Evidence that no useful or authorized action remains. |

Before an external mutation:

1. Re-fetch issue state, latest occurrence, assignment and version/environment evidence.
2. Show exact targets, before/after state, source semantics, assignee, ignore mode, intermediate transitions, full posted text, destination and tracking-ticket fields as applicable.
3. Obtain approval after showing findings and this exact plan. An initial request such as "analyze and resolve if fixed" does not bypass the gate. A later reply may approve the already displayed plan.
4. Materially changed evidence/state or unsupported operations require a revised plan and fresh approval. Credentials or earlier PR approval do not approve issue closure.

## 5. Apply approved actions and read back

Execute only approved actions through supported source, tracker or code-host operations. Do not invent comments, assignments or ticket features; draft for an approved supported destination instead.

Use structured arguments or safely quoted files. Never interpolate event text or multiline Markdown into shell commands. Do not merge, discard or delete issues, alter grouping, enable telemetry or create automations as a triage side effect.

Read back final state and posted content from their producers; retain resulting URLs/IDs. Separate applied, failed and unattempted actions on partial failure, and do not replay successful writes blindly. Recheck recurrence after the source's ingestion delay. Finish with [the report contract](../SKILL.md#report).
