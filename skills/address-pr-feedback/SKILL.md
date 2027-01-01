---
name: address-pr-feedback
description: "Address review feedback on the user's PR through current-head comment inventory, technical fixes, approved product decisions, in-thread replies, re-shepherding and exact-head merge. Use for reviewer feedback on an existing authored PR; not a new feature, initial incident diagnosis or reviewing another author's PR."
license: MIT
compatibility: "Requires Bun and Git for local run state. Review and deployment use repository tools and permissions."
metadata:
  requires-skills: "fix-bug ship-change"
---

# Address PR feedback

Finish the review round without losing a comment, author decision or exact-head gate. Routine technical work and user decisions take different paths.

If local/instructions.md exists beside this file, read it before acting; it holds this installation's private rules.

## Start and resume

1. If a personal runbook adapter is installed (`runbooks-<user>`), load it. Its envelope cannot overrule host/repository requirements. Repositories with non-PR delivery keep their own workflow; do not manufacture PR evidence.
2. From the target worktree run `bun <skill>/Tools/runbook.ts start --title "TITLE"`. Retain its run ID and absolute state path in the authoritative issue or handoff. Explicit invocation is `/address-pr-feedback`, `$address-pr-feedback` or `/skill:address-pr-feedback` according to host; installation alone does not install a trigger.
3. Resume with the full checker prefix and `status --run ID`, then `check --run ID`; inspect original evidence producers, not only stored claims.
4. Finish each stage's procedure, then `advance STAGE --run ID --evidence JSON_OR_KEY=TEXT` and `check --run ID`. Incomplete check exits 1 and lists the next gate. Never skip, re-advance or hand-edit stages. If a later edit invalidates a gate, repeat the procedure and retain fresh evidence in the authoritative review record; start a new run when an immutable stage record must change.
5. If work stops without required proof, record `end --run ID --unverified --reason "Why proof is missing"` instead of inventing evidence. This immutable end shows `ended, not verified`; `check` still fails. Start a new run to resume work. Before removing a worktree, preserve all run records outside its Git admin directory.

Run `--help` for syntax. State is local to the worktree's Git directory under `runbook/<run-id>.json`, not tracked project files. Multiple runs need explicit selection. `--state PATH` replaces Git discovery for isolated exercises. Exclusive adjacent locks and atomic replacement protect writers; inspect abandoned locks before removing them. New state binds its runbook name and cannot be resumed through another runbook's checker.

## Stages

| Stage | Required evidence keys | Procedure |
|---|---|---|
| intake | title | [Intake](Workflows/intake.md) |
| inventoried | head, pr_url, inline_threads, review_bodies, conversation_comments, bot_findings, unanswered_threads, needs_author | [Inventoried](Workflows/inventoried.md) |
| classified | technical, product_scope, disagreement, decisions, open_decisions | [Classified](Workflows/classified.md) |
| fixed | change, prevention | [Fixed](Workflows/fixed.md) |
| replied | replies, decisions | [Replied](Workflows/replied.md) |
| verified | head, commands_results, end_to_end | [Verified](Workflows/verified.md) |
| reviewing | head, review_inventory | [Reviewing](Workflows/reviewing.md) |
| merge-ready | head, ready_to_merge | [Merge Ready](Workflows/merge-ready.md) |
| merged | head, merge_commit, deploy_triggered | [Merged](Workflows/merged.md) |
| deployed | deployment, health, rollback | [Deployed](Workflows/deployed.md) |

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

Read [fix-bug's diagnosis method](../fix-bug/Workflows/diagnose.md) for root corrections without starting another runbook and [ship-change](../ship-change/SKILL.md) for verification, readiness, merge and deployment. This skill owns review inventory, classification and replies; stage files add the runbook's evidence transitions. Repository-owned live procedures and gates remain authoritative.
