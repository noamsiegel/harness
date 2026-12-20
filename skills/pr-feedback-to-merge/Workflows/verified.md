# Verify the final fix head

1. Read and follow [ship-change's verification policy](../../ship-change/Policy.md#local-verification) and [assertion checks](../../ship-change/Policy.md#assertions-must-detect-defects). Exercise the changed consumer path end to end in an isolated realistic fixture, including the reported case and prevention boundary; mock-only checks do not prove live reachability or production behavior.
2. Record `verified` with final full `head`, paired `commands_results` and `end_to_end`; check. Later head changes require fresh affected checks and review recovery.
