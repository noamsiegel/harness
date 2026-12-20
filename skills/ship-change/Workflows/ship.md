# Ship a scoped change

Apply [the shipping policy](../Policy.md). Stop only the operation whose evidence or authorization is missing; continue unrelated authorized work.

## 1. Identify the repository contract

Read repository instructions, CI configuration, review triggers, and hook setup. Identify the actual remote default branch and push destination rather than assuming `main` or a tracking branch exists. Inspect branch state and existing changes without modifying them.

Define the requested behavior and acceptance checks. Locate an existing implementation, harness, and setup path before adding anything new. Record external dependencies and safely probe the real required interfaces before relying on them; mocked checks do not prove reachability or authority.

## 2. Enter an owned worktree

Reuse the existing worktree if it already owns this change. Otherwise create a fresh branch and worktree from the intended, fetched base revision before writing. Record that revision and follow repository setup instructions.

Keep independent changes in independent worktrees. For one integrated change, assign disjoint files to any available isolated subagents and reserve shared files for the integrator. When subagents are unavailable, perform the slices sequentially with the same acceptance checks.

## 3. Complete the behavior and contract

Implement the full requested flow, including directly affected callers and existing assertions. Preserve validation, security controls, accessibility, and error handling that prevents data loss.

Update user-facing help and documentation when their promised behavior changes. Do not hand-edit generated files; run their documented generator. Remove obsolete code rather than adding compatibility scaffolding with no reader.

## 4. Prove the checks work

Run the repository's required local CI guards, affected tests, and lint, plus relevant type or build checks. Use the existing affected-test selector or narrowest correct test scope; do not repeatedly run an unrelated full suite. Confirm the expected tests were collected.

For every new assertion, [mutation-check its intended defect](../Policy.md#assertions-must-detect-defects). Record the specific failing assertion, restore the exact mutation, and obtain a passing focused run. Never restore a mutation with a destructive reset of the worktree.

Investigate failures. If a failure may predate this change, reproduce only the failing case on the fetched base in a separate clean worktree before calling it unrelated. Keep a necessary base fix separate.

## 5. Spend the review round locally

Inspect the intended diff for race conditions, lost updates, documented boundary promises, and rollback safety. Use an optional local reviewer if the repository permits it. Read findings, fix the root causes, and recheck affected behavior.

For review feedback on an existing pull request, inventory all current-head findings before editing. Resolve every applicable known finding, run the targeted checks, and batch the fixes into one push for this round. Do not push one fix at a time while other known findings remain.

## 6. Make the scoped commit

Review contributions and attribute each intended hunk. Use the host's scoped commit facility when available; otherwise follow [the owned-index procedure](../Policy.md#commit-and-push-safety). Inspect the complete staged change, including pre-existing staged entries. Stop if any line's ownership is uncertain.

Commit only this change and explicitly delegated contributions. Record the authored commit. Allow hooks to run; if they alter files, include only intended resulting changes and rerun affected checks as needed. Do not add agent co-authorship unless requested.

## 7. Reconcile and push

Fetch the destination before pushing. Inspect every outgoing commit and any merge you did not author. For an existing tracking branch, `git log --oneline @{u}..HEAD` is useful only after confirming that upstream is the intended push destination. For a first push, compare the branch with its recorded base and choose the destination explicitly.

Confirm the expected local tip is the commit you intend to publish. If another writer advanced it, inspect and reconcile the additions before proceeding. State the checks, collected counts, and mutation results for the exact code being pushed.

Push without bypassing hooks. Reconcile the reported remote old and new revisions with the expected tip. If output is ambiguous or the connection fails, query the remote reference before retrying; do not assume the update failed. If the remote tip differs from your expected commit, investigate before describing what was published.

## 8. Follow repository review and deployment gates

Obtain approval before opening a pull request where required; if permission is unspecified, ask. Follow the repository's review workflow and observe checks for the actual pushed head. A push alone does not prove review ran. Read terminal CI results and handle failures without weakening checks.

After a rebase or permitted lease-protected feature-branch rewrite, refresh head-specific reviews and check results. Never rewrite the default or protected branch. For new findings, repeat the focused fix, verification, scoped commit, and batched-push loop.

Before deployment, apply its separate approval policy and identify the target and exact revision. Do not treat merge approval or a successful push as deployment authorization.

## 9. Read what actually landed

After push, fetch the authoritative default branch. Until the contribution is integrated, report only that the branch was pushed; trunk verification remains pending. Once merged, fetch again and inspect the relevant paths and behavior from that trunk revision, for example with `git show <remote>/<default-branch>:<path>`, not from the edited checkout.

Check both the intended behavior and adjacent safety guarantees. Handle squash and rebase merges by inspecting the resulting content, not by requiring the original commit hash. If a path or behavior is absent, investigate the integration instead of repeating the branch's claims.

If deployment was authorized and performed, read the target's deployed revision and run the planned bounded check there. Finish the [delivery record](../Policy.md#delivery-record), distinguishing local, pushed, reviewed, merged, and deployed evidence. Mark any unavailable result UNVERIFIED.

## Exact-head readiness

Use the repository's live review gate, not a parallel detector. Re-enumerate inline threads, review bodies, conversation comments, bot findings, unanswered threads, required CI and reviewers on the current full head. Follow the repository's recovery and re-review procedure after every head change; never clear another reviewer's verdict. Product, scope and disagreement need the user's decision, and human-addressed replies need their applicable approval or explicit delegation.

Obtain a fresh observed `ready_to_merge` result bound to that head. If no readiness tool exists, retain one explicit head-bound record of every required check, review and resolved thread, with commands and results. Missing or unknown requirements block readiness; a green subset is not readiness.

## Guarded merge

Immediately before merging, reread the authoritative PR head and run the repository readiness gate again. If the head changed, repeat affected verification and review; never reuse or hand-edit a stale readiness record.

Read merge-triggered workflows and deployment runbooks first. Name environments, exact changes, checks, rollback and the actor for every step. Obtain merge and deployment approval unless existing policy explicitly delegates those routine actions. Always-ask effects, including production writes, infrastructure/auth changes, spending and external contact, remain separately gated even behind a merge.

Use `gh pr merge <PR> --squash --match-head-commit <head>` without admin bypass. A refused merge or unavailable squash policy blocks this procedure; do not silently substitute another method. Read the PR's actual merge record and fresh target-branch source to prove the change landed. Record the ready head, actual merge commit and observed boolean `deploy_triggered`; never infer deployment from merging.

## Deployment verification

For a merge-triggered deployment, follow the repository's coordination runbook and watch every required run and promotion belonging to the actual merge commit and intended environment. A separate manual deploy keeps its own approval and runbook; do not start one merely to complete a lifecycle.

Read actual health results, verify delivered behavior in the intended environment and confirm a usable rollback path. A successful build or staging-only run does not prove production promotion. On failure, retain the failed producer and follow recovery policy with approval for rollback or other gated writes. Unknown or failing health cannot pass.

Show source-linked merge, deployment and health records with before -> after outcomes. Keep local, merged and deployed claims separate, naming blocked or unverified environments.

