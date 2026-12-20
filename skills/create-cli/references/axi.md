# AXI CLI contract

[Create a CLI](../SKILL.md) owns CLI implementation. The portable ten-principle kernel lives once in [Agent-first interfaces](https://github.com/noamsiegel/harness/blob/main/rules/AGENTS.md#agent-first-interfaces), including HTTP APIs, tool schemas and generated docs. This reference supplies CLI-specific decisions, not another copy of the AXI specification.

## Result boundary

Use native `JSON.stringify` for the default result. Offer TOON only through an explicit format option when a caller needs it. Select format before running the operation; reject unsupported formats. Keep one result format on success and failure, including parsing failures. Human-readable `--help` and bare `--version` are documented discovery exceptions, not data responses.

A list might return:

```json
{"items":[{"id":"42","title":"Fix search","status":"open"}],"returned":1,"total":17,"next_cursor":"page-2","help":["tasks list --cursor page-2 --project demo","tasks view <id> --project demo"]}
```

- Project the few fields needed to choose the next action, normally identifier, title and state. Explicit field selection or a detail command supplies more; do not serialize raw backend records.
- `returned` counts this response. `total` comes from the authoritative query for the same filters and authorization scope, not the page length. If unavailable, use `total: null` with an explicit reason and expose the producer's continuation/completeness signal. Do not count by fetching every page merely to fill a field.
- An empty completed query is a successful record with `items: []`, `returned: 0`, `total: 0` and scoped context such as `empty: "0 open tasks in project demo"`. A timed-out or failed query is not empty success. An exhausted page is not proof that the whole query has zero results.
- Return cheap, useful backend summaries alongside the result when they avoid a predictable follow-up; do not fan out expensive requests just to decorate output.
- For long permitted text, include a preview plus `truncated`, original size and its unit (for example `total_chars`). Include the full-content command only when truncated. List caps expose returned/total or unknown-total semantics, continuation and the exact next-page/all-results command. `--full` retrieves complete authorized content, never bypasses redaction or safety limits; disclose any hard limit and the supported complete export path.
- Put a few actionable hints in `help` on lists and ambiguous mutation results. Preserve project/account/repository selectors, quote values safely, and use explicit placeholders for values the agent must supply. Omit hints on self-contained answers; never invent an identifier or imply a command is already authorized.

## Failures, channels and retries

Emit a structured error record on **stdout**, the same result channel agents already parse. Keep stderr for optional debugging/progress only. This follows AXI principle 6 rather than the traditional stderr-only error convention. Consumers must check both the result and process status.

```json
{"error":{"code":"UNKNOWN_OPTION","message":"Unknown option --stat","help":["Use --state; valid options: --state, --project, --help"]}}
```

Exit 2 for usage errors and 1 for operation failures; 0 includes definitive empties and already-satisfied mutations. Validate each subcommand's own flags and positional arity before calling dependencies. A parser must not print a stack trace or call an interactive fallback. Translate and redact upstream failures at the boundary, preserving stable machine codes and a concrete recovery step.

Prefer desired-state mutations over toggles. Use a producer-supported idempotency key or deduplication contract for creates/appends that may be retried; do not blindly retry an operation whose outcome is unknown. Return the resulting state and whether anything changed. Idempotency and noninteractivity never replace approval, authorization or concurrency guards.

## Home and discovery

Bare invocation is a read-only, bounded home view of relevant state. Include concise tool identity/description, then content and useful next actions. If required scope or credentials are absent, return an actionable structured failure, not help disguised as success. `--help` at every command is concise, complete, credential-free and effect-free. Version probes stay cheap and do not load service clients.

Generate static skills, API/tool schemas and reference docs from their owning command/schema declarations when publishing them; check generated drift. Ambient session integrations are optional and installed only through explicit setup intent. Never install hooks, capture transcripts or register a service during ordinary reads.

## SDK boundaries

Recommend upstream [`axi-sdk-js`](https://github.com/kunchenguid/axi/tree/88d998280b0f081ae6568d79ef970dafc06a24e4/packages/axi-sdk-js) for reusable primitives when needed, not as a mandatory framework. The [npm release `0.1.14`](https://registry.npmjs.org/axi-sdk-js/0.1.14) is ESM with TypeScript declarations, requires Node >=20 and has one runtime dependency, `@toon-format/toon` (which has no runtime dependencies in resolved 2.3.1). It imported and dispatched an offline command under Bun in the compatibility probe. The registry records releases through 2026-11-06; check the current release and source before adopting it.

- `axi-sdk-js/fast-path` exports dependency-free `tryFastPath` for bare version probes before loading a heavy command graph. Reuse it when that boundary is needed; do not add a dependency merely to stringify JSON.
- `AxiError` can carry codes and suggestions behind the application's own JSON boundary. Preserve this contract's redaction and exit semantics.
- `runAxiCli` emits TOON by default, including built-in help/errors/update output, and automatically exposes a self-updater. It is **not** a JSON-default dispatcher. Do not wrap stdout with a lossy TOON-to-JSON conversion or silently adopt its updater. Prefer the existing parser and native JSON boundary; evaluate the dispatcher only for a deliberately selected TOON surface with its mutation/approval boundaries reviewed.
- Hook installation helpers are explicit setup operations, never authorization to modify a user's harness configuration.

No SDK or output-helper copy is bundled here. Test any selected SDK API against the installed release, not only main-branch documentation.

## Sources

Adapted from [Kun Chen's AXI](https://axi.md/), verified at [`kunchenguid/axi@88d998280b0f081ae6568d79ef970dafc06a24e4`](https://github.com/kunchenguid/axi/tree/88d998280b0f081ae6568d79ef970dafc06a24e4): [principle index](https://github.com/kunchenguid/axi/blob/88d998280b0f081ae6568d79ef970dafc06a24e4/principles.yaml), [full skill](https://github.com/kunchenguid/axi/blob/88d998280b0f081ae6568d79ef970dafc06a24e4/.agents/skills/axi/SKILL.md) and [SDK reference](https://github.com/kunchenguid/axi/blob/88d998280b0f081ae6568d79ef970dafc06a24e4/packages/axi-sdk-js/README.md). JSON-default output and applying the portable kernel to APIs/tools are this repository's deliberate adaptations, not upstream claims. See [third-party notices](../THIRD_PARTY_NOTICES.md#kun-chens-axi) for the MIT attribution and license.
