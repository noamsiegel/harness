# Review selected issues

Read [the policy](../Policy.md) first. Review explicitly selected issues with evidence-driven root-cause analysis.

## Step 1: Resolve Issue Identity

Accept:

- Sentry issue URL
- Sentry issue short ID
- organization + issue ID
- list of URLs/IDs
- pasted stack trace only when enough Sentry context exists; otherwise treat as debugging request, not Sentry issue review

Resolution order:

1. Issue URL organization/project/ID wins.
2. Explicit organization/project in user request wins.
3. User preferences.
4. Ask one targeted question only if Sentry tools require organization and no source provides it.

Before fetching evidence, record internal identity as `organization/project?/issueId`. Do not silently analyze an issue from a different org/project.

## Step 2: Fetch Sentry Evidence

Fetch all available evidence before agent selection:

- issue overview
- latest events
- event breadcrumbs when available
- tag distributions:
  - `environment`
  - `release`
  - `url` or `transaction` when web/API issue
  - `browser`/`os` for frontend issues
  - `user` when impact/segment matters
- linked trace/span/replay/profile when present
- recent releases when release points to regression and Sentry release access exists

Use Seer only under the policy's evidence and cost conditions. Its output is a hypothesis to verify against events and source.

Do not rely on title or exception message alone.

## Step 3: Map Evidence to Repo Code

From stack traces and module paths:

1. Identify in-app frames.
2. Map frame filenames to repo paths.
3. Read surrounding code sections and directly related callers/callees.
4. Use LSP definition/references for exported symbols when available.
5. Read directory `README.md`/`AGENTS.md` when working under scoped directories.
6. Identify tests covering touched code paths.

If repo path cannot be mapped, say so and continue with Sentry-only evidence. Do not invent paths.

## Step 4: Classify Issue Context

Produce internal classification:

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
reasons:
  - "short evidence-backed reason"
required_reviewers:
  - reviewer name
context_files_needed:
  - path
```

### Reviewer Selection Rules

Always include:

- Root-cause correctness reviewer

Add reviewers by signal:

| Signal | Reviewer |
|---|---|
| Browser JS, React, route, replay, frontend breadcrumbs | Frontend/runtime reviewer |
| SQL, migrations, ETL, persistence, inconsistent records | Data correctness reviewer |
| Env vars, deployment, queue/cron, infra boundary, auth provider config | Infra/config reviewer |
| Timeouts, memory, unbounded queries, high latency, retry storms | Performance/reliability reviewer |
| Missing tags/logs/breadcrumbs, noisy grouping, bad fingerprint | Observability/noise reviewer |
| Missing regression coverage or unclear reproduction | Reproduction/tests reviewer |

Prefer 2-4 review roles. Use more only for high-impact or broad issues. Each role must have a concrete risk surface.

## Step 5: Review by Role

Use fresh isolated subagents when the host has them. Otherwise, perform the same reviews inline:

1. Start a separate pass for each selected role using the evidence packet below.
2. Record that role's evidence-backed findings using the response schema before starting the next pass.
3. Challenge the leading hypothesis with conflicting evidence and plausible alternatives.
4. Consolidate only after all passes. State that inline passes were not independent reviewers.

Each reviewer receives:

- Issue title, URL/ID, status, project, environment/release summary
- Event timestamps and frequency/user impact
- Stack trace with in-app frames
- Breadcrumbs/request/user context relevant to role
- Tag distribution summary
- Linked replay/profile/trace summary when available
- Relevant repo code snippets and tests
- Existing issue comments/activity when available
- Output schema below

Reviewer prompt frame:

```text
You are reviewing a Sentry production issue as [specialty]. Find a defensible root cause and safe closure path. Ground every finding in observed Sentry evidence or repo code. Name exact missing data when evidence is insufficient. Do not mutate external systems or run project-wide gates.
```

Reviewer response schema:

```yaml
overall_assessment: real_bug | likely_bug | noise | stale | unknown
summary: "one short evidence-backed sentence"
root_causes:
  - title: "short cause title"
    confidence: 0.0-1.0
    category: backend_correctness | frontend_runtime | data_database | infra_config | dependency_api | performance_reliability | observability_noise
    evidence:
      - "observed Sentry/code fact"
    code_paths:
      - "path:line-range or unknown"
    fix: "concrete fix or null"
    verification: "specific test/command/scenario or null"
    risks:
      - "risk if left unresolved"
recommended_disposition: fix_now | create_ticket | assign | ignore | resolve | needs_more_data | no_op
```

## Step 6: Consolidate and Spotcheck

Main agent must:

1. Merge duplicate root-cause hypotheses.
2. Drop unsupported, speculative, stale, or low-value claims.
3. Re-open relevant Sentry evidence/code hunks to verify each kept claim.
4. Separate observed facts from inferences.
5. Prefer one strongest hypothesis over many weak ones.
6. If confidence is low, state exact missing evidence and avoid fake certainty.
7. Verify package/API/CVE/deprecation claims with web search.
8. Decide one recommended disposition per issue.

## Step 7: Final Output Format

Return markdown only by default:

````markdown
# Sentry Issue Assessment

Issue: ISSUE-ID - Title
Status: unresolved/ignored/resolved/unknown
Impact: users/events, environments, releases
Assessment: real bug | likely bug | noise | stale | unknown
Confidence: 0.00-1.00

# Evidence

- Stack/frame: observed fact
- Tags: observed distribution fact
- Breadcrumb/request/replay/trace: observed fact
- Code: path:line observed fact

# Likely Root Cause

1-3 paragraphs. Explain failing invariant, code path, and why Sentry sees this symptom. Mark `[INFERENCE]` where not directly observed.

# Fix Plan

1. Concrete change.
2. Test/verification to add or run.
3. Rollout/monitoring check.

# Suggested Verification

```bash
specific command if known
```

Manual scenario if command not known.

# Recommended Disposition

Fix now | Create ticket | Assign | Ignore | Resolve | Needs more data | No-op

Reason: 1-2 sentences.

# Draft External Update

Paste-ready text for Sentry, the team's tracker, or the code host, if useful. Do not post automatically.

# Loop Closure

- Sentry issue evidence checked: yes/no/not available
- Latest events checked: yes/no/not available
- Tag distributions checked: yes/no/not available
- Repo code inspected: yes/no/not available
- Blocking production risk: yes/no/unknown
- Suggested external action: fix/ticket/assign/ignore/resolve/no-op
````

For multiple issues, wrap each independently:

```markdown
# ISSUE-ID - Title

<assessment and disposition>
```

## Step 8: Mutation Policy

Default output is Markdown only. For external actions, follow [Mutation Safety](../Policy.md#mutation-safety) and [Post approved updates](post-updates.md).

A single initial request like `analyze this issue and resolve it if fixed` is not enough. Show findings and the exact plan before obtaining approval through the host's approval prompt or an explicit chat reply.

## Step 9: Loop Closure

Every selected issue must end with explicit disposition.

Disposition rules:

- **Fix now**: root cause clear and current risk exists.
- **Create ticket**: real issue but not directly fixing now.
- **Assign**: owner clear, action belongs elsewhere.
- **Ignore**: noise/transient/third-party spam with evidence and explicit ignore mode needed.
- **Resolve**: fixed/stale/duplicate/false positive with evidence.
- **Needs more data**: exact missing evidence named.
- **No-op**: no useful action remains.

Never leave issue in ambiguous `reviewed` state.
