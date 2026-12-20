# Reproduce end to end

1. Read and follow [diagnose-bug's feedback loop and clean reproduction](../../diagnose-bug/Workflows/diagnose.md#1-build-the-feedback-loop-first).
2. Exercise the real consumer path with a small realistic input. Retain redacted inputs, exact commands, expected result, observed failure and the production pass criterion (target, denominator, threshold and observation window where applicable).
3. Record `reproduced` with `reproduction`, `expected`, `observed` and `pass_criterion`; check. An unavailable reproduction keeps the gate open; do not fabricate a pass.
