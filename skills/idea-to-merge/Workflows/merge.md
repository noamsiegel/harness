# Merge without bypass

1. Re-read the current PR head and the repository's authoritative readiness result immediately before merging. If the head differs from the recorded merge-ready head, stop: redo review and verification, and create a fresh run if a new exact-head readiness record is needed. Never merge using stale evidence or hand-edit the recorded head.
2. Recheck actual merge effects from repository workflows. Identify any triggered deployments and their checks and rollback path. Obtain the default merge approval and any deploy approvals before a merge that triggers them, unless an applicable adapter delegates those routine actions. Always-ask classes remain gated.
3. Use `gh pr merge --squash --match-head-commit <head>` (with the repository's explicit PR target). Never use admin bypass. If squash is unavailable or the merge is refused, stop and resolve repository policy rather than substituting an unapproved method.
4. Read the resulting merge record from the PR producer and fresh target-branch source. Confirm the intended change landed, not merely that the command exited zero.
5. Record `merged` with the exact approved `head`, actual `merge_commit` and boolean `deploy_triggered`. Run check. False completes this PR lifecycle; true requires the deploy procedure. Do not infer deployment from merging or a successful build.
6. Show the actual source-linked merge record and before -> after target-branch diff when reporting the result, not only the merge command's exit status.
