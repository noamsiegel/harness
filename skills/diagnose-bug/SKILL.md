---
name: diagnose-bug
description: "Find and fix the root of a bug, incident, regression, slowness, or data problem. Use when investigating a failure, tracing why a check failed, or preventing a recurring defect. Build the feedback loop first, work in a clean room, and verify the result with measured evidence."
license: MIT
---

# Diagnose a bug

If local/instructions.md exists beside this file, read it before acting; it holds this installation's private rules.

Turn a symptom into a broken invariant, a root fix, and a measured result.

## Start

1. Read [the evidence and safety policy](Policy.md).
2. Follow [the diagnosis workflow](Workflows/diagnose.md) in order.
3. Record the outcome with [Root / Fixed / Prevention / Verified](Policy.md#record).

## Non-negotiables

- Build an observable feedback loop before attempting a fix.
- Find the root before changing behavior. Do not mistake a mitigation for a root fix.
- Ship prevention with the fix. A proposed verification is not a passed check.
- Preserve unrelated work, production safety, and uncertainty in the record.
