# Verify the exact change

1. Read repository CI and run its applicable local guards, affected tests and lint. Include every delegated acceptance check. Count collected tests; a zero exit with no collected checks proves nothing.
2. Exercise the approved behavior end to end against an isolated realistic fixture. Use real producers where safe; label unexercised external integrations. A mock, compilation or structural check is not an end-to-end proof.
3. Mutation-check each new assertion: break the behavior it should catch in a disposable copy, observe the focused check fail, then discard the mutant. Fix untested boundaries rather than weakening the gate.
4. Resolve failures at their source. Re-run the affected checks on the final committed head, retain exact commands and observed results, and confirm the worktree matches that head.
5. Record `verified` with the full `head`, paired `commands_results` and `end_to_end` evidence, then run check. A proposed command or unchecked worker summary is not evidence. Later review edits invalidate the old verification; repeat these checks and retain fresh results in the repo's review record before readiness.
