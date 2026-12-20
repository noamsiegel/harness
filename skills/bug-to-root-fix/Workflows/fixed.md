# Fix the class and its detection

1. Fix the shared broken invariant by default. Reuse existing modules and update every directly affected caller. Preserve trust-boundary validation, security, error handling and accessibility.
2. A mitigation is permitted only for an urgent blocking symptom. Label it, name and start the root fix alongside it, and keep this stage incomplete until the root fix plus prevention is implemented. A second incident in the subsystem requires a subsystem root design, not another patch.
3. Add the smallest deterministic test, constraint or alert that makes the class impossible or loud, with an observable failure signal. Demonstrate the reproduction fails without the fix and passes with it. Mutation-check each new assertion in a disposable copy.
4. Use isolated worktrees and independent data. On a failed experiment discard the dirty room, retain why it failed in the issue, and restart pinned and clean. Delegate bounded slices only with ownership and runnable acceptance checks; execute inline if isolated workers are unavailable.
5. At design and any fix-option decision, run the 6-month drill: Root paragraph (invariant, today's enforcement, why it fails), [root fix]/[mitigation] tags and a 6-month regret line per option; recommend the simplest long-term root fix unless a named cost blocks it. Ask only for a genuine tradeoff; always-ask effects remain gated.
6. Record `fixed` with `change`, `prevention` and `failure_signal`; check. A proposed guard or mitigation alone is not completion.
