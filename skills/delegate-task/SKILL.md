---
name: delegate-task
description: "Write and review bounded task briefs for subagents or human teammates. Use when delegating an implementation, investigation or review, splitting parallel work, defining acceptance checks, or steering a worker whose result does not meet the brief."
license: MIT
---

# Delegate a task

If local/instructions.md exists beside this file, read it before acting; it holds this installation's private rules.

Give one worker a complete outcome and a way to prove it.

## Use

1. Read [the delegation contract](Policy.md).
2. Follow [the delegation workflow](Workflows/delegate-task.md).
3. Fill in [the brief template](Policy.md#brief-template); use [the invented example](Policy.md#example-brief) only as a shape, not as repository evidence.

Use the host's subagent tool when available, or give the same brief to a human teammate. Without either, execute the bounded steps inline and keep the same acceptance record. Do not require a particular host, model or tool namespace.

## Boundaries

- Keep the top-level plan, synthesis, safety decisions and final verification with the coordinator.
- Assign one end-to-end outcome per worker and one writer per file.
- Name shared contracts before parallel work starts.
- Give every acceptance check a command or observable procedure and an expected signal.
- Probe real dependencies and permissions safely; a mock does not prove feasibility.
- Read returned artifacts and evidence. A worker's success status is not acceptance.

## Credits

Original guidance generalised from the repository author's task-briefing and feedback-loop practices. No third-party code or text is bundled.
