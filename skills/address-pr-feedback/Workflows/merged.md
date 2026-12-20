# Merge and identify delivery effects

1. Read and follow [ship-change's guarded merge](../../ship-change/Workflows/ship.md#guarded-merge).
2. Record `merged` with the ready `head`, actual `merge_commit` and observed boolean `deploy_triggered`; check. Start a fresh run if changed evidence needs a new immutable readiness record. False ends this run at merged; true requires deployed. Merged never means deployed.
