# Verify the exact change

1. Read and follow [ship-change's verification policy](../../ship-change/Policy.md#local-verification) and [assertion checks](../../ship-change/Policy.md#assertions-must-detect-defects). Exercise the approved behavior end to end in an isolated realistic fixture, using real producers where safe and labelling unexercised integrations.
2. Record `verified` with full `head`, paired `commands_results` and `end_to_end`; check. Later head changes require fresh affected checks and review evidence before readiness.
