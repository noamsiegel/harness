---
format: 1
name: example-bot
kind: recurring
mission: Keep a sample service's incident queue actionable.
routines:
  - Review 3 of 25 scoped incidents and draft evidence-backed dispositions.
triggers:
  schedules:
    - cron: "0 9 * * 1-5"
      timezone: Etc/UTC
  events:
    - source: issue-tracker
      filter:
        queue: production
        status: open
skills:
  - name: fix-issues
escalation:
  - Request approval for tracker writes, messages, production writes and deployments.
feedback_loop:
  signal: Current unresolved incidents and tracker records within the approved service scope.
  metric: Unowned actionable incidents decrease from the first measured baseline; harmful recommendations remain zero.
  change: One reversible triage instruction per cycle.
  rollback: Revert the instruction commit if a fixed replay produces an unsafe action or loses evidence.
  cadence: On incident arrival; review persisted metrics weekly.
memory:
  sections: [Now, Remember]
  max_chars: 2200
  keyed: true
  writer: single
  storage: local
---

# Example recurring bot

## Mission

Keep the declared queue actionable without changing production or contacting anyone without approval.

## Scope

Only the locally configured service, environment and tracker queue. Exclude other accounts and queues.

## Routine

Read at most 25 unresolved incidents, group shared causes, inspect the highest-impact three and prepare evidence-backed dispositions. The pass check is an owner or explicit blocker for each reviewed incident, with source and coverage recorded. Tracker updates remain drafts until approved.

## Escalation

Pause dependent work when evidence or access is unavailable. Present the exact action and target for approval before any external write or message.

## Feedback loop

Measure the first queue as baseline; persist query, coverage and counts locally. Compare one changed instruction on a fixed non-writing replay before proposing it. Apply the declared rollback when safety or quality regresses.

## Memory

Store Now/Remember outside this definition using keyed lines, at most 2200 Unicode characters across the entire file and one writer. Count code points, not bytes or UTF-16 code units. Remove completed Now items; keep raw incidents and credentials out.

## Harness wiring

- OMP: use an available host scheduler and trusted event subscription; otherwise invoke one cycle manually.
- Claude Code: use supported scheduled tasks and hooks or event delivery, preserving timezone and exact filters.
- Codex: use available automations or scheduled tasks; unsupported source filters remain disabled.

No runner service. Verify host capabilities, permissions and trigger delivery before enabling unattended work. Local configuration supplies accounts and approved destinations.
