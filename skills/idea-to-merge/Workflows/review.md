# Open and shepherd the PR

1. Reload the current repository's `AGENTS.md`, app-specific `.agents/skills/*` and PR/merge skill, such as `shepherd-pr`. Follow its comment inventory, exact-head checks, required reviews and readiness contract. Never implement a second detector beside a repository-owned gate.
2. Confirm opening the PR is authorized by the active envelope; the default requires explicit approval. Open the scoped PR with the approved intent and measured verification. Record `reviewing` with `pr_url` and run check.
3. Handle routine technical review fixes inside the approved scope. Ask about product, scope and disagreement. Messages addressed to people still require approval, even when the code fix is routine.
4. After each head change, repeat affected verification and the repository's review process. Reconcile unanswered threads, approvals and blockers on the actual current head. Do not reuse a readiness receipt for a previous head.
5. Obtain the repository gate's observed `ready_to_merge` result for the exact full head. Record `merge-ready` with `head` and `ready_to_merge: {head, source}`, then run check. Read the producer output before recording it; the checker only validates the claim's shape.
6. If the repository has no readiness tool, explicitly record the commands and results for its required checks, reviews and thread resolution in one readiness record bound to the head. Missing or unknown requirements block readiness; a green subset is not permission to invent a pass.
