---
name: ship-change
description: "Ship a scoped repository change from an isolated worktree through local CI guards, mutation-checked assertions, a scoped commit, push, review, and trunk verification. Use when preparing a change to push, addressing review feedback, opening a pull request, or checking what actually landed."
license: MIT
---

# Ship a change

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
