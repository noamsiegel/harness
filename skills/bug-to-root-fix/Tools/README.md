# Lifecycle checker

Requires Bun and Git, without a package install or network dependency. Run `bun /path/to/bug-to-root-fix/Tools/lifecycle.ts --help` from the target worktree. Read the [stage and authority contract](../SKILL.md) before starting or advancing.

This byte-identical vendored copy reads [its own definition](../lifecycle.json), so standalone installs need no sibling skill. The checker validates local claims, not external success or approvals. Keep the printed run ID and state path. `check` exits 1 until complete. `--state PATH` is available for isolated checks; preserve state and inspect any abandoned lock rather than editing history.

From the source repository run `bun test shared skills/bug-to-root-fix/Tools` and `bun scripts/check.ts`. Maintainers edit `shared/lifecycle.ts`, then run `bun scripts/sync-lifecycle.ts`; the repository check rejects drift. Tests use invented local evidence only.
