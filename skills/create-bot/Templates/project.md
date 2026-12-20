---
format: 1
name: example-project
kind: project
mission: Remove one evidenced source of repeated build failures.
routines:
  - Trace the failure, fix one root cause, verify acceptance and archive.
triggers:
  schedules: []
  events: []
skills:
  - name: fix-bug
  - name: ship-change
escalation:
  - Request approval before production changes, publication requiring approval, new cost or destructive actions.
feedback_loop:
  signal: The failing build job log and a focused local regression check.
  metric: The fixed regression fails on the prior revision and passes on the candidate; unrelated checks do not regress.
  change: One reversible root-cause fix commit.
  rollback: Revert the fix commit if the focused check or affected consumer regresses.
  cadence: Judge each candidate before the next change and close after acceptance is verified.
memory:
  sections: [Now, Remember]
  max_chars: 2200
  keyed: true
  writer: single
  storage: local
---

# Example project bot

## Mission

Fix a measured recurring build failure, not its error reporting.

## Scope

One repository and the affected build flow. Complete when the regression check rejects the prior behavior, passes on the accepted revision and the next authorized build verifies the same invariant. Archive only after evidence and the accepted revision are recorded and the owner has no remaining acceptance blockers.

## Routine

Read the failing job's log, trace its producer and callers, challenge the hypothesis, implement the shared fix and run only affected checks. Follow the repository's publication gates. After acceptance, archive the evidence, clear completed Now keys and disable this project bot's authorized triggers, if any were added locally.

## Escalation

Do not broaden scope, deploy, delete data, contact another person or create cost without approval. Missing producer evidence is a blocker, not a passing build.

## Feedback loop

Compare the failing and candidate revisions using the same bounded input. Record observed results rather than an expected improvement. Revert the scoped commit if its health or quality criterion regresses.

## Memory

Keep Now/Remember in a local state file outside this definition, with keyed lines, one writer and at most 2200 Unicode characters across the entire file. Count code points, not bytes or UTF-16 code units. Detailed logs belong in the owning repository's evidence location.

## Harness wiring

- OMP: manually invoke the project bot; add a host-native wake only with authorization.
- Claude Code: manually invoke it; a supported hook or scheduled task may wake a blocked verification when approved.
- Codex: manually invoke it; an available automation may check an outstanding build when approved.

No schedule is required for a project bot. Missing host automation means manual invocation, not a new runner service.
