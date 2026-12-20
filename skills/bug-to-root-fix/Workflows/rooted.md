# Find the broken invariant

Before editing, record each answer with its original producer and decisive evidence:

- **Root:** trace symptom through the why-chain to the broken invariant. Name today's enforcing component and why it fails. Enumerate every affected caller before choosing the shared fix.
- **Why now:** identify the change in deploy, data, volume, vendor or consumer and its timestamp or revision. A nearby change is not proof of cause; seek disconfirming evidence.
- **Class and blast radius:** enumerate sibling callers, types and platforms. Query production read-only for the affected count and denominator, retaining exact query, target, observed result and time. One reported example is not the class count. If production does not exist for this target, cite the repository/runtime evidence for that inapplicability; unavailable access is not zero and blocks a production claim.
- **Why not caught:** read the actual test, eval, alert or constraint before identifying its gap. Name the missing invariant and the future failure signal.
- **Deliberate?:** read the choosing PR, spec or ADR and look for data that would disprove the proposed correction. If the decision cannot be found, record the bounded search and uncertainty, not an invented rationale. Resolve product uncertainty with the user before changing behavior.
- **Design and fix-option decisions:** run the 6-month drill: open with Root (invariant, current enforcement, why it fails), tag each option [root fix]/[mitigation], give each a 6-month regret line, and recommend the simplest long-term root fix unless a named cost blocks it.

Write these in the ticket, PR or report. Unknown facts stay explicit with their next evidence source; an unproven root keeps this gate open. Read repository review/deploy instructions and probe external dependencies read-only before relying on them. Record `rooted` with `root`, `why_now`, `class_blast_radius`, `prod_count`, `why_not_caught`, `deliberate` and `repo_guidance`, then check.
