# Lifecycle checker

Run `bun /path/to/pr-feedback-to-merge/Tools/lifecycle.ts --help` from the target worktree. Bun and Git are the only dependencies. Read the [stage/authority contract](../SKILL.md) and [definition](../lifecycle.json) before advancing. State records claims, not external success or approvals; `check` exits 1 until complete.

The vendored checker and its adjacent definition work without any sibling skill. Keep its run ID and absolute state path. `--state PATH` is for isolated checks; inspect abandoned locks and preserve original state rather than hand-editing history.

From the source repository: `bun test shared skills/pr-feedback-to-merge/Tools` and `bun scripts/check.ts`. Edit `shared/lifecycle.ts`, then `bun scripts/sync-lifecycle.ts`; byte drift is rejected. Tests use invented local evidence, never live PR/deploy operations.
