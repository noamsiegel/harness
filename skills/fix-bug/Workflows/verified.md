# Verify before review

1. Read and follow [ship-change's verification policy](../../ship-change/Policy.md#local-verification) and [assertion checks](../../ship-change/Policy.md#assertions-must-detect-defects).
2. Exercise the original consumer path end to end in an isolated realistic fixture against the pass criterion; compare the original failure with the corrected output and a sibling case. Compilation or a mock alone is not this proof.
3. Record `verified` with full `head`, paired `commands_results` and `end_to_end`; check. Later head changes require fresh affected verification. Production verification remains a separate post-merge gate.
