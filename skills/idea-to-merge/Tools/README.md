# Lifecycle checker

Requires Bun and Git; no package install or network access. From the target worktree:

```sh
bun /path/to/idea-to-merge/Tools/lifecycle.ts --help
bun /path/to/idea-to-merge/Tools/lifecycle.ts start --title "Build request"
bun /path/to/idea-to-merge/Tools/lifecycle.ts status --run RUN_ID
bun /path/to/idea-to-merge/Tools/lifecycle.ts advance grill --run RUN_ID --evidence '{"open_questions":[]}'
bun /path/to/idea-to-merge/Tools/lifecycle.ts check --run RUN_ID
```

Use the run ID printed by start. Check intentionally exits 1 until the last required gate is complete, with missing evidence in JSON stdout. Read the [skill's stage table and evidence contract](../SKILL.md#stages) before advancing. A state record is not authorization or proof that an external action succeeded.

State stays inside the current worktree's Git directory. `--state PATH` replaces Git discovery for isolated exercises and tests; it cannot be combined with `--run`. Start refuses existing state files. Transitions serialize through an exclusive adjacent lock and replace state atomically. An interrupted writer can leave a lock: inspect its owner and state before manually removing an abandoned lock. Preserve the original state when investigating corruption; never edit it to claim a passed gate.

## Checks

From the repository root:

```sh
bun test shared skills/idea-to-merge/Tools
bun scripts/sync-lifecycle.ts
bun scripts/check.ts
```

The checker is vendored byte-identically from `shared/lifecycle.ts` and reads this skill's `lifecycle.json`; standalone installs need no sibling skill. Edit the shared source, then sync; the repository check rejects drift or invalid definitions. Shared behavioral and mutation tests exercise required evidence, refused transitions, locking, linked worktrees and conditional deployment. The local smoke test exercises the installed copy with its own definition. All tests use invented local evidence, never PR/deploy services.
