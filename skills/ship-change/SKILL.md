---
name: ship-change
description: "Ship a scoped repository change from an isolated worktree through local CI guards, mutation-checked assertions, a scoped commit, push, review, and trunk verification. Use when preparing a change to push, addressing review feedback, opening a pull request, or checking what actually landed."
license: MIT
---

# Ship a change

If local/instructions.md exists beside this file, read it before acting; it holds this installation's private rules.

Keep authorship, tested code, pushed code, and shipped behavior aligned.

## Start

1. Read [the shipping policy](Policy.md).
2. Follow [the shipping workflow](Workflows/ship.md).
3. Report [the evidence for the delivery state](Policy.md#delivery-record), not an inferred success.

## Non-negotiables

- Create or use the change's worktree before writing. Commit only your own lines and delegated contributions.
- Run the repository's local CI guards before pushing and mutation-check new assertions.
- Keep hooks enabled. Never force-push a default or protected branch.
- Verify merged behavior from a fresh trunk read, not from the checkout you edited.

## Mutation helper

Run the bundled [MutationCheck.sh](scripts/MutationCheck.sh) after a focused test passes and before committing a new assertion. It needs Bash 3.2+, Python 3.8+ for literal replacements and isolated bytecode caches, and standard Unix tools. From this skill's directory:

```sh
bash scripts/MutationCheck.sh --file /path/to/repo/lib/parse.sh \
  --replace 'limit=3' --with 'limit=0' --valid 'bash -n "{}"' \
  -- bash /path/to/repo/tests/parse.test.sh
```

Use the repository's real parser and focused test. The helper checks changed bytes, valid syntax when `--valid` is supplied, a failing mutated test, byte-identical restoration, and a passing restored test. Inspect the failure output to confirm it is the intended assertion, not setup failure. Do not claim valid syntax when that check is skipped. `--sed` accepts a portable sed expression instead of literal replacement; `--keep-output <file>` retains the full mutated test output.
