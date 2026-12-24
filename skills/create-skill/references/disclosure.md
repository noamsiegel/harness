# Progressive disclosure contract

## Ownership and reading order

Load the smallest context sufficient for the next action. Give every durable fact one owner file: the file maintained when that fact changes. Other entry points link to it; workflows supply order rather than competing policy copies. Generated representations name their source and have a drift check.

Start with the skill entry point and its non-negotiables, then the relevant policy section and one matching workflow, if present. Read the affected files and command help before implementation source; read tool source when changing or diagnosing that tool. Load examples and further references only when the task needs them. A one-page procedure needs no separate policy or workflow files.

Keep references one level from the entry point where practical. Link directly to the relevant heading, using stable symbols rather than line numbers. Readers may enter anywhere, so give each reference enough local context and a route back. For reader-facing codebase documentation, use the [documentation policy](../../improve-codebase-documentation/Policy.md#progressive-disclosure) rather than copying its documentation-layer design here.

Safety constraints must be visible before the action they guard. Identity, secrets, approval, production writes and data-loss risks are never optional reading. A read receipt establishes delivery of content, not understanding, obedience or approval.

A delegated brief names the exact target files, relevant owner references, current step and observable acceptance check. Do not send unrelated workflows, a whole directory, a full diff or tool source when a bounded excerpt answers the task. Decide who runs checks in the brief; do not make workers rediscover the policy.

## Skill dependencies

A skill with links into sibling skills declares the installed dependencies in string-valued Agent Skills metadata:

```yaml
metadata:
  requires-skills: "create-skill improve-codebase-documentation"
```

Names are space-separated. Every linked sibling skill must exist and be listed. An installer installs the dependency closure; a link alone never installs a skill. Keep supporting files inside their owning skill unless they genuinely belong to a declared dependency.

In this library, `bun scripts/check.ts --write` regenerates each marketplace entry's transitive skill dependency list.

## Installation-specific additions

A private repository may keep `instructions.md` and supporting files in an installer-configured add-on directory, for example `skills/local/<public-skill-name>/`. The installer composes one installed directory containing the unchanged public files and that private directory as `local/`. Private additions do not replace public files, create a second skill name or duplicate portable facts. Every harness sees the same composition.

The standard sentence in public `SKILL.md` files is:

> If local/instructions.md exists beside this file, read it before acting; it holds this installation's private rules.

`local/` is an optional documented path, not a broken link when absent. Once the entry point is delivered, side-effecting actions require a complete read of the installed `local/instructions.md`, when present. Private instructions can add restrictions but never grant approval or weaken the public safety floor.

## Required-read gates

A skill or rule directory can contain `gates.json`. A rules root can also contain `gates/*.json`. Requirements resolve relative to the declaration's directory. Triggers are discovered independently of whether the parent skill was read:

```json
{
  "requires": ["references/safety.md"],
  "before": [{"tool": "bash", "command": "deploy\\b"}]
}
```

`tool` is a case-insensitive glob over the host tool name (`*` matches any sequence). Optional `path` is a glob against an absolute action path or its cwd-relative form. Optional `command` is a JavaScript regular expression over the shell command, or the serialized arguments for structured tools. A trigger's fields are ANDed; triggers are ORed. An empty requirements or triggers list is invalid. Use narrow concrete actions rather than gating all context acquisition. Requirements must stay inside the configured trusted root after symlink resolution.

The trusted adapter records only successful, complete document delivery, keyed by canonical resolved path, current content hash, session, agent and context epoch. Failed reads, excerpts, truncated output, declaration-only previews, searches and glob hits do not qualify. A full `:raw` read is useful when a host's default preview is incomplete. File changes and compaction invalidate receipts. Compaction, clearing and restarts also forget which skills were opened, so a skill's private note is required again only once that skill is reopened. This also blocks commands of background jobs already running; in OMP the session is then woken once per job and file version to re-read and relaunch the job. OMP and Claude Code isolate parent and child receipts. Native skill loads count only when a trusted host event supplies the actual body and resolved skill path, not from a user-written origin marker.

Before a matching action, the gate denies it until all required files have current receipts and names the exact paths to read. Invalid requirements deny that declaration's matched actions, not unrelated actions. If syntax damage destroys its trigger, the adapter cannot know the intended action: it refuses side effects until the declaration is repaired rather than silently disabling enforcement. Hook and state-storage errors deny, never approve. Readiness does not bypass any host permission prompt.

## Coverage and measurement

The bundled engine and adapters live in `hooks/read-gate/` in the library repository. OMP uses its extension events. Claude Code and Codex use the plugin's `hooks/hooks.json`; both need Bun on PATH. Follow the current [Claude Code hook contract](https://code.claude.com/docs/en/hooks) and [Codex hook contract](https://learn.chatgpt.com/docs/hooks.md). Codex hooks must be trusted through the host's hook-review UI. Covered actions are only those delivered to these hooks, not arbitrary external activity or already-running shell sessions.

Codex's documented tool-hook payload lacks an agent identifier and uses the parent's `session_id` in subagents. Its receipts are therefore session-scoped, explicitly labelled `scope: "session"` in decision logs and reported separately by the metrics reader. They do not prove per-agent reading. The upstream capability needed for equivalent isolation is `agent_id` on `PreToolUse` and `PostToolUse`. Claude Code and Codex adapters are payload-tested; live enforcement depends on the installed host version and hook trust.

Claude Code records full `Read` results. Codex records complete exact `cat <path>` output, never pipelines, searches or excerpts. Its proof is `body-match`: the complete current file body was returned to the model. An explicit error or nonzero exit status rejects the receipt; opaque shell output proves delivery, not shell success. OMP resolves the harness's skill or rule URI (OMP uses its own URI scheme) and ordinary file reads from producer result metadata. Native slash skill loads use trusted host messages and their resolved skill paths; a user-written lookalike does not qualify. See `hooks/read-gate/README.md` in the library repository for exact host syntax and wiring.

The engine appends `decisions.jsonl` under the harness state directory's `read-gate/`, with scope, proof method, gate, action name and requirement snapshot, decision and missing paths. It never logs command arguments or document contents. Run `bun hooks/read-gate/metrics.ts <decisions.jsonl>` for receipt compliance among permitted decisions, first-attempt readiness by gate and action, and block counts per gate. These measure gate decisions, not proof that an allowed action executed or that the agent followed the text.
