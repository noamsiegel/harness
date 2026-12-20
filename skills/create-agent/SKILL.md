---
name: create-agent
description: Create a portable Bot or Project definition with triggers, skills, approval boundaries, bounded local memory and a measurable improvement loop. Use when creating an agent, defining a recurring bot, starting a finite project agent, or asking a session to become an existing bot.
license: MIT
---

# Create an agent

Publish intent once. Keep runtime configuration and live memory local.

## Load and route

- New recurring Bot: read [Policy](Policy.md), the [format](references/bot-format.md), and the [Bot template](Templates/bot.md).
- Finite Project: use the same policy and format with the [Project template](Templates/project.md).
- "Become this bot": follow [adoption](Policy.md#become-this-bot). Read the chosen definition before acting.
- Existing agent's improvement cycle: follow the [feedback loop](Policy.md#improvement-loop), not a new definition.

## Non-negotiables

- Definitions do not grant permission. Preserve the host's approval boundaries.
- Never embed credentials, personal targets, live memory, runner state or machine identities in the definition.
- A missing skill, unsupported trigger or unavailable producer is a reported gap, not a successful run.
- No background runner service, private coordination system, or specific model is required.

Credits: The original author's credit is in [LICENSE](LICENSE).
