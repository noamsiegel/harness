# Pydantic Logfire

Load only for Logfire. Read [the entry point and safety rules](../SKILL.md), then follow [common triage](triage.md), using the source operations below at each matching step. Its code-fix handoff applies only when requested; triage-only stops at findings. Do not load other providers.

## Access and capabilities

Use the user's authorized MCP connection, API credentials, or signed-in UI. Record organization, project, data region, service, environment, and time window. The region must match the project's storage location.

The official [MCP guide](https://pydantic.dev/docs/logfire/guides/mcp-server/) documents hosted endpoints at `https://logfire-us.pydantic.dev/mcp` and `https://logfire-eu.pydantic.dev/mcp`, plus the equivalent endpoint on a self-hosted deployment. It supports browser-based authentication. Inspect the connected tool schemas and granted permissions rather than assuming the entire tool catalog is available.

Documented tool families relevant to triage:

| Need | Documented tools / procedure |
|---|---|
| Discover projects when scope is missing | `project_list` |
| List issues | `issue_list` |
| Get one issue | Locate its exact identity in issue-list results and open its detail page; use a dedicated get tool only if the connected schema exposes it. |
| Change issue states | `issue_set_states`, after exact approval |
| Discover telemetry columns | `query_schema_reference` |
| Query traces and exceptions | `query_run`, `query_find_exceptions_in_file` |
| Build source links | `project_logfire_link` or `project_logfire_ui_link`, according to the connected schema |

The public MCP guide lists issue list/state tools but does not specify a dedicated issue-get tool. The [public management API schema](https://api-us.pydantic.dev/api/docs/openapi.json), linked from the regional [Swagger reference](https://api-us.pydantic.dev/api/docs), does not list issue routes. Use the documented MCP/UI path for issue management; do not invent `issue_get` arguments or private UI endpoints. Re-check the current regional reference when an API-only workflow is needed, and report unsupported operations instead of guessing them.

The separate [query API](https://pydantic.dev/docs/logfire/manage/query-api/) runs read-only SQL with a read token; a telemetry-ingestion token is not evidence of query access. Do not create or rotate tokens during triage.

## Queue, get, and review

1. Use `issue_list` or the Error Tracking UI to find open issues in the selected project. Read the actual tool schema for state filters, sorting, time scope, result limits, and pagination. Do not send Sentry search syntax.
2. Rank using hits, recency, affected services/environments, and known product impact. Logfire groups exceptions by fingerprint; a plain error-level message without exception data does not necessarily create an issue.
3. Select the exact issue ID, retain its source link and fingerprint when supplied, and fetch/open its details. Confirm identity and current state rather than matching only an exception message. Follow list pagination when necessary to find a selected ID; absence from one page is not deletion.
4. Inspect the issue's **Detail** traceback, **Traces**, affected services/environments, first/last seen, and hits. Use trace IDs from actual occurrences to inspect surrounding operations.
5. When available, inspect **What stands out** and its matching spans. The cards compare limited samples; similar-span samples can include other failures. Shared release/region/provider values suggest where to investigate, not a proven cause. Card counts are not total issue hits.

See the official [Error Tracking guide](https://pydantic.dev/docs/logfire/observe/issues/) for these views and grouping behavior. If tracking is disabled or evidence is missing, report it; do not enable tracking, change filters, or generate production exceptions without separate approval.

## Traces and SQL

Use MCP schema discovery before querying. According to the [SQL reference](https://pydantic.dev/docs/logfire/reference/sql/), `records` contains spans/logs; records in one trace share `trace_id`, and `parent_span_id` links the tree. Relevant columns include `start_timestamp`, `service_name`, `span_name`, `level`, `is_exception`, `exception_type`, `exception_message`, and `exception_stacktrace`.

Start with counts and narrowly selected columns. Fetch traceback/message/attributes only when needed, and redact them before reporting. A safe starting pattern for recent exception groups is:

```sql
SELECT service_name, exception_type, count(*) AS occurrences
FROM records
WHERE start_timestamp >= now() - interval '1 hour'
  AND is_exception
  AND level >= 'error'
GROUP BY service_name, exception_type
ORDER BY occurrences DESC
LIMIT 20
```

This groups by type, not by Logfire's issue fingerprint. It is not a replacement for issue counts. Add the established service/environment constraints using discovered columns and supported interface filters before executing.

To inspect a selected occurrence's trace, filter `records` by the observed `trace_id`, restrict the timestamp window, select trace/span/parent IDs and relevant timing/status fields, order by `start_timestamp`, and bound rows. Do not search by `span_id` alone or treat truncated traces as complete. Use parameter binding where supported; otherwise validate and safely encode observed identifiers rather than concatenating arbitrary event text into SQL.

For direct HTTP queries, the documented endpoints are `POST https://logfire-us.pydantic.dev/v2/query` and its EU equivalent. Send the authorized read token through the client's secure credential/header mechanism. The JSON body requires `sql` and `min_timestamp`; set `max_timestamp`, `limit`, and `deployment_environment` as appropriate. A POST query is a diagnostic read, not permission to use management writes. Read the response format for the chosen client: raw HTTP JSON and SDK row helpers return different shapes.

Honor query limits and `Retry-After`; report partial results and exhausted budgets. Missing telemetry, sampling, ingestion delay, or the wrong region/window cannot establish recovery.

## Approved state changes

The [documented states](https://pydantic.dev/docs/logfire/observe/issues/#track-issue-states) are:

| State | Meaning / recurrence |
|---|---|
| Open | Needs attention; new occurrences increase hits. |
| Resolved | Marked fixed; another occurrence reopens it. |
| Ignored | No follow-up intended; another occurrence stays ignored. |

After showing findings, re-fetch the selected records and obtain approval for exact issue IDs and desired states. Use `issue_set_states` with its discovered argument schema and state values, or the UI's Resolve, Ignore, or Re-open action. Do not assume UI labels equal API enum casing. For bulk operations, enumerate every intended issue; a broad query is not an approved target list.

Resolve after the fix is deployed and verified, not merely merged. Ignore only with evidence and explicit agreement that no follow-up is needed. Read back each state by listing/opening the exact issue again and check for recurrence after processing catches up.

Deleting resolved issues is permanent. Disabling tracking deletes issue history. Neither is a triage disposition or a workaround for an unsupported state transition. The documented issue tools do not establish comment/assignment support; draft updates for a supported, approved destination rather than inventing those operations.

## Official sources

- Pydantic: [Error Tracking / issues](https://pydantic.dev/docs/logfire/observe/issues/), [MCP setup and tool catalog](https://pydantic.dev/docs/logfire/guides/mcp-server/).
- Pydantic: [query API](https://pydantic.dev/docs/logfire/manage/query-api/), [SQL tables and columns](https://pydantic.dev/docs/logfire/reference/sql/), [API keys and regional API references](https://pydantic.dev/docs/logfire/manage/use-api-keys/).
