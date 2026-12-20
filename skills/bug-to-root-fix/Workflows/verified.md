# Verify before review

1. Read repository CI, then run applicable affected tests, lint and delegated acceptance checks. Retain exact commands, collected counts and observed results on the exact full head.
2. Exercise the original consumer path end to end in an isolated realistic fixture against the stated pass criterion. Compare original failure to corrected output; include a sibling case from the class. Compilation or a mock alone proves no end-to-end behavior.
3. Mutation-check new prevention assertions by breaking the invariant in a disposable copy and observing the focused check fail. Fix failed checks at their producer; never hide a failure or narrow acceptance.
4. Record `verified` with `head`, paired `commands_results` and `end_to_end`, then check. Later review edits require fresh affected verification before readiness. Production verification remains a separate post-merge gate.
