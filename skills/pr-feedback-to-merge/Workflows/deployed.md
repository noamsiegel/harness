# Verify the merge-triggered deployment

1. Enter only when this merge actually triggered deployment. Follow the repository's deployment/coordination runbook and approval envelope; a separate manual deploy is not delegated by this lifecycle.
2. Watch every required run and promotion tied to the actual merge commit and intended environment. Read real health results, verify delivered behavior and a usable rollback path. A green build or staging-only run does not prove production promotion.
3. Follow recovery policy for failed delivery and obtain required approval before rollback or other gated writes. Never record passing deployment while health is unknown or failing.
4. Show actual source-linked deployment and health output as before -> after outcomes. Record `deployed` with `deployment`, `health` and `rollback`; check. Report the last proven stage, head and producer evidence, with blocked or unverified environments explicitly separate.
