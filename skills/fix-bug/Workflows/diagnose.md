# Diagnose and fix

Apply [the policy](../Policy.md). Keep one evidence record throughout.

## 1. Build the feedback loop first

Rank multiple failures by the accounts, users, or resources a shared fix can unblock. Group symptoms by likely common cause before treating them as separate bugs.

Define the user-visible failure, expected invariant, baseline evidence, and a numerical or otherwise decisive pass criterion. Identify the command, test, query, metric, or log event that will distinguish success from failure and who reads the result.

If that signal does not exist, build the smallest safe observation first. Before any source edit, prepare the clean room described in step 2. Instrument without changing the suspected behavior. Use an evaluation, bounded log, metric, or isolated harness as appropriate. Confirm the observation can distinguish a failing case from a valid case. Without that distinction, do not start a speculative fix.

## 2. Create the clean reproduction

Read repository instructions and existing tests before adding machinery. Reuse the closest adequate test harness. Prepare [a clean room](../Policy.md#clean-room) at a recorded commit with owned data and approved service dependencies, or continue in the one established for observation in step 1.

Reduce the reported input or execution path to the smallest deterministic example that retains the failure. Run that case and a valid comparison case. Record inputs, commands, observed output, and expected output. For a timing or concurrency bug, control scheduling or inject the relevant delay rather than relying on repeated chance.

When reproduction is not yet possible, keep the failure report as fact and the cause as a hypothesis. Improve observability or read the missing producer evidence. Do not present a speculative fix as confirmed.

## 3. Follow the why-chain

Trace the failing value or operation backward through every relevant caller to its authoritative producer. At each step, state what should have been true and what evidence shows it was not.

Continue until the broken invariant and failed enforcement are explicit. Name the component that should enforce it and why today's enforcement permits the failure. Seek a counterexample to the proposed cause. Stop tracing only when the hypothesis predicts both the failing and valid cases, not when a convenient conditional hides the symptom.

## 4. Explain why now

Inspect change history, deployments, input changes, traffic or volume, dependency behavior, and new consumers as relevant. Name the triggering change and its evidence. Compare with the last known working behavior using the same bounded check where possible.

If the trigger is unknown, record that and the next producer to inspect. Do not invent a recent change to complete the story.

## 5. Measure the class and blast radius

Enumerate callers, input types, environments, and platforms that share the failed invariant. Search the whole affected flow, not only the reported entry point.

Use approved read-only evidence to count affected and eligible records or operations over a stated window. Record the exact query or command and its result. Distinguish confirmed failures from merely susceptible cases. If production evidence is unavailable, report the measured local scope separately and leave the production count UNKNOWN.

## 6. Find why it escaped and whether it was deliberate

Read the tests, evaluations, alerts, and constraints that should have caught this class. Identify the missing or ineffective check from what those checks actually assert, not from a filename search alone.

Read the specification, decision record, or original change that established current behavior. Look for data that would disprove the apparent bug or reveal an intentional tradeoff. Preserve valid edge cases that the existing behavior protects. Unknown intent is not proof of a deliberate choice.

Record Root, Why now, Blast radius, Why not caught, and Deliberate? before changing behavior.

## 7. Fix the root and add prevention

Choose the shared enforcement point and migrate every directly affected caller. Do not special-case the reported input when the same invariant can fail elsewhere. Preserve trust-boundary validation and data-loss protections.

Add the smallest regression guard that exercises the consumer-visible failure. Observe it fail on the broken behavior, apply the root fix, and observe it pass. Prove new assertions are sensitive to the intended defect by temporarily breaking the relevant behavior, then restore only your mutation. Include a valid case when the fix could overcorrect.

Run the cheap local end-to-end loop. Change one cause at a time. If a hypothesis fails, record its result and restart from a clean baseline rather than layering another guess onto it. Follow repository review, commit, push, and approval policy when shipping.

## 8. Measure the result and close the loop

After authorized rollout, run the predeclared check in the actual target environment at the relevant revision. For production defects, use a measured production check and confirm the prevention signal remains active. A local green test or merged change does not prove production recovery.

Compare the result with the original criterion. If it misses, revisit the root, intentional behavior, and prevention before making another edit. Show early evidence while correction is cheap.

Finish the [Root / Fixed / Prevention / Verified record](../Policy.md#record) with observed results only. Mark unavailable checks UNVERIFIED rather than reporting completion.
