# Merge without bypass

1. Read and follow [ship-change's guarded merge](../../ship-change/Workflows/ship.md#guarded-merge) before merging.
2. Record `merged` with the exact ready `head`, actual `merge_commit` and observed boolean `deploy_triggered`; check. False completes this PR lifecycle; true requires the deploy procedure. Start a fresh run if changed evidence needs a new immutable readiness record.
