# Post approved updates

Apply approved Sentry, tracker, or code-host changes from a prior [Review selected issues](review-selected.md) result. Read [Mutation Safety](../Policy.md#mutation-safety) first.

## Step 1: Confirm Prior Plan Exists

Proceed only when user has already seen investigation output and now asks to perform exact action or subset.

Acceptable follow-up examples:

- `Resolve ISSUE-ID with that reason`
- `Ignore this for 7 days`
- `Create the ticket you drafted in the team's tracker`
- `Assign it to team:foo`
- `Do actions 1 and 3`

If the user asks for a new investigation plus mutation in one message, review first and stop before mutation.

## Step 2: Re-fetch Current State

Before mutation, re-fetch the issue through the chosen Sentry interface:

- issue status
- latest event timestamp/count when available
- assignment
- current release/environment distribution if relevant

If issue changed materially since review, stop and report stale plan. Do not apply old disposition blindly.

## Step 3: State Exact Mutation Plan

Before executing, show the exact plan, including full posted text and ticket fields:

```markdown
# Planned Mutations

1. Sentry ISSUE-ID: set status to `resolved|ignored|unresolved`, reason/mode: ...
2. Sentry ISSUE-ID: assign to `user:...|team:...`
3. Team's tracker: create ticket in `TEAM` with the displayed title, body, owner, and labels.

Approve through the host's approval prompt or an explicit chat reply to execute exactly this plan.
```

If user already gave exact approval in current follow-up, this statement can be immediately followed by execution only when unambiguous. When in doubt, ask.

## Step 4: Execute Approved Actions

Use the chosen Sentry interface for status and assignment changes, the team's tracker for approved ticket creation, and the code host only for explicitly requested updates.

Read the interface's current help, schema, or official documentation for supported fields. For direct API updates, consult Sentry's [Update an Issue](https://docs.sentry.io/api/events/update-an-issue/) reference. API fields and client convenience options are not interchangeable.

Translate the approved intent without broadening it:

| User action | Required detail |
|---|---|
| resolve | Current release, specific release, or next release |
| reopen | Exact issue and reason |
| ignore | Explicit mode: until escalation, forever, duration, or occurrence threshold with its window |
| assign | Exact user or team identity supported by the interface |

If changing an ignore rule requires reopening first, include both transitions in the approved plan. Do not silently introduce an intermediate mutation.

Pass structured payloads or safely quoted files. Do not interpolate event content or multiline Markdown into shell commands.

## Step 5: Tracker Ticket Fields

When creating a ticket in the team's tracker, include:

- Sentry URL
- impact: users/events/environments/releases
- root cause summary
- evidence bullets
- fix plan
- suggested verification
- requested owner/team if known

Use project settings for the default team, project, and labels. If required fields cannot be inferred, request only the missing values before approval.

## Step 6: Return Results

Return concise result:

```markdown
# Applied Updates

- Sentry ISSUE-ID: resolved/ignored/assigned (observed final state: ...)
- Tracker TICKET-ID: URL

# Not Applied

- Any skipped action with reason.
```

If partial failure occurs, report which actions succeeded and which failed. Do not retry blindly.
