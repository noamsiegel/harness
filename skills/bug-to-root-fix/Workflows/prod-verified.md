# Measure the production outcome

1. Follow [ship-change's deployment verification](../../ship-change/Workflows/ship.md#deployment-verification) and [diagnose-bug's measured completion](../../diagnose-bug/Policy.md#completion), then [close the feedback loop](../../diagnose-bug/Workflows/diagnose.md#8-measure-the-result-and-close-the-loop).
2. Retain the exact query/command, denominator, target, observed result, time/window and guard failure signal for the original production criterion. If no deployment is needed, prove how this exact change reaches its actual runtime. If production does not exist, cite the runtime scope and measure there; missing access or an undeployed fix is blocked, not inapplicable.
3. A missed criterion keeps this gate open. Preserve this failed run and start a new run for the revised root fix rather than rewriting history.
4. Record `prod-verified` only after passing, with `deployment`, `health`, `rollback`, `pass_criterion`, `measurement` and `prevention`; check. Report the owner's Root / Fixed / Prevention / Verified record with actual source-linked measurements and before -> after results.
