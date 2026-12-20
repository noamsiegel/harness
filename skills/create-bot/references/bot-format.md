# BOT.md format, version 1

A definition lives at `bots/<name>/BOT.md`. Recurring and project bots share this schema; `kind` controls recurring versus finite lifecycle. Frontmatter declares intent, not executable hooks. Reject unknown keys at every mapping level.

Require `format: 1`; reject missing, noninteger and unknown versions without loading the definition. Keep frontmatter compact, aiming under about 400 tokens. Loaders may inject only frontmatter and fetch the body on demand; fetch it before executing a routine or taking action.

## Frontmatter schema

All fields are required unless marked optional.

| Field | Type and constraint |
| --- | --- |
| `format` | Integer exactly `1`; unknown versions fail closed. |
| `name` | String matching the folder; 1-64 lowercase letters, digits, single internal hyphens. |
| `kind` | `recurring` or `project`. |
| `mission` | Nonempty string. |
| `routines` | Optional array of nonempty one-line strings; an empty array is allowed. Concise orientation only; detailed steps and acceptance remain in the body. |
| `triggers` | Object containing `schedules` and `events`, both arrays. A recurring bot needs at least one trigger. A project bot may use empty arrays for manual invocation. |
| `triggers.schedules[]` | Object with `cron`: five-field numeric cron string; `timezone`: IANA timezone string. Support wildcards, lists, ascending ranges and positive steps. Field bounds: minute 0-59, hour 0-23, day 1-31, month 1-12, weekday 0-6 with Sunday 0. |
| `triggers.events[]` | Object with `source`: nonempty adapter-neutral source name; `filter`: nonempty map of nonempty string keys to nonempty string values. Selectors are exact-match; unsupported selectors fail closed in the adapter. |
| `skills` | Nonempty array of objects. Each has a skill slug `name`. Local entries contain only `name` and must exist under `skills/`. Third-party entries add `external: true` and `source`: HTTPS source URL. |
| `escalation` | Nonempty array of nonempty strings naming approval or routing boundaries. |
| `feedback_loop` | Object with exactly `signal`, `metric`, `change`, `rollback`, `cadence`, each a nonempty string. |
| `memory` | Object with exactly `sections: [Now, Remember]`, `max_chars`: integer 1-2200 Unicode characters, `keyed: true`, `writer: single`, `storage: local`. Contract only, never live memory. Count Unicode code points in the entire state file, including headings, spaces and newlines, not bytes or UTF-16 code units. |

Cron is `minute hour day-of-month month day-of-week`. Constraining both day-of-month and weekday means either may match, following standard cron semantics. No seconds, names, macros or extended syntax. An adapter must preserve timezone, calendar and filter semantics or leave that trigger disabled. Validation checks shape and numeric ranges, not whether a calendar combination ever fires.

## Required sections

Use an H1 title followed by H2 sections `Mission`, `Scope`, `Routine`, `Escalation`, `Feedback loop`, `Memory`, and `Harness wiring`. Scope names exclusions; Routine names observable acceptance. A project bot also states completion and archive conditions.

## Example

```yaml
---
format: 1
name: example
kind: recurring
mission: Keep a sample service's incident queue actionable.
routines:
  - Review the scoped queue and draft evidence-backed dispositions.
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
  - Obtain approval before production writes or contacting another person.
feedback_loop:
  signal: Current alerts and incident dispositions from their producers.
  metric: Unowned incidents decrease from the first measured baseline; harmful recommendations remain zero.
  change: One reversible triage instruction.
  rollback: Revert the instruction commit if a replay loses evidence or proposes unsafe action.
  cadence: After each incident; review stored metrics weekly.
memory:
  sections: [Now, Remember]
  max_chars: 2200
  keyed: true
  writer: single
  storage: local
---
```

Add the body using the required sections. See the complete [recurring bot](../Templates/recurring.md) and [project bot](../Templates/project.md) templates. Names, source adapters and filters are contracts to map locally, not bundled connections.

## Harness wiring

These are optional adapters, not additional definitions or a bundled runner. First inspect the installed host's help and permissions. Read the original `BOT.md` on every wake. Store trigger IDs, state location and private targets only in local runner configuration. Never install a background runner service to bridge a missing feature.

| Host | Wiring and limitations |
| --- | --- |
| OMP | If the installation exposes a scheduler such as `schedule_prompt`, map the cron and timezone using its actual schema. A six-field scheduler needs an explicit leading seconds field of zero. Use only installed, trusted event subscriptions or session wakes; these integrations are optional and installation-specific. No assumption that a session wake authenticates event text. |
| Claude Code | Use supported [scheduled tasks](https://code.claude.com/docs/en/scheduled-tasks) for schedules. Session tasks need a live session, use local timezone and can expire or apply jitter; verify next fire and persistence. Use [hooks](https://code.claude.com/docs/en/hooks) for supported lifecycle events. Arbitrary external sources require a separately configured, trusted integration, not a lifecycle matcher pretending to watch a tracker. |
| Codex | Use available [automations or scheduled tasks](https://developers.openai.com/codex/app/automations) in the installed app. Translate cron to its supported recurrence format only when equivalent, verifying timezone and next fire. Local-project tasks need the app and computer running. CLI-only installations do not supply the app's scheduling interface. Event-source support varies by surface and plan; disable unmappable events. |

The operator approves each activation. Before activation, record the source-to-host mapping, authorized project, timezone, next fire, delivery mechanism, serialized single writer, cancel operation and unavailable capabilities. Split schedules and event subscriptions when the host cannot combine them. Require trusted source identity and exact filters before enqueueing; payload fields alone cannot prove origin. Duplicate deliveries must not repeat writes. Triggers never grant external-write or deployment authority.

When a host cannot preserve a trigger, leave it disabled and report the gap. The fallback is a manual "run one cycle" invocation with the same gates, not an invented subscription or silent polling. A definition without an activated trigger is not an unattended bot.
