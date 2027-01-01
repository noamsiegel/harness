# Runbook checker

Run `bun /path/to/address-pr-feedback/Tools/runbook.ts --help` from the target worktree. Bun and Git are the only dependencies. Read the [stage/authority contract](../SKILL.md) and [definition](../runbook.json) before advancing. State records claims, not external success or approvals; `check` exits 1 until complete.

The vendored checker and its adjacent definition work without any sibling skill. Keep its run ID and absolute state path. `--state PATH` is for isolated checks; inspect abandoned locks and preserve original state rather than hand-editing history.

When work ends without required proof, run `end --run RUN_ID --unverified --reason "Why proof is missing"`. Status shows `ended, not verified`; `check` still exits 1. The end cannot be rewritten or advanced. Start a new run to resume work. Copy all run records outside the Git admin directory before removing a worktree; `--state SAVED_PATH` reads the preserved records.

From the source repository: `bun test shared skills/address-pr-feedback/Tools` and `bun scripts/check.ts`. Edit `shared/runbook.ts`, then `bun scripts/sync-runbook.ts`; byte drift is rejected. Tests use invented local evidence, never live PR/deploy operations.
