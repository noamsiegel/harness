# Take selected Sentry issues to verified fixes

Read [the entry point and safety rules](../SKILL.md) and [Sentry's source workflow](sentry.md) first. This workflow owns selection-to-monitor orchestration, not diagnosis or shipping implementation. Use existing authorized API, CLI, MCP or UI access; no bundled helper is required.

For a direct issue, establish scope and fetch evidence, then enter selection below. For an existing PR or deployed fix, recover its evidence record and enter monitoring. Triage-only stays in [common triage](triage.md) without starting a fix pipeline.

## 1. Discover and select

Use [common triage's scope and selection](triage.md#1-establish-scope-and-access). For a stale-but-active queue, explicitly establish the minimum age, recent activity window and threshold or regression/escalation signal with the request or project policy; do not silently impose one installation's defaults.

Query every production environment in scope, including distinct labels when the project uses them, and deduplicate by Sentry issue ID. Keep pagination, access degradations and unavailable counts visible. For each candidate retain URL/short ID, project/environment, first/last seen, recent production counts with window, affected users when available, lifetime counts, regression/escalation, representative event, top in-app frame and suspected repository/component. Do not substitute lifetime counts for recent activity.

Group likely families only with a documented signature and supporting event evidence; keep every child issue ID/URL, representative event, earliest/latest observations and child counts. Sum events only over disjoint child issue records. Do not sum per-issue users into unique affected people; label any raw user-count sum as non-deduplicated. Split fresh candidates from resumable active tracking tickets/PRs, flag ambiguous grouping and search canonical issue URLs, short IDs and family terms for existing work.

Present numbered evidence cards with raw impact facts and reasons for the recommended order. Follow explicit bounded selection or obtain user selection; never auto-select from a score. Re-fetch selected issue/family evidence and confirm it still qualifies. A selection alone does not authorize tracker, GitHub or Sentry writes; obtain the exact approvals required by [the common approval gate](triage.md#4-recommend-disposition-and-obtain-approval).

## 2. Bind tracking and isolation

Search existing tracking links, issue URLs, IDs and family terms before proposing a tracking ticket. Reuse active work when it covers the selected cause. Create/update only under exact approval. Keep issue identities, environment, timestamps, measured impact, representative evidence, suspected owner/repository, verification criterion and closure policy in the tracking record. Add branch/worktree and draft PR references as they become known, with approved updates.

If repository naming requires a tracking identifier, bind the ticket before deriving the branch. Verify repository, base branch/commit, proposed branch and canonical target path. Use one raw Git worktree per independent selected fix, never the canonical checkout; resume only after proving the existing path, branch and recorded issue agree. Record the base commit, selected family/children, repository, branch and worktree. Do not combine unrelated issues into a stack. Follow the repository's branch/stack tooling inside that worktree, not instead of isolation.

## 3. Hand off the root fix

Give [fix-bug](../../fix-bug/SKILL.md) the selected source evidence, tracking record, assigned worktree, exact authorized scope and production pass criterion. It owns diagnosis, class-wide correction, regression prevention, focused verification and the repository's review/merge gates. Continue its one lifecycle rather than maintaining a second stage record. Do not claim a fix from title-based inference or symptom suppression.

Before requesting the draft PR, retain root-cause evidence, changed revision, measured verification, explicit unverified limits and monitoring plan. The exact proposed PR payload should include representative and child Sentry links, tracking ticket, environment/activity evidence, Root / Fixed / Prevention / Verified, production pass criterion and unresolved-until-monitored policy. Prefer a draft PR. Create/update it only after the user approves the final target and payload unless the host/repository explicitly delegates that action. Read back its URL, draft state and head. PR creation never resolves Sentry.

## 4. Monitor merge, deployment and recurrence

Keep a durable monitor record containing family signature, every child Sentry URL/ID, tracking ticket, PR URL/head, merge SHA/time, deployment release/time, target environments, monitoring window, exact event queries and follow-up owner/trigger. If merge, deploy or the window is pending, use the host's same-session watcher or a durable cross-session reminder as appropriate. A chat promise alone is not a monitor. Keep active worktrees while open PR or monitoring work still needs them; cleanup follows repository policy and explicit resource ownership checks.

Prove merge from the code host and deployment from its actual release/deployment producer. A merge, version label or empty immediate query is insufficient. After the declared window and ingestion delay, query matching production events for every child and search newly created issues with the same family signature. Preserve environment, deployed release, query, window, coverage and counts. Missing retention, incomplete pagination, access errors or an elapsed window without traffic cannot establish absence of the failure.

If matching events recur, keep Sentry open, preserve the new evidence and return it to fix-bug's root/intent/prevention loop. Propose an approved tracking update; do not blindly retry the same patch. If no matching events remain and the production criterion passes, propose exact resolution targets and source-supported state semantics with PR, tracking ticket, release/deploy marker, child IDs, family query, window and measured results. Obtain fresh exact approval through [common disposition](triage.md#4-recommend-disposition-and-obtain-approval), then read back each state. Final PR approval does not approve later Sentry resolution. Inspect tracker integrations for auto-resolve behavior before attaching links; do not let a merge integration silently replace this closure gate.

Return [the report](../SKILL.md#report), observed merge/deploy/monitor state and any remaining durable check with owner and trigger. Never require an arbitrary Sentry comment or link operation without first verifying support in the chosen interface.
