# Fix findings at their source

1. Enumerate callers and the shared broken invariant before editing. Read the choosing spec/PR and seek disconfirming evidence; reviewer feedback is not proof that current behavior is accidental.
2. Implement the shared root correction in an isolated worktree with independent data. Apply the settled product decisions without widening scope, preserve validation/security/error handling, and update all affected callers and assertions.
3. At the design step and any fix-option decision, run the 6-month drill: Root paragraph (invariant, today's enforcement, why it fails), [root fix]/[mitigation] tags, a 6-month regret line per option, and recommend the simplest long-term root fix unless a named cost blocks it.
4. Add the smallest prevention test or invariant for the consumer-visible defect and mutation-check it. Read delegated changes against explicit acceptance checks. If no code change is needed, retain the source evidence and reason; never invent a fix commit.
5. Collect the scoped fixes, run affected repository guards and push verified changes once per review round. Respect the repository's push rules. Record `fixed` with `change` and `prevention`; check. Reply only with a commit proven present on the remote PR branch.
