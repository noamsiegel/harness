---
name: build-feature
description: "Build a feature from idea through questions, one approved aligned spec, design, implementation, verification and a shepherded merged PR, with gated local run state. Use when the user describes something new to build, requests a new feature, or explicitly invokes build-feature. Not a replacement for a repository's review or deployment gate."
license: MIT
compatibility: "Requires Bun and Git for the checker. PR and deployment operations use the repository's own tools and permissions."
metadata:
  requires-skills: "address-pr-feedback ship-change"
---

# Build a feature

Finish one approved idea without losing its gates between sessions. Use the user's build request as intake; existing incident, review-only and deployment-only tasks keep their own workflows.

If local/instructions.md exists beside this file, read it before acting; it holds this installation's private rules.

Phase 1 delegates to the separately installed upstream `grilling` skill and uses `domain-modeling` for authorized glossary or ADR updates. These optional external skills are not bundled; [Grill](Workflows/grill.md) supplies the fallback and this workflow's approval gates.

## Start and resume

1. If a personal runbook adapter is installed (`runbooks-<user>`), load it. Apply its envelope; otherwise use the default below. Host and repository safety requirements still apply. A repository that mandates a non-PR delivery workflow keeps that workflow; do not fabricate PR evidence.
2. Invoke explicitly with Claude `/build-feature`, Codex `$build-feature` or OMP `/skill:build-feature`. A host's build-request trigger may load this skill automatically; installation alone does not install that trigger.
3. From the target worktree, run `bun <skill>/Tools/runbook.ts start --title "Build request"`. Keep its run ID and absolute state path in the session handoff. Intake is recorded by start.
4. On resume, run `status --run ID` and `check --run ID`. Inspect the state file's evidence and its original sources. Never infer approvals from a summary or state claim.
5. Before each transition, finish its procedure and obtain its evidence. Run `advance STAGE --run ID --evidence JSON_OR_KEY=TEXT`, then `check --run ID`. A nonzero check lists the next unfinished gate; it is expected until the run is complete. Do not skip, re-advance or hand-edit stages to manufacture completion.
6. If work stops without required proof, record `end --run ID --unverified --reason "Why proof is missing"` instead of inventing evidence. This immutable end shows `ended, not verified`; `check` still fails. Start a new run to resume work. Before removing a worktree, preserve all run records outside its Git admin directory.

Use the full `bun <skill>/Tools/runbook.ts` prefix for every command above. Run `--help` for options. The checker is offline: it validates evidence shape and order, not approval authenticity, successful commands or live PR/deploy status. Read those producers before recording their evidence. If later changes invalidate a completed gate, rerun its procedure and retain fresh results in the authoritative review record; do not reuse stale evidence. A materially changed aligned spec needs a new run and approval.

## Stages

A stage records completed work, not permission to perform its side effects.

| Stage | Ends when | Required evidence keys | Procedure |
|---|---|---|---|
| intake | A build request has a titled run | title (from start) | Start above |
| grill | No open questions remain | open_questions | [Grill](Workflows/grill.md) |
| aligned | The user approves one short aligned spec | spec, approval | [Align](Workflows/align.md) |
| designed | The simplest sound long-term design is chosen, and automated decisions have an answer key | design, repo_guidance, answer_key | [Design](Workflows/design.md) |
| implementing | The scoped change is built | change | [Implement](Workflows/implement.md) |
| verified | Repo checks and an end-to-end proof pass on the recorded head | head, commands_results, end_to_end | [Verify](Workflows/verify.md) |
| reviewing | The PR is open and being shepherded | pr_url | [Review](Workflows/review.md) |
| merge-ready | The repo's gate reports ready_to_merge for the exact current head | head, ready_to_merge | [Review](Workflows/review.md) |
| merged | A guarded squash merge succeeds without bypass | head, merge_commit, deploy_triggered | [Merge](Workflows/merge.md) |
| deployed | Only if merge triggers deployment: that deployment and health checks pass | deployment, health, rollback | [Deploy](Workflows/deploy.md) |

All evidence values are nonempty text references or observations except:
- `open_questions` is the empty JSON array `[]`. Resolve the actual questions first.
- `answer_key` is `{"applies":true,"exists":"…","rules":"…","facts":"…","cases":"…","held_out":"…","checker":"…","baseline":"…","approval":"…"}` for software that makes, drafts or classifies something a person decides today, else `{"applies":false,"reason":"…"}`. [Design](Workflows/design.md) defines each part. A run recorded before this gate adds it once with `advance designed`.
- `head` and `merge_commit` are full lowercase Git object IDs (40 or 64 hex characters).
- `commands_results` is a nonempty array of `{"command":"exact command","result":"observed result"}`.
- `ready_to_merge` is `{"head":"same full head as this stage","source":"repo gate command and observed ready_to_merge result"}`.
- `deploy_triggered` is a JSON boolean from the repository's actual merge effects, never a default. False ends the run at merged; true requires deployed.

Use repeated `--evidence` JSON objects or `key=text` arguments. Unknown or duplicate keys fail. Store concise producer references and results, not secrets, private payloads or fabricated approvals. The [runbook definition](runbook.json) owns stages and value shapes. New state binds the runbook name; legacy build state without a runbook name remains readable. State lives at `$(git rev-parse --git-dir)/runbook/<run-id>.json`, never in tracked project files. Multiple runs require explicit `--run ID` selection; `--state PATH` overrides Git discovery for isolated checks. Locks reject concurrent writers; inspect an abandoned lock before removing it.

## Default authority envelope

Proceed with local investigation, design, implementation, checks and routine technical review fixes inside the aligned scope. Obtain explicit approval through the host's approval mechanism or an explicit user reply before opening a PR, merging, or any deployment. An installed personal adapter may widen those routine permissions, including merge-triggered deployment, but cannot overrule host/repository restrictions or the always-ask classes below. Account for automatic merge effects before requesting merge approval.

Always ask before:
- Production data writes or destructive migrations.
- Infrastructure, Terraform, authentication or permission changes, including auto-applied roots.
- Messages to people, including human-addressed review comments, and publishing or sharing. A personal adapter may explicitly delegate routine technical PR-thread replies, but no other messages.
- Loosening safety rules, validation controls or approval gates.
- New spending, paid services/APIs or costly runs.

Resolve product, scope or review disagreement with the user rather than silently choosing. Grilling ends only when no open questions remain; then obtain one aligned-spec approval, not routine approvals for every design step. Ask about design only when two root designs have materially different long-term regret. Safety approvals remain separate.

**Merged never implies deployed.** Report the last proven stage, its producer evidence and any blocked gate. Never replace a repository's merge detector or infer deployment health from a merge.

Read [address-pr-feedback](../address-pr-feedback/SKILL.md) for review handling and [ship-change](../ship-change/SKILL.md) for verification, readiness, merge and deployment. Stage files point to these owners and add only this runbook's evidence transitions.
