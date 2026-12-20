# Merge and identify delivery effects

1. Immediately before merging, read the authoritative PR head and run the repository readiness gate again. Merge only its exact ready head. If it changed after the recorded gate, redo verification/review and start a fresh run when needed for a new immutable readiness record; never hand-edit history.
2. Read merge-triggered workflows and deployment runbooks. Name target environments, checks, rollback and the actor for every step. Obtain explicit merge and deployment approvals unless the active adapter delegates these routine actions. Production writes, infrastructure/auth changes, spending and other always-ask classes remain gated even behind a merge.
3. Use `gh pr merge <PR> --squash --match-head-commit <head>` without admin bypass. A refused merge or unavailable squash policy blocks this procedure; do not silently substitute another method.
4. Read the PR's actual merge record and fresh target-branch source to prove the intended change landed. Record `merged` with the ready `head`, actual `merge_commit` and observed boolean `deploy_triggered`; check. Even false does not finish a bug run: production verification is mandatory.
