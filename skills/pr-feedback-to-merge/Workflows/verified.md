# Verify the final fix head

1. Read repository CI and run affected tests, lint and delegated acceptance checks. Exercise the changed consumer path end to end in a clean realistic fixture; include the reviewer's reported case and prevention boundary. Retain exact commands and collected counts.
2. Mutation-check each new assertion in a disposable copy, observing the targeted check fail. Fix failed checks at their root rather than accepting a green subset. Mock-only checks do not prove external reachability or production behavior.
3. Record `verified` with the final full `head`, `commands_results` pairs and `end_to_end`; check. Any later head change needs fresh affected checks and review recovery, not stale evidence.
