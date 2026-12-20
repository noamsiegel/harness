# Issue queue

Read [the policy](../Policy.md) first. Fetch issues worth triaging, let the user select, then review the chosen issues.

## Step 1: Establish Scope

Use the request, supplied Sentry URL, and project settings:

- organization: infer from supplied Sentry URL, current repo context, or ask one targeted question only if required by Sentry tools.
- project: optional; prefer all accessible projects unless preferences specify a default.
- environment: production when user intent implies production; otherwise no environment filter.
- queue: unresolved issues sorted by frequency or user impact.
- output: Markdown only; external actions follow the policy's approval gate.

## Step 2: Fetch Candidate Issues

Use the chosen Sentry interface's issue search. Build the query from user intent and confirm supported filters and sort options in that interface.

Default queue query:

```text
is:unresolved
```

Useful variants:

| User intent | Query | Sort |
|---|---|---|
| highest-impact unresolved | `is:unresolved` | `user` |
| most frequent | `is:unresolved` | `freq` |
| newest issues | `is:unresolved firstSeen:-7d` | `new` |
| assigned to me | `is:unresolved assigned:me` | `date` |
| unassigned | `is:unresolved is:unassigned` | `freq` |
| production only | add `environment:production` | intent-dependent |

Fetch 10-25 candidates unless user asks for a specific limit.

If Sentry requires organization and none can be inferred, ask one targeted question with known options if available. Do not call token/permission probes unless user explicitly asks about identity/permissions.

## Step 3: Hydrate High-Risk Candidates

For top candidates when practical, fetch extra evidence before selection:

- issue details
- environment distribution
- release distribution
- URL or transaction distribution when relevant

Hydration failure should not fail queue display. Mark missing metadata as unavailable.

## Step 4: Present Selection

Use interactive selection when the host supports it. Otherwise, print a numbered list and let the user reply with numbers or a selection rule.

Question: `Which Sentry issues should I triage?`

Option label format:

```text
ISSUE-ID Title - users/events - env/release hint - last seen DATE
```

If metadata is unavailable:

```text
ISSUE-ID Title - last seen DATE
```

Allow multiple selections. Recommend the highest-impact issue by user count, frequency, and concrete risk. Offer useful shortcuts:

- `All listed issues`
- `Top 3 by user impact`
- `Top 3 newest regressions`

If no issues found, return concise result and stop.

## Step 5: Review Selected Issues

For each selected issue, follow [Review selected issues](review-selected.md).

For multiple issues:

- Review independently.
- Do not mix root-cause evidence across issues unless showing shared regression pattern.
- Use fresh isolated subagents when the host has them. Otherwise, review each issue inline using the same evidence and role-specific checks before consolidating.
- Final output grouped by issue URL/ID.

## Step 6: Safety

Never resolve, ignore, assign, comment, create tickets, or mutate external state in this workflow.
