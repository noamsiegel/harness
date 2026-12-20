# Fix findings at their source

1. Read and follow [fix-bug's root-fix procedure](../../fix-bug/Workflows/diagnose.md#3-follow-the-why-chain), [prevention](../../fix-bug/Policy.md#root-fix-and-prevention) and [decision policy](../../fix-bug/Policy.md#safety-and-decisions). Apply settled product decisions without widening scope. If no code change is needed, retain the source evidence and reason rather than inventing a fix commit.
2. Follow [ship-change](../../ship-change/SKILL.md) through verification and one scoped push for the review round. Record `fixed` with `change` and `prevention`; check. Reply only with a commit proven present on the remote PR branch.
