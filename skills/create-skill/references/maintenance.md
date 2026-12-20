# Maintain skills from observed use

Keep the collector and lifecycle policy with skill maintenance. Use an existing agent's feedback loop to run the review, not a second maintenance skill or daemon.

## Collect a local baseline

Requires Bun, with no dependencies, accounts or network:

```sh
bun scripts/skill-usage.ts --help
bun scripts/skill-usage.ts > /local/state/skill-usage.json
```

Run these commands from this skill's directory. Output is one JSON value, sorted by loads then name. Paths supplied as arguments are relative to the current working directory. The collector never writes state. Keep the redirected report outside Git and shared folders; skill names and derived counts can reveal private work. Never commit real transcripts or reports.

Default roots are `~/.omp/agent/sessions`, `~/.codex/sessions` and `~/.claude/projects`. Repeat `--omp-root`, `--codex-root` or `--claude-root` for additional directories or individual JSONL files. Each flag replaces that harness's default, including its environment override (`SKILL_USAGE_OMP_ROOT`, `SKILL_USAGE_CODEX_ROOT`, `SKILL_USAGE_CLAUDE_ROOT`). Symlinked files and directories beneath a log root are not followed. Use explicit roots for linked archives.

Repeat `--skills` to inventory parents of skill folders, including unused skills. The default is the bundled skills parent. `--safety-file` accepts a local JSON array of exempt names. Alternatively put `safety: "true"` under the skill's `metadata` frontmatter map. The owner must classify low-frequency verification, closeout and root-cause safeguards before enabling retirement review; the tool does not guess from popularity or a name.

The default derived-observation retention is 180 days, controlled by `--retention-days`. Older loads and intervention counts are excluded, not persisted. `lastUsed` is unknown outside this window. Coverage endpoints still describe the full scanned logs. A runner that saves reports must delete its derived reports and evidence indexes after 180 days by default; this tool does not delete source logs or files it did not create. `--now` fixes the end date for reproducible comparisons.

Exit 0 means the scan completed, not that coverage is complete. Exit 1 retains JSON but reports unreadable roots/files, malformed rows or undated messages. Exit 2 rejects invalid arguments or configuration without a success payload. Diagnostic text never includes transcript contents. Inspect per-harness `errors` and `undatedRows` before comparing counts. An unsupported producer format can cause missed loads; absence is not proof of non-use.

## What counts

- **OMP:** pair an assistant `read` call for a top-level skill URI with its nonempty, non-error tool result. Count successful loads, not requests or execution-start notifications. A skill reference read is not a fresh load. Deduplicate repeated results by call ID and skip inherited messages dated before the session header. Namespaced skill URIs require a matching inventory name. Nested parallel reads are reported as coverage gaps rather than trusting the wrapper's overall success. More complex lineage without original dates remains unverified.
- **Codex:** support completed `CommandExecution` events and paired `function_call` / `function_call_output` records. A literal `cat`, `head`, `tail`, `sed` or `bat` read of a skill's `SKILL.md` requires exit 0 and matching `name` frontmatter in output. This avoids treating a compound command's final successful statement as proof that an earlier read succeeded. Paired `read` / `read_file` results require nonempty, non-error output. Quoted paths work; shell aliases, substitutions, generated commands, truncated output without frontmatter and arbitrary programming-language reads are not interpreted. The `<skills_instructions>` catalog block, a path mention, a developer catalog and `echo` are not loads.
- **Claude Code:** count assistant `Skill` `tool_use` invocations by ID and `input.skill`. This detector is based on the documented envelope and synthetic fixtures; it has not been verified against a real invocation log. It does not claim successful body injection or instruction following. Schema descriptions and meta user rows are not loads.

The known envelopes were inspected in local OMP and Codex session logs. Claude's local envelope was inspected, but no real `Skill` invocation was found. Keep that limitation in exported JSON until verified. Distinct sessions use the producer's session ID when available, otherwise the local log file; totals sum harness-specific sessions. Overlapping roots deduplicate file paths and known session IDs. Do not combine copied logs from multiple machines without checking lineage; copied events under new identities can still double-count. No actor, bot, revision or causal attribution is inferred from a folder name.

## Outcome signal: fewer human interventions

Prioritize fewer human interventions while preserving correctness and safety. For each loaded skill, count subsequent user turns in that session with these explainable lexical hints:

- **Correction:** starts with `No`, `Wrong`, `Incorrect`, `That's wrong/not`, `That is wrong/not`, `You missed/forgot/didn't`, or `I meant/said`.
- **Repeat:** contains `try again`, `once again`, `I already asked/said`, `as I said/asked`, or `repeat that`; or exactly repeats the preceding normalized human turn of at least 20 characters.
- **Approval:** starts with `Yes`, `Approved`, `Approve`, `Go ahead`, `Proceed`, `Looks good`, or `LGTM`.

A turn can match several categories; `total` counts it once. Remove catalog and system-reminder blocks, skip meta turns and recognizable peer/system messages. These are heuristics, not an author-authentication boundary: host-injected user messages may still look human. False positives and false negatives remain possible, including terse acknowledgements and corrections that use other wording. Required approvals are not failures and must never be removed to improve the metric. Compare categories separately and review representative evidence locally.

Count a `Friction:` line in an assistant message only for exact skill-name tokens it names, not substrings or `Friction: none`. Attribute it to inventoried or already-loaded skills; generic friction remains unattributed. Do not copy raw friction text into a report. All intervention attribution is session co-occurrence after loading, not proof that a skill caused the turn. Missing outcomes remain unknown, not success.

## Weekly loop and authority

1. Read the previous local snapshot, its acceptance checks and the current report. Record configured log roots, observed endpoints, gaps and owner attestations locally. Check the previous change's outcomes before selecting another change.
2. Rank reproducible failures and recurring friction first. With quality unchanged, prefer fewer corrective/repeated turns, then fewer necessary approval turns through better batching, without weakening a gate. Raw load popularity is secondary.
3. **Refine** after one reproducible failure or two independent failures. Separate tasks provide independent evidence; repeated messages, copied logs and parent/child restatements do not. Turn the demonstrated failure into a failing eval, fix its root and run the affected skill's evals, negative triggers and neighboring cases. Refinements ship automatically once those evals pass, within the runner's pre-authorized scope and publication permissions. This policy does not waive host approval for safety, permissions, destructive effects, external contact or production.
4. **Merge** only with owner approval, and only after the union of both original skills' evals passes on the merged skill. Similar names or overlapping vocabulary only nominate a candidate. Preserve both trigger boundaries, migrate known callers/references and remove the obsolete entry only after approval.
5. **Retirement review** requires zero loads during the preceding 90 days and full collection coverage of that entire window across every configured harness. A flag requests owner review, never deletion. The owner confirms the configured roots cover every harness in use and the skill was available over the window. Safety-exempt skills are never flagged for low use. Retirement itself requires owner approval and checking replacements, declared dependencies and cross-references.
6. **Lesson to rule:** the same lesson seen twice becomes a proposed rule. Preserve two evidence references and ask the owner to approve the rule; recurrence is not authority to install it.
7. Keep one bounded change per cycle, its observed eval results and prior revision locally. Roll back on a failed safety/acceptance case or a measured regression. Retain derived local counts for 180 days by default.

### Full coverage is an attestation, not two endpoints

Old and new log timestamps cannot prove that files were not deleted or collection stayed enabled on quiet days. The collector therefore never infers full coverage from them. An owner-maintained local file supplies intervals after checking collection, archives, machines and all harnesses in use:

```json
{
  "omp": {"from": "2026-01-01T00:00:00Z", "through": "2026-12-20T12:00:00Z", "complete": true},
  "codex": {"from": "2026-01-01T00:00:00Z", "through": "2026-12-20T12:00:00Z", "complete": true},
  "claude": {"from": "2026-01-01T00:00:00Z", "through": "2026-12-20T12:00:00Z", "complete": true}
}
```

Pass it with `--coverage`. Each configured harness needs a complete interval from at least 90 days before `--now` through `--now`, with no observed parse/read gaps. Quiet intervals are allowed when attested. Retention shorter than 90 days blocks flags. Without that evidence, report counts and missing coverage, but do not recommend retirement based on use.
