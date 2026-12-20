# Sentry

Load only for Sentry. Read [the entry point and safety rules](../SKILL.md), then use [common triage](triage.md) for queue review or disposition only. For requested code fixes or monitoring, continue with [Sentry to verified fix](sentry-to-fix.md). Use the source operations below at each matching step; do not load other providers.

## Access

Use the user's authorized Sentry API token, CLI login, MCP connection, or signed-in UI. Confirm the organization, project, host/region, environment, and issue identity before reading. Prefer project-scoped access when it covers the request. Keep credentials in the user's configured secret mechanism.

The official [MCP server](https://mcp.sentry.dev/) supports OAuth and organization/project-scoped connections at `https://mcp.sentry.dev/mcp`. Read the connected tools' schemas before searching issues, fetching details/events/traces, or updating an issue. Tool names and argument shapes can differ from API routes and CLI commands.

The [current CLI issue reference](https://cli.sentry.dev/commands/issue/) documents `sentry issue list`, `sentry issue events`, `sentry issue tags`, and `sentry issue activity`. Before using an installed CLI, read its version and help. The [CLI migration guide](https://cli.sentry.dev/migrating-from-v3/) distinguishes the current `sentry` interface from legacy `sentry-cli`; do not copy flags between them. Do not install or replace the user's CLI as part of triage.

## Queue

Use `is:unresolved` as an explicit starting query, scoped to the agreed organization/projects and time window. Add environment and assignment filters only when requested or established by scope.

The [organization issue API](https://docs.sentry.io/api/events/list-an-organizations-issues/) is:

`GET /api/0/organizations/{organization_id_or_slug}/issues/`

Relevant query parameters include `query`, `environment`, `project`, `statsPeriod` or `start`/`end`, `sort`, `limit`, and `cursor`. Supported API sort values include `user`, `freq`, `new`, and `date`. Use a small limit and follow pagination only as needed; distinguish the displayed candidates from the entire queue.

Present short ID, title, source URL, user/event counts, environment/release distribution, and last seen. Preserve each count's time window: lifetime issue totals and windowed statistics are not interchangeable. A short-ID lookup may ignore project filters, so verify the returned project's identity.

## Get details and occurrences

Use the documented [issue detail](https://docs.sentry.io/api/events/retrieve-an-issue/) and [issue events](https://docs.sentry.io/api/events/list-an-issues-events/) operations:

| Read | API route |
|---|---|
| Issue | `GET /api/0/organizations/{organization_id_or_slug}/issues/{issue_id}/` |
| Occurrences | `GET /api/0/organizations/{organization_id_or_slug}/issues/{issue_id}/events/` |

For events, `full=true` includes the full body and stack trace and caps the page size at 10. Fetch a small representative set, including recent and regressed-release events, rather than dumping all request/user data.

Inspect:

- Status/substatus, assignment, first/last seen, counts, existing activity, and tracking links.
- In-app frames, breadcrumbs, relevant request context, exception chain, and release/environment.
- Tag distributions for release, environment, URL/transaction, browser/OS, and user impact when relevant. Discover the actual tag keys; do not assume every SDK emits the same keys.
- Linked traces, spans, replays, or profiles and relevant deploy/release evidence when accessible.

Seer is optional. Use it only when explicitly requested or evidence is insufficient, and obtain approval for any additional cost or external write. Treat generated analysis as a hypothesis to check against events and repo code. Do not trigger explain/plan/fix tools as ordinary reads.

## Approved state changes and updates

Re-fetch current state and recent events, then use the exact plan approved under the [shared approval gate](triage.md#4-recommend-disposition-and-obtain-approval).

The [update API](https://docs.sentry.io/api/events/update-an-issue/) uses:

`PUT /api/0/organizations/{organization_id_or_slug}/issues/{issue_id}/`

Only submitted attributes change. Read the current schema before constructing the payload:

- Resolve/reopen uses `status` with the supported release/commit context in `statusDetails` when applicable. Distinguish resolved now, in a named release, and in the next release.
- Ignore/archive behavior depends on `status`, `substatus`, and supported duration or occurrence/user thresholds. State the exact meaning and units in the approval plan. Never replace a temporary ignore with permanent suppression.
- Assignment uses `assignedTo` with the exact supported user/team identity.
- Any required intermediate reopen is a separate transition and must be included in approval.

Do not infer permission to merge, discard, delete, publish, subscribe, or bookmark from permission to triage. Read access requires a supported event-read scope; updates require a supported event-write scope. A token that can read an issue may not be able to change it.

For comments or tracking updates, inspect the selected interface's current supported operation first. If unavailable, draft for an approved tracker/code-host destination instead; status updates do not implicitly post the explanation. Read back state and posted text, report partial failures, and check new occurrences in the affected release/environment before claiming closure.

## Official sources

- Sentry: [REST authentication](https://docs.sentry.io/api/auth/), [list issues](https://docs.sentry.io/api/events/list-an-organizations-issues/), [retrieve issue](https://docs.sentry.io/api/events/retrieve-an-issue/), [list events](https://docs.sentry.io/api/events/list-an-issues-events/), [update issue](https://docs.sentry.io/api/events/update-an-issue/).
- Sentry: [CLI issue commands](https://cli.sentry.dev/commands/issue/), [CLI migration](https://cli.sentry.dev/migrating-from-v3/), [official MCP server](https://mcp.sentry.dev/).
