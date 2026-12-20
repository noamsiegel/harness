# Obtain exact-head readiness

1. Re-enumerate review comments, unresolved threads, required CI and reviewers on the current full PR head using the repository-owned gate. Unknown provenance or missing requirements block readiness.
2. Obtain a fresh observed `ready_to_merge` result bound to that head. If no readiness tool exists, retain one explicit head-bound record of all required checks, reviews and resolved threads, with commands and results. A green subset is not readiness.
3. Record `merge-ready` with `head` and `ready_to_merge: {head, source}`; check. The checker verifies shape and equality, not live readiness or authority.
