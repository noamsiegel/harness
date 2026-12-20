# Cloudflare Workers Observability

Load only for Workers Observability. Read [the entry point and safety rules](../SKILL.md), then follow [common triage](triage.md), using the source operations below at each matching step. Its code-fix handoff applies only when requested; triage-only stops at findings. Do not load other providers.

## Access and scope

Use the user's authorized Cloudflare API token, MCP connection, installed CLI, or signed-in dashboard. Record account, Worker/service, deployed version, environment, issue ID, and UTC time window. Do not infer that every accessible Worker is in scope.

The official [Cloudflare API MCP server](https://developers.cloudflare.com/agents/model-context-protocol/cloudflare/servers-for-cloudflare/#cloudflare-api-mcp-server) at `https://mcp.cloudflare.com/mcp` supports OAuth or an API token. Its default interface separates schema `search` from API `execute`. Discover exact Workers Observability operations and arguments first; call only scoped reads during investigation. A tool named `execute` can perform either reads or writes, so inspect the actual HTTP operation, not its tool name.

For direct REST access, use `https://api.cloudflare.com/client/v4` with securely configured bearer authentication and the needed read permissions. Read the current [Observability API reference](https://developers.cloudflare.com/api/resources/workers/subresources/observability/) before constructing requests. Read permission is not write permission, and changing issue state requires an approved operation plus the corresponding write permission.

## Queue and get issues

[Workers Issues](https://developers.cloudflare.com/workers/observability/issues/) groups failures from the same Worker. Detection covers uncaught exceptions, failed invocations, Worker `5xx` responses, and error-level console logs or logs containing an Error/stack. It is not limited to thrown exceptions.

Use the Issues dashboard or discover these operations in the current API schema:

| Need | REST operation |
|---|---|
| Queue | `GET /accounts/{account_id}/workers/observability/issues` |
| Get | `GET /accounts/{account_id}/workers/observability/issues/{issueId}` |
| Occurrences | `GET /accounts/{account_id}/workers/observability/issues/{issueId}/occurrences` |

For the queue, the documented list schema supports `service`, `status`, `search`, `orderBy`, `order`, `page`, and `perPage`. Start with the selected Worker and `status=active`, order by count or last observed as appropriate, and bound the page size. Follow the response's pagination metadata; one page is not the full queue. Re-check these fields against the selected interface rather than copying them into a CLI or MCP tool unchanged.

Get the exact issue and representative occurrences. Capture status, first/last observed, occurrence counts, Worker/service, fingerprint or group membership when present, and source links. Keep issue totals distinct from counts in a selected time window. An issue group can contain multiple members; inspect the membership before recommending a group-wide action.

## Inspect occurrences and logs

The official [investigation guide](https://developers.cloudflare.com/workers/observability/issues/investigate/) describes occurrence evidence: failure/stack, related logs and traces, Worker version, invocation/request details, and captured application context. Use that version to locate the deployed source; do not assume the checkout matches production.

Issues detection does not require Workers Logs or tracing. Rich context depends on what was captured. Source maps improve stack mapping, but their absence is a limitation to report, not permission to deploy new maps or change observability settings.

Use [Workers Logs](https://developers.cloudflare.com/workers/observability/logs/workers-logs/) and the [Query Builder](https://developers.cloudflare.com/workers/observability/query-builder/) to trace one failing invocation and compare successful traffic:

1. Set a short UTC window around a selected occurrence and filter to the Worker/service.
2. Discover available keys before relying on them. Useful documented fields include `$workers.scriptName`, `$workers.scriptVersion.id`, and `$workers.eventType`; query performance guidance also recommends the `$metadata.service` filter.
3. Inspect matching invocations and their events, then compare release/version, route, outcome, and timing distributions. Several log events can belong to one invocation; event counts are not automatically failed-request or user counts.
4. Use aggregations for counts/trends and retrieve only a small set of diagnostic events. Preserve request/trace/invocation identity when supplied rather than correlating solely by timestamp.

Programmatic Query Builder reads use:

- `POST /accounts/{account_id}/workers/observability/telemetry/keys` to discover fields.
- `POST /accounts/{account_id}/workers/observability/telemetry/query` to query retained telemetry.
- `POST /accounts/{account_id}/workers/observability/telemetry/values` to discover field values.

These POST operations are diagnostic reads. Obtain the exact request body from the current API schema; this interface is not a generic SQL endpoint. The Query Builder documentation specifies millisecond bucket granularity, epoch-millisecond event timestamps, and UTC series timestamps without a timezone suffix. Its `in`/`not_in` operators take a comma-separated string, not a JSON array. Empty series buckets contain `data: []`, not a measured zero.

Observe the current query range, result limits, rate limits, sampling, and ingestion latency. Occurrence details expire after seven days even though issues remain listed. Logs/traces may be missing because they were not captured, persisted, or retained. Query Builder documents approximately 15-60 seconds of ingestion latency; do not conclude a new fix succeeded from an immediate empty query. A live tail cannot reconstruct expired history.

## Approved state changes and updates

[Issue statuses](https://developers.cloudflare.com/workers/observability/issues/investigate/#issue-statuses):

| Status | Behavior |
|---|---|
| Active | Unresolved; new issues start here. |
| Resolved | Considered fixed; a newer occurrence returns it to Active. |
| Ignored | New occurrences leave it ignored until its status is changed. |

Issues do not resolve automatically. A delayed occurrence observed before resolution does not reopen the issue. Inspect occurrence time and deployed version rather than assuming ingestion order equals failure order.

After the shared approval gate, use the dashboard or the documented operation:

`PATCH /accounts/{account_id}/workers/observability/issues/{issueId}`

The current schema accepts `status` values `active`, `resolved`, or `ignored`, and an optional group `title`. Send only the approved state; do not rename groups incidentally. Re-fetch issue details and recent occurrences before the write, then read back the exact issue afterward.

Do not create group membership changes, automations, notifications, destinations, or saved queries as a side effect. Sending an issue to a coding agent or webhook is external contact and a separate approved action. If the selected interface lacks comments or assignment, post an approved update only to a supported tracker/code-host destination. Do not substitute an automation for a comment.

If Issues is disabled, report that it processes new traffic only after enablement and does not backfill historical failures. Enabling it or changing logging/tracing configuration requires a separate approved configuration/deployment plan; neither is necessary just to review already available evidence.

## Official sources

- Cloudflare: [Workers Observability overview](https://developers.cloudflare.com/workers/observability/), [Issues](https://developers.cloudflare.com/workers/observability/issues/), [investigation and statuses](https://developers.cloudflare.com/workers/observability/issues/investigate/).
- Cloudflare: [Workers Logs](https://developers.cloudflare.com/workers/observability/logs/workers-logs/), [Query Builder and REST caveats](https://developers.cloudflare.com/workers/observability/query-builder/), [Observability API](https://developers.cloudflare.com/api/resources/workers/subresources/observability/), [API MCP server](https://developers.cloudflare.com/agents/model-context-protocol/cloudflare/servers-for-cloudflare/#cloudflare-api-mcp-server).
