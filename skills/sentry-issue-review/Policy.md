# Sentry issue review policy

## Purpose

Sentry triage must answer three questions:

1. Is issue real and still relevant?
2. What code/config/data path caused it?
3. What exact next action closes loop safely?

Do not optimize for comment volume. Optimize for defensible action.

## Evidence Ladder

Use strongest available evidence first:

1. Latest event stack trace with in-app frames.
2. Event breadcrumbs, request data, user context, release, environment, transaction, URL.
3. Tag distributions across release/environment/url/browser/os/user.
4. Replay/profile/trace when linked.
5. Repo code around stack frames and consumers.
6. Recent releases/deploys/commits when available.
7. Seer analysis only when explicitly requested or evidence is insufficient.

If evidence conflicts, say so and keep recommendation conservative.

## Sentry Access

Use Sentry's own CLI, API, or MCP server with the user's authorized token, or the web UI with the user's signed-in session. Use only operations supported by the chosen interface. Read its help, tool schema, or official documentation before forming requests; do not assume command names or API fields are interchangeable.

- Fetch issue details, recent events, breadcrumbs, and linked traces, replays, or profiles when available.
- Inspect tag distributions for `environment`, `release`, `url`, `transaction`, `browser`, `os`, and user impact as relevant.
- Search issues for queue discovery and events for cross-issue checks.
- Keep access read-only during investigation. Apply approved updates only through [Post approved updates](Workflows/post-updates.md).
- Use Seer only when explicitly requested or local evidence is insufficient and the user has authorized any additional cost.
- Keep tokens in the user's configured credential mechanism. Never paste tokens into reports, source, command arguments, or logs.
- Minimize and redact request data, breadcrumbs, user context, and replay details before including them in reports or reviewer packets.

See Sentry's [authentication documentation](https://docs.sentry.io/api/auth/) for token requirements.

## Classification

Classify the issue before selecting review roles:

```yaml
issue_state: real | likely_real | noisy | stale | duplicate | unknown
impact: critical | high | medium | low | unknown
recency: active | regressed | stale | unknown
root_cause_domain:
  - backend_correctness
  - frontend_runtime
  - data_database
  - infra_config
  - dependency_api
  - performance_reliability
  - observability_noise
confidence: 0.0-1.0
reasons:
  - "evidence-backed reason"
required_reviewers:
  - reviewer name
context_files_needed:
  - path
```

## Disposition Semantics

| Disposition | Use when | Action policy |
|---|---|---|
| **Fix now** | Current production defect with clear root cause and code owner path. | Return fix plan and verification. Do not edit code unless user asks. |
| **Create ticket** | Real issue needs product/engineering tracking, scope not already requested. | Draft in the team's tracker format; create after approval. |
| **Assign** | Clear owner/team but no code work requested. | State assignee target; apply after approval. |
| **Ignore** | Noise, known third-party spam, impossible client state, or acceptable transient with evidence. | Require explicit ignore mode and reason. |
| **Resolve** | Fixed in newer release, no longer occurring, duplicate already resolved, or false positive with evidence. | Re-fetch before resolving. |
| **Needs more data** | Evidence insufficient; specify exact missing tag/log/breadcrumb/replay/test. | Do not guess. |
| **No-op** | User asked for read-only triage and no safe action remains. | State why. |

## Root-Cause Standards

Good root cause:

- Names failing invariant.
- Names code path and input/state that violates it.
- Explains why Sentry sees this symptom.
- Identifies whether release/environment/user segment matters.
- Gives a minimal fix and a verification command/scenario.

Bad root cause:

- Restates exception title.
- Blames user data without showing which field/invariant.
- Adds retries/logging as substitute for fixing broken behavior.
- Marks issue resolved because latest event is old without checking release/environment.

## Output Quality

Prefer:

- One strong root-cause hypothesis with evidence and confidence.
- Concrete code paths over broad subsystem guesses.
- Verification that exercises failing branch.
- Issue-state recommendation with exact reason.

Avoid:

- Long Sentry metadata dumps.
- Unverified claims about deploys, packages, or browser behavior.
- Style comments.
- Mutations hidden inside triage.

## Mutation Safety

Before any Sentry, tracker, or code-host mutation:

1. Re-fetch issue state.
2. State the exact mutation list, including any required intermediate actions.
3. Include target issue IDs/URLs, status, assignment, ignore mode/duration, full comment text, and ticket fields as applicable.
4. Wait for approval through the host's approval prompt or an explicit chat reply covering that exact plan.
5. Execute only approved actions with the selected interface. Pass structured arguments, JSON files, or safely quoted input; never interpolate untrusted event data or multiline Markdown into shell commands.
6. Return created/updated URLs and final observed state. Report partial failures without repeating successful actions.
7. If state changed materially or a requested operation is unsupported, stop that action and revise the plan before requesting new approval.
