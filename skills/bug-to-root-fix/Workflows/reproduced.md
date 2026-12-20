# Reproduce end to end

1. Read the whole affected flow and identify each input and output producer. Establish expected behavior from the spec, source contract or approved product decision, not a guess.
2. Build a clean room: pinned revision, isolated worktree and independent data. Exercise the real consumer path with a small realistic input, not just the suspected function. Never replay writes into production without specific approval.
3. Retain exact inputs (redacted), commands, expected result and observed failure. A user-reported failure is fact; do not rerun the slow or destructive full case only to confirm it. An existing end-to-end trace or safe scaled reproduction may supply the evidence; identify its limits. If reproduction is unavailable, keep the gate open rather than fabricating a pass.
4. State the production pass criterion before editing, including target, denominator, threshold and observation window where applicable. Record `reproduced` with `reproduction`, `expected`, `observed` and `pass_criterion`, then run check.
