# Separate technical work from user decisions

1. Classify every inventory item as routine technical, product/scope, or disagreement. Read cited source and requirements before treating a suggestion as correct. Include advisory bot findings; decline only with evidence and any required user decision.
2. Fix routine technical issues inside scope without asking whether to patch them. Batch all product/scope/disagreement items into one decision request with original comments, source-linked before -> after evidence, real alternatives and a recommendation. Silence, peer answers and a parked ask are not author approval.
3. For every decision with two or more fix/design options, run the 6-month drill: open with Root (invariant, current enforcement, why it fails), tag each [root fix]/[mitigation], give each a 6-month regret line, and recommend the simplest long-term root fix unless a named cost blocks it.
4. Keep unrelated reversible technical work moving while a decision waits, but keep this gate incomplete until all user decisions are settled. Host and repository rules for human-review acknowledgement remain mandatory; a personal adapter never clears a repository pause.
5. Record `classified` with source-linked `technical`, `product_scope`, `disagreement`, `decisions` and `open_decisions: []`; check. Empty categories require the observed inventory evidence, not fabricated comments.
