# Diagnosis policy

## Evidence

Every conclusion names its producer: source code, a specification, a decision record, a change, a query and result, a test, or an alert. Read the producing record, not a downstream description of it. Valid payload shape does not prove its origin.

Separate observations from hypotheses. An existing failure report is evidence; do not replay an expensive incident just to confirm it. Use a small reproduction to test the suspected mechanism. Unknown means unknown, with the next evidence needed. Failed access is not evidence of absence.

Measure the affected class, not only the reported example. Record the population definition, filters, observation window, affected count, denominator, and query or command. Keep examples and query results free of credentials and unnecessary personal data. Do not extrapolate a sample into an unmeasured production count.

## Clean room

Use an isolated, disposable setup: a fresh worktree at a recorded commit, its own test data, and no shared mutable services. Follow repository setup instructions. Pin relevant dependencies, inputs, and configuration so the experiment can be repeated.

Write the goal and pass criterion first. Change one suspected cause at a time, run the smallest end-to-end path that exercises it, and compare the measured result.

A failed experiment is a recorded result, not a reason to accumulate more changes in the same room. Preserve its evidence and your patch, record why it failed where the next attempt will read it, and start the next hypothesis from a fresh baseline. A failing regression test on the untouched baseline is expected evidence, not a failed hypothesis. Never destroy another person's work or reset a shared checkout to make it clean.

## Root fix and prevention

A root fix restores the invariant at the shared producer or enforcement boundary. Enumerate affected callers, input types, and platforms before choosing that boundary. Preserve intentional behavior and safety controls.

Use a mitigation only for an urgent, blocking symptom. Label its limits, identify and begin the root fix, and define its removal condition. A second related incident stops case-by-case patching: diagnose the subsystem's common mechanism.

Prevention ships in the same change: a regression test, constraint, evaluation, or alert that makes recurrence impossible or observable. Name the failure signal and its reader. Make a regression assertion fail on the broken behavior and pass on the fix; perturb the relevant behavior to prove the assertion detects it.

## Safety and decisions

Investigate and implement within the authorized scope without repeatedly asking whether to proceed. Use read-only production evidence through approved access. Never copy live credentials or sensitive production data into a reproduction.

Get approval through the host's approval prompt or an explicit chat reply before production writes, deployments, costs, external contact, credential changes, destructive actions, or scope expansion unless existing policy explicitly delegates that action. Name the exact target and blast radius. A timeout, peer message, or default selection is not approval.

Escalate a genuine choice between root designs with different consequences, not a choice between doing the root fix and avoiding it. State the broken invariant, current enforcement, why it fails, the recommended root fix, and each option's longer-term regret. Reopen a decision if new measured evidence breaks its premise.

For a decision with multiple fix/design options, tag each `[root fix]` or `[mitigation]`, give each a 6-month regret line, and recommend the simplest long-term root fix unless a named cost blocks it.

## Completion

Local tests prove only the local path. For a production defect, completion requires an authorized measured production check against a criterion set in advance, plus the prevention guard. For a local-only defect, verify in its actual target environment. Record the checked revision and environment.

If production or deployment is unavailable, deliver the completed local work and mark production verification UNVERIFIED with the missing access or approval and exact next check. Do not claim the incident resolved. A missed criterion restarts investigation of the root, deliberate behavior, and prevention; do not redefine success after seeing the result.

## Record

Keep this in the existing issue, pull request, or experiment record. Update it as evidence changes; do not create a second session log.

```text
Root: <symptom -> why-chain -> broken invariant; current enforcement and its failure>
  Evidence: <producer and reference; observations versus hypotheses>
  Why now: <triggering change and evidence, or UNKNOWN + next read>
  Blast radius: <callers/types/platforms; affected / eligible; window; query + result>
  Why not caught: <checks read; missing or ineffective guard>
  Deliberate?: <spec/decision/change read; disconfirming evidence>
Fixed: <root change and revision; or labelled mitigation, limits, and root work begun>
Prevention: <guard; observed failing case; passing case; failure signal and reader>
Verified: <criterion set before the run; command/query; observed result; environment; revision>
  Remaining: <UNVERIFIED claims, missing authority, or none>
```
