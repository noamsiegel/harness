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

From this directory:

```sh
bun test lifecycle.test.ts
bun test mutation.test.ts
```

Or from the repository root: `bun test skills/idea-to-merge/Tools`.

Behavioral tests use invented evidence, temporary state and scratch Git repositories, including a linked worktree. They exercise each required evidence key, malformed input, refused transitions, explicit run selection and conditional deployment. Mutation tests compile isolated CLI copies, disable one gate or alter one result, require the targeted behavioral test to fail, then discard the copy. They never mutate the installed checker or contact PR/deploy services.
