# Delegation contract

Load the brief template when assigning work. Use the result-review and steering sections when a worker returns or gets stuck.

## Keep the plan

The coordinator owns the user's goal, top-level plan, boundaries, dependencies and final answer. Delegate bounded outcomes, not "plan and run this whole project". A worker may investigate or design one slice and return evidence and tradeoffs; the coordinator decides how it fits the whole.

Keep a short lookup or the next reply's critical step direct when delegation only adds a handoff. Delegate independent work that can proceed while the coordinator handles another part. Keep a tightly coupled investigate-change-test loop with one owner rather than passing every step between workers. Use a deterministic watcher for pure waiting, not an idle worker.

## Scope and ownership

- Give the worker an exact checkout or workspace and target paths. Subagent tools may inherit a different working directory; require paths rooted in the assigned workspace when needed.
- Name non-goals, forbidden paths and actions requiring approval. Delegation grants no new authority to publish, deploy, spend money, alter production or weaken a safety control. Obtain required approval through the host's approval prompt or an explicit chat reply.
- State known facts with their producing source: source location, configuration, contract or measured result. Mark unknowns as questions to investigate, not requirements built on guesses.
- Search for reusable code and procedures before proposing new ones. Send the closest existing pattern and the reason to extend it or choose another approach.
- Give each concurrent writer exclusive files. When two slices need a shared file, give it one integration owner and have other workers return the required patch or contract change to that owner. Do not let both edit it.
- Name the branch or isolated workspace, starting revision and commit policy. Preserve unrelated changes. Never overwrite another worker's work to resolve an overlap.

## Shared contracts for parallel work

Before launching independent slices, record their public names, types or schemas, error semantics, fixtures and integration points. Include the owner of every shared contract and file, plus the order in which dependent work can land.

The coordinator resolves disagreement before consumers implement against incompatible assumptions. If a contract changes, notify affected owners, update their briefs and recheck affected consumers. Run dependent steps in order; label unfinished dependencies instead of treating a stub or fake as integrated behavior.

## Acceptance proves the requested behavior

For each criterion, name the producer or seam being checked, its inputs, the command or observable procedure, and the expected result. "Tests pass" and "it works" are not criteria. A passing existing suite does not prove that the requested case was added.

Use repository commands verified from source or configuration. Run a focused test on the actual changed code and its affected consumers, not a whole slow suite by default. Assign an actor to each check: worker or coordinator. A worker runs only the checks assigned to it. The coordinator can reuse exact-command evidence for unchanged code; rerun for changed behavior, missing evidence or a specific doubt.

Separate these kinds of evidence:

- Behavior: real function or boundary, representative inputs, asserted output or effect. Include the regression and a relevant edge case.
- Feasibility: the actual dependency and the actual actor's access to it.
- Integration: the assembled change and its consumers at the revision being reviewed.

### Probe feasibility before building

List every external dependency and operational step with its actor, including CI jobs and human actions. Run the cheapest authorized read-only probe against the producing system before relying on it: reach the endpoint, read the deployed configuration, inspect ownership rules, check the actor's permissions, or run the relevant local CI command.

A successful HTTP response proves reachability, not write authority. An administrator's credentials do not prove the CI identity has access. Record the target, actor, command or procedure, expected signal, observed signal and status: pass, fail or unverifiable. Redact credentials and sensitive output.

Do not turn a probe into a production write or request wider privileges to make it pass. If a safe probe is unavailable, name the missing evidence and block only the dependent claim or action. Mocked tests prove local behavior, not live reachability, permissions or deployment success. Put the necessary live probes directly in the worker's acceptance criteria, or explicitly assign them to the coordinator.

## Brief template

Fill concrete values before assigning. Omit a section only when it genuinely does not apply; say "none" for non-goals or external dependencies when that is an established fact.

```text
Goal: One observable end-to-end outcome and why it matters.
Workspace: Exact checkout, branch and starting revision.
Owner: Worker identity; coordinator and integration owner.

Targets: Owned paths; read-only reference paths; forbidden paths.
Non-goals: Behavior and adjacent work intentionally excluded.
Evidence: Producing sources already read; known facts; explicit unknowns.
Reuse: Existing function, pattern or command to extend, or search evidence.

Shared contracts: Names, types, errors, consumers and contract owner.
Parallel ownership: One writer per file; dependencies and landing order.

Change steps:
1. Measure any unknown premise or feasibility dependency first.
2. Make the bounded change using the named existing pattern.
3. Update affected consumers and the smallest relevant regression check.

Acceptance, one entry per criterion:
- Actor; producer or seam; input; exact command or observation procedure;
  expected output or effect; failure meaning.
- Each real dependency: target and actor; safe read-only probe;
  expected signal; observed status, or who must obtain missing evidence.

Permissions: Allowed edits, checks and commits; approval-gated actions.
Coordination: Where to report a blocker, overlap or proposed contract change.
Return: Files and revision; decisions; criterion-by-criterion evidence;
        failed or unrun checks; remaining gaps; friction and proposed remedy.
```

## Example brief

This example assumes an invented Bun repository whose package scripts, source and tests have already been read. Its commands and paths are illustrative, not claims about the repository where this skill is installed.

```text
Goal: CSV cells containing commas, quotes or newlines export without corruption.
Workspace: Assigned isolated checkout on branch fix/csv-cell at agreed revision.
Owner: CSV worker. Coordinator owns integration and final verification.
Targets: src/csv.ts and test/csv.test.ts only. Read src/export.ts for the caller.
Non-goals: Delimiter options, new dependencies and export-screen changes.
Evidence: src/csv.ts defines escapeCell(value: string): string; the export
          caller passes each field to it. Existing tests cover plain text only.
Reuse: Extend escapeCell and the existing table-driven test cases.
Shared contract: Keep escapeCell's signature and export name unchanged.
Parallel ownership: CSV worker alone writes the two target files.
                    Coordinator alone owns src/export.ts if integration needs it.
Steps: Correct cell quoting; cover embedded quotes and separators; preserve
       empty and plain cells. Report any required caller change to coordinator.
Acceptance:
- Worker: bun test test/csv.test.ts exits 0. Tests call escapeCell directly:
  empty -> empty, pine -> pine, a,b -> "a,b", a"b -> "a""b", and an embedded
  newline stays inside one quoted cell. The outputs above are literal CSV.
- Coordinator: bun test test/export.test.ts exits 0; the real export caller's
  round-trip test restores the original fields, including an embedded newline.
Feasibility: No external service or deployment step is involved in this local
             pure-function change; source and test scripts establish that scope.
Permissions: Edit assigned files and run the assigned focused test. No commits,
             publication or production actions.
Return: Paths, revision, quoting decision, actual command and observed result;
        note if any acceptance check was not run. Do not claim integration passed
        from the cell-level test alone.
```

## Read and steer results

Read the artifact or diff, not just the summary. Match each criterion to its evidence and the revision that produced it. Check that required cases exist and exercise the named seam. Resolve conflicting results before integrating.

When a result falls short, send the specific finding, observed evidence, expected behavior, owned files and focused check. Keep the top-level plan with the coordinator. After steering, inspect the changed artifact, not merely the worker's active or completed status.

A transport error is not proof a worker stopped. Inspect its status or contact it before assigning a replacement to the same files. Confirm ownership has transferred before another writer starts. For a fresh follow-up, hand off the revision, paths, finding and check; do not make a new worker reconstruct the whole conversation.

If work is repeatedly slow, read the host's timing or tool records when available. Distinguish worker response latency from excess turns, setup failures and slow commands. Improve the brief, tool or environment that caused the repeated cost before assigning the same class of work again. Without measurements, report the cause as unknown instead of repeatedly interrupting or replacing the current worker.

The coordinator integrates the result, checks the assembled user-visible outcome and reports any unverified requirement explicitly. Acceptance evidence is not permission to publish or deploy.
