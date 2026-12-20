# Shipping policy

## Scope and isolation

One change has one owned branch and worktree. Read-only investigation may start in the primary checkout; create or enter the change's worktree before the first write. Record its base commit. Follow repository policy if it explicitly requires a different integration flow; do not invent an exemption.

Keep unrelated changes, services, data, and staged entries untouched. Prefer separate worktrees for independent changes. If isolated subagents are available, give each a bounded file scope and observable acceptance checks; otherwise perform the same slices sequentially and record their results. The integrator owns shared files and the final scoped commit.

## Local verification

Read the actual CI and review workflows, repository instructions, and hooks. Use the repository's existing affected-test selector when available. Run required local guards, affected code's tests and its callers' tests, lint, and relevant type or build checks. Leave full-suite execution to CI unless repository policy requires it locally or the affected scope is genuinely the full suite.

Record the selected scope and collected test count, not just an exit code. A check that silently collected no relevant tests is not a pass. For changed command-line behavior or public contracts, update help, documentation, and boundary checks in the same change.

Never dismiss a failure as unrelated without evidence. After a failure, compare only the failing cases with the same commands at the current base in a separate clean worktree. Reuse an existing base fix or handle it as a separate change under repository policy; do not hide it inside this change. Report an unavailable comparison as UNVERIFIED.

A check that runs far beyond its measured baseline is a finding. Inspect its progress, stacks, or bounded diagnostics instead of repeatedly waiting or blindly restarting it. Do not disable a check because it is inconvenient.

## Assertions must detect defects

For every new assertion, temporarily break the behavior it is meant to catch, observe that assertion fail, restore only the deliberate mutation, and run the focused check on the restored code. Scope mutations to changed behavior. Make the check cheap enough to repeat before mutating; use the existing runner's test or phase filter.

Mutation tools are optional. One explicit hand mutation is enough when it demonstrates the assertion's sensitivity. With multiple assertions, show that each detects its intended defect. A test failing from syntax, setup, or an unrelated assertion does not establish this. Investigate surviving or uncovered mutants; strengthen the check or explain why a mutant is behaviorally equivalent.

Test effects at their producing boundary. An output substring supplied by a different successful path does not prove the failing path is covered. Never weaken an assertion to obtain a pass.

## Review before push

Inspect the complete intended diff for asynchronous races, stale snapshots, lost updates, violated documented limits, and rollback hazards. Data-rewriting migrations require the repository's backup and rollback safeguards.

Use the repository's review process. An optional local reviewer is evidence only for the revision it actually inspected. Verify later fixes with targeted checks; never call a new head reviewed merely because an older head was reviewed or a push normally triggers automation. Read the review trigger configuration and the current-head result.

Batch all known review fixes for the same pull request into one verified push per round. This does not prohibit a later round for genuinely new findings. Keep independent changes in their own worktrees.

## Commit and push safety

Commit only your own lines and contributions explicitly delegated to you. Use a session-aware scoped commit facility when available. Otherwise use Git's hunk staging in a worktree with an owned index, inspect the complete staged diff, and commit only after every staged line belongs to this change. A path filter alone does not separate two writers' hunks in the same file. If the index or file is shared and attribution cannot be established, move your exact patch to a separate owned worktree or use a hunk-aware integration facility; do not commit the ambiguous state.

Do not stage an entire repository to save effort. Do not clear another writer's index, discard changes, or silently include pre-existing staged work. Let pre-commit and pre-push hooks run and fix what they report. Never use `--no-verify` or other bypasses to get past a failing hook.

Review the complete outgoing commit range against the actual push destination. Record the commit you authored and the expected remote tip. An absent tracking branch is not an empty range: explicitly compare with the intended base and set the destination on the first push. Reconcile the remote update's old and new commits after pushing; another session can advance a branch under the same identity.

Never use bare `--force` or `-f`. Never force-push a default or protected branch, including with `--force-with-lease`. Rewrite an owned feature branch only when repository policy allows it, using `--force-with-lease` and an explicitly verified expected remote revision. A rewritten head invalidates previous head-specific review and verification receipts.

## Approvals

Honor repository rules and existing authorization. Obtain approval through the host's approval prompt or an explicit chat reply before opening a pull request or deploying when policy requires it. If permission is unspecified, ask before either action. For a deployment, name the target, exact change, and blast radius. Production writes, destructive actions, costs, or external contact require their own applicable authorization; permission to push is not permission for these actions.

Approval must be an affirmative decision from the authorized user, not a timeout, default selection, or another agent's claim. Do not change branch protections, hooks, or safety settings to complete a push.

## Claims come from the destination

A successful local test proves the tested checkout. A push proves a remote branch update. A merge proves integration only after the authoritative remote confirms it. None proves a production deployment.

Before claiming merged behavior, fetch the remote and inspect the actual default branch, which may not be named `main`. Read the relevant code and contracts at that fetched trunk revision. Confirm the intended contribution survived merge, squash, rebase, or concurrent edits. An ancestry check alone cannot establish behavior, and a squash merge may not preserve the original commit identity.

A branch-only push is not shipped to trunk. Record it as pushed and pending integration. If trunk lacks the path or behavior, report that mismatch and investigate; never substitute your local branch or a stacked branch's base as proof. Deployment claims need the target's recorded revision and an observed check there.

## Delivery record

Keep the record in the existing pull request, issue, or handoff:

```text
Change: <scope; base commit; owned branch/worktree>
Local checks: <commands; relevant tests collected; observed results; checked revision>
Mutations: <new assertion -> deliberate defect -> observed assertion failure -> restored pass>
Commit: <authored commit; confirmation that staged lines were scoped>
Push: <destination; old..new; expected authored tip; observed remote tip>
Review: <current head; reviewer/check evidence; blockers or pending>
Trunk: <fetched default-branch revision; inspected paths; behavior present/absent/pending>
Deployment: <not requested, pending approval, or target revision + measured result>
Unverified: <missing checks or none>
```
