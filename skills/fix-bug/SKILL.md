---
name: fix-bug
description: "Fix bugs, incidents, regressions, slowness and data problems with evidence-backed diagnosis, a class-wide root fix, prevention and measured verification. Use when investigating failures, tracing why a check failed, preventing recurring defects, or taking an incident through exact-head review, merge and production verification. Not for a new feature request or review-only task."
license: MIT
compatibility: "Bun and Git are required for runbook run state, not diagnosis-only use. Review and deployment use repository tools and permissions."
metadata:
  requires-skills: "address-pr-feedback ship-change"
---

# Fix a bug

Turn a symptom into a broken invariant, a root fix and a measured result. For production incidents, a local passing test or merged PR is not the finish line; prove the production outcome. Investigation-only and local-only requests use the routes below.

If local/instructions.md exists beside this file, read it before acting; it holds this installation's private rules.

## Route

- Diagnosis or investigation only: read [the evidence and safety policy](Policy.md), then follow [the diagnosis workflow](Workflows/diagnose.md) through the requested evidence boundary. Return findings and the next check; do not edit or start a shipping runbook unless requested.
- Local-only fix: use that workflow through measured verification in the actual target environment, then follow the repository's delivery contract.
- End-to-end incident fix: use the stages below. Their diagnosis steps link to the same method; do not run a second investigation or runbook.
- Embedded review correction: enter the method at the caller's specified step and return its evidence without starting another run.

Build an observable feedback loop before changing behavior. Find the root before fixing it, ship prevention with the correction and preserve unrelated work. [The policy](Policy.md) owns the evidence, clean-room, safety and completion rules. Record [Root / Fixed / Prevention / Verified](Policy.md#record) throughout.

## Start and resume

1. If a personal runbook adapter is installed (`runbooks-<user>`), load it. Its envelope cannot overrule host/repository requirements. Repositories with non-PR delivery keep their own workflow; do not manufacture PR evidence.
2. From the target worktree run `bun <skill>/Tools/runbook.ts start --title "TITLE"`. Retain its run ID and absolute state path in the authoritative issue or handoff. Explicit invocation is `/fix-bug`, `$fix-bug` or `/skill:fix-bug` according to host; installation alone does not install a trigger.
3. Resume with the full checker prefix and `status --run ID`, then `check --run ID`; inspect original evidence producers, not only stored claims.
4. Finish each stage's procedure, then `advance STAGE --run ID --evidence JSON_OR_KEY=TEXT` and `check --run ID`. Incomplete check exits 1 and lists the next gate. Never skip, re-advance or hand-edit stages. If a later edit invalidates a gate, repeat the procedure and retain fresh evidence in the authoritative review record; start a new run when an immutable stage record must change.
5. If work stops without required proof, record `end --run ID --unverified --reason "Why proof is missing"` instead of inventing evidence. This immutable end shows `ended, not verified`; `check` still fails. Start a new run to resume work. Before removing a worktree, preserve all run records outside its Git admin directory.

Run `--help` for syntax. State is local to the worktree's Git directory under `runbook/<run-id>.json`, not tracked project files. Multiple runs need explicit selection. `--state PATH` replaces Git discovery for isolated exercises. Exclusive adjacent locks and atomic replacement protect writers; inspect abandoned locks before removing them. New state binds its runbook name and cannot be resumed through another runbook's checker.

## Stages

| Stage | Required evidence keys | Procedure |
|---|---|---|
| intake | title | [Intake](Workflows/intake.md) |
| reproduced | reproduction, expected, observed, pass_criterion | [Reproduced](Workflows/reproduced.md) |
| rooted | root, why_now, class_blast_radius, prod_count, why_not_caught, deliberate, repo_guidance | [Rooted](Workflows/rooted.md) |
| fixed | change, prevention, failure_signal | [Fixed](Workflows/fixed.md) |
| verified | head, commands_results, end_to_end | [Verified](Workflows/verified.md) |
| reviewing | pr_url | [Reviewing](Workflows/reviewing.md) |
| merge-ready | head, ready_to_merge | [Merge Ready](Workflows/merge-ready.md) |
| merged | head, merge_commit, deploy_triggered | [Merged](Workflows/merged.md) |
| prod-verified | deployment, health, rollback, pass_criterion, measurement, prevention | [Prod Verified](Workflows/prod-verified.md) |

## Evidence and authority

The [definition](runbook.json) owns ordered stages, required keys and value shapes. Values are nonempty text references or observations unless listed below. Use repeated JSON objects or `key=text` arguments; duplicate and unknown keys fail. Store concise producer references and observed results, never secrets, private payloads or inferred approvals.

- `head` and `merge_commit`: full lowercase 40- or 64-character Git object IDs.
- `commands_results`: nonempty array of `{"command":"exact command","result":"observed result"}`.
- `pr_url`: HTTPS URL.
- `ready_to_merge`: `{"head":"same full head as this stage","source":"repo gate command and observed ready_to_merge result"}`.
- `deploy_triggered`: actual JSON boolean, never a default inferred from a merge.
- An `empty-array` key requires `[]` after the underlying decisions are resolved, not the text `"[]"`.

The offline checker validates evidence shape and stage order, not authenticity, current PR status or command success. Read the original producer before recording evidence. The [checker guide](Tools/README.md) explains state and tests. Stage completion is never permission for its side effects.

By default proceed with local investigation, implementation, tests and routine technical review fixes inside scope. Ask through the host approval mechanism or an explicit user reply before opening a PR, merging, deploying, publishing, or posting messages to people. A personal adapter may delegate routine PR opening, exact-head merges, covered merge-triggered deploys and routine technical PR-thread replies. It cannot waive host or repository gates.

Always ask before production data writes/destructive migrations; infrastructure, Terraform, auth or permission changes (including auto-applied roots); other messages to people or sharing/publishing; loosening safety/validation/approval controls; new spending, paid APIs or costly runs. Separate manual deploys need their own approval. Resolve product, scope and disagreement with the user; ask about implementation design only for genuine root alternatives with materially different long-term regret.

Read [the diagnosis method](Workflows/diagnose.md), [address-pr-feedback](../address-pr-feedback/SKILL.md) for review handling, and [ship-change](../ship-change/SKILL.md) for shipping. Stage files point to these owners and add only this runbook's evidence transitions. Repository-owned live procedures and gates remain authoritative.
