# Open and shepherd the PR

1. Read [ship-change's repository review contract](../../ship-change/Workflows/ship.md#8-follow-repository-review-and-deployment-gates). Open the scoped PR only under the active authority envelope, with the approved intent and measured verification; record `reviewing` with `pr_url` and check.
2. Apply the review owner's [inventory](../../address-pr-feedback/Workflows/inventoried.md), [classification](../../address-pr-feedback/Workflows/classified.md), [fix](../../address-pr-feedback/Workflows/fixed.md), [reply](../../address-pr-feedback/Workflows/replied.md) and [re-review](../../address-pr-feedback/Workflows/reviewing.md) procedures. Use their procedures, not a second lifecycle run or its stage names.
3. Apply [exact-head readiness](../../ship-change/Workflows/ship.md#exact-head-readiness). Record `merge-ready` with `head` and `ready_to_merge: {head, source}`; check.
