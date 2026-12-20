# Find the broken invariant

1. Read [diagnose-bug's evidence policy](../../diagnose-bug/Policy.md#evidence), then follow its workflow from [the why-chain](../../diagnose-bug/Workflows/diagnose.md#3-follow-the-why-chain) through intent and escape analysis. Apply its [root-design decision policy](../../diagnose-bug/Policy.md#safety-and-decisions) before choosing a fix.
2. Record `rooted` with source-linked `root`, `why_now`, `class_blast_radius`, `prod_count`, `why_not_caught`, `deliberate` and `repo_guidance`; check. Unknown facts need their next producer; an unproven root keeps this gate open. For a target without production, cite the actual runtime scope rather than inventing a count.
