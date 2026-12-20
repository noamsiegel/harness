# Implement the aligned change

1. Work in an isolated worktree with independent local test data. Preserve unrelated edits and obey the repository's setup and contribution rules.
2. Implement the chosen root design and its observable acceptance checks. Reuse shared code and update every directly affected caller. Keep validation, error handling, security and accessibility intact.
3. If isolated subagents are available, delegate bounded, non-overlapping slices with acceptance checks and ownership. Otherwise execute those slices inline. Read and integrate their actual changes, not only summaries.
4. Add the smallest runnable prevention test for nontrivial behavior. Keep tests deterministic and offline where possible. Do not run production writes, destructive migrations, infrastructure/auth changes or new spending without the specific approval required by the envelope.
5. Resolve implementation findings within the aligned scope. Escalate scope or product changes instead of silently narrowing the deliverable.
6. Record `implementing` with `change` pointing to the completed change and scope, then run check.
