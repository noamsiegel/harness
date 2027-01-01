# Runbook checker

Requires Bun and Git, without a package install or network dependency. Run `bun /path/to/fix-bug/Tools/runbook.ts --help` from the target worktree. Read the [stage and authority contract](../SKILL.md) before starting or advancing.

This byte-identical vendored copy reads [its own definition](../runbook.json), so standalone installs need no sibling skill. The checker validates local claims, not external success or approvals. Keep the printed run ID and state path. `check` exits 1 until complete. `--state PATH` is available for isolated checks; preserve state and inspect any abandoned lock rather than editing history.

When work ends without required proof, run `end --run RUN_ID --unverified --reason "Why proof is missing"`. Status shows `ended, not verified`; `check` still exits 1. The end cannot be rewritten or advanced. Start a new run to resume work. Copy all run records outside the Git admin directory before removing a worktree; `--state SAVED_PATH` reads the preserved records.

From the source repository run `bun test shared skills/fix-bug/Tools` and `bun scripts/check.ts`. Maintainers edit `shared/runbook.ts`, then run `bun scripts/sync-runbook.ts`; the repository check rejects drift. Tests use invented local evidence only.
