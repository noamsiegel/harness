# Watch the triggered deployment

1. Enter only when the actual merge triggers a deployment. Manual unrelated deployments keep their own workflow and approvals; do not start one just to fill this stage.
2. Follow the repository/app deploy skill and coordination rules. Confirm the triggered run belongs to this merge commit and intended environment. Default authority requires approval before deployment, including approval before a merge with automatic deployment effects; an adapter may delegate routine triggered deployments only within its envelope.
3. Watch every required triggered deployment and promotion through its actual producer to green. Read its health-check results, verify the delivered change in the intended environment, and retain the usable rollback path. A green build or staging-only check does not prove production promotion.
4. On failure, report the exact failed producer and follow the repo's recovery procedure. Obtain any required approval before rollback or other gated writes. Never mark deployed while health is unknown or failing.
5. Record `deployed` with `deployment` (run, merge commit and environment), `health` (checks and observed results) and `rollback` (verified path), then run check. Report merged and deployed separately, including any environments not verified.
6. Show source-linked actual deployment/health output and before -> after outcomes in the final report; keep merged and deployed evidence separate.
