# Runbook checker

Requires Bun and Git; no package install or network access. From the target worktree:

```sh
bun /path/to/build-feature/Tools/runbook.ts --help
bun /path/to/build-feature/Tools/runbook.ts start --title "Build request"
bun /path/to/build-feature/Tools/runbook.ts status --run RUN_ID
bun /path/to/build-feature/Tools/runbook.ts advance grill --run RUN_ID --evidence '{"open_questions":[]}'
bun /path/to/build-feature/Tools/runbook.ts check --run RUN_ID
```

Use the run ID printed by start. Check intentionally exits 1 until the last required gate is complete, with missing evidence in JSON stdout. Read the [skill's stage table and evidence contract](../SKILL.md#stages) before advancing. A state record is not authorization or proof that an external action succeeded.

State stays inside the current worktree's Git directory. `--state PATH` replaces Git discovery for isolated exercises and tests; it cannot be combined with `--run`. Start refuses existing state files. Transitions serialize through an exclusive adjacent lock and replace state atomically. An interrupted writer can leave a lock: inspect its owner and state before manually removing an abandoned lock. Preserve the original state when investigating corruption; never edit it to claim a passed gate.

If required proof is unavailable and work must stop, use `end --run RUN_ID --unverified --reason "Why proof is missing"`. This records `ended, not verified` without adding stages or passing `check`. An end is immutable; resume work in a new run. Before removing a worktree, copy every run record outside its Git admin directory and retain the resulting paths. Use `--state SAVED_PATH` to inspect an archived run.

## Checks

From the repository root:

```sh
bun test shared skills/build-feature/Tools
bun scripts/sync-runbook.ts
bun scripts/check.ts
```

The checker is vendored byte-identically from `shared/runbook.ts` and reads this skill's `runbook.json`; standalone installs need no sibling skill. Edit the shared source, then sync; the repository check rejects drift or invalid definitions. Shared behavioral and mutation tests exercise required evidence, refused transitions, locking, linked worktrees and conditional deployment. The local smoke test exercises the installed copy with its own definition. All tests use invented local evidence, never PR/deploy services.
