# Read-gate host integration

The [progressive-disclosure contract](../../skills/create-skill/references/disclosure.md) owns declaration syntax, delivery requirements and coverage limits. These adapters enforce delivery, never approval.

## OMP

The root `package.json` declares `omp.extensions: ["./hooks/read-gate/omp.ts"]`, so installing the `harness` marketplace bundle loads the extension on the next session startup. Adding an extension requires restarting the session, not merely reloading skills.

Successful complete `read` results for `skill://<name>/<file>`, `rule://<name>` and plain paths qualify only when producer metadata resolves the actual file. Metadata uses `details.resolvedPath` or a path-valued `details.meta.source`. An excerpt or truncated result never qualifies. Use the host's full raw-read selector when its preview is incomplete; in OMP, a block for a file whose last read arrived cut names `<path>:raw`.
Host secret placeholders count as delivered content only when their HMAC base and case hint authenticate the exact source substring using OMP's existing private placeholder key; labels must follow the host's sanitized friendly-name format, and all surrounding text stays exact.
Redacted producer paths qualify only when authenticated substitutions match exactly one known requirement or active private-instructions path and its current complete body; missing or invalid keys, unsupported token schemes and rejected deliveries are logged without a receipt or poisoning later reads.
An existing literal path always identifies its own file, but a replayed authentic path token remains indistinguishable from fresh host redaction if the literal file disappears before receipt verification.

Native slash skill loads qualify through the host's `skill-prompt` custom message with its trusted `details.path` and delivered content. A user-written message cannot supply that provenance.

A blocked call made by a background `bash` or `eval` job stays blocked, and the extension also sends the session one `read-gate` message per job and file version, which starts a turn if the session is idle. It names the job, the blocked tool and the files to read, so the agent can re-read them and relaunch the job; a call whose enclosing `bash` or `eval` is still waiting gets only the block.

An installation can pass `runningReads`, a function that names actions which cannot change or send anything. A `bash` or `eval` job already running may finish those actions under the rules it started with: a later edit or compaction does not block them, provided the session's receipts were current when the job started. The session gets one `read-gate` message per job and edited file at the job's next such call. Requirements unread or out of date at launch, new calls and every other action stay blocked. The log lists these requirements under `carried`, and the metrics reader does not count those decisions as receipt compliant. Without `runningReads`, nothing is exempt.

The extension discovers the plugin's skill/rule roots, installed user and project roots, and host-resolved skill directories. An installation with additional roots can call the exported extension factory with `roots`, `home`, `stateDir` and an explicit `placeholderKeyPath` option. Otherwise the extension uses the host's own key-path resolver; it never creates or replaces a placeholder key. A private harness can import the installed public extension rather than maintaining a fork.
Wrapper extensions must resolve the key path through their own host entrypoint and pass `placeholderKeyPath`, because OMP does not resolve host-only module imports inside nested filesystem modules.

## Claude Code and Codex

`hooks/hooks.json` launches `command.ts` through Bun for tool and context-lifecycle hooks. Both hosts need Bun on PATH. Claude Code supplies `CLAUDE_PLUGIN_ROOT`; Codex also supplies its trusted `PLUGIN_ROOT`. Codex installations must approve the hooks in the host's hook-review UI.

Claude Code receipts use complete `Read` results and isolate `agent_id` when present. Codex receipts use complete exact `cat <path>` results, never pipelines, substitutions or searches. Complete current-file body matching proves delivery; an explicit error or nonzero exit status rejects the result. Codex tool hooks currently lack `agent_id`, so decisions use session-shared receipts and log `scope: "session"`, separately from agent-isolated coverage. Equivalent isolation needs upstream `agent_id` on tool hooks.

Defaults scan user and project skill/rule roots under `.agents`, `.claude`, `.codex` and `.omp/agent`, plus the plugin's own roots. State goes under the host's plugin data directory when supplied, otherwise its XDG state directory. OMP uses the XDG `omp/read-gate` directory. Decisions append to `decisions.jsonl`; `bun hooks/read-gate/metrics.ts <file>` reports receipt compliance, first-attempt readiness and blocks per gate, separated by scope.

The Claude Code and Codex adapters are tested against the documented payload contracts, not live host execution. OMP's real extension loader, runner, read tool and native skill-message builder are exercised in a disposable profile without a model.

Sources: [Claude Code hooks](https://code.claude.com/docs/en/hooks), [Codex hooks](https://learn.chatgpt.com/docs/hooks.md).
