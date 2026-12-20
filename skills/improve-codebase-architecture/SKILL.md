---
name: improve-codebase-architecture
description: Find deepening opportunities that improve module interfaces, locality, leverage, and testability; present a visual architecture review and explore the chosen design. Use when consolidating shallow modules, refactoring coupled code, or making a codebase easier to change.
license: MIT
---

# Improve codebase architecture

If local/instructions.md exists beside this file, read it before acting; it holds this installation's private rules.

Surface architectural friction and propose deepening opportunities: refactors that put useful behavior behind a smaller interface. Aim for testability and easier navigation, not a larger abstraction count.

Credits: Adapted from Matt Pocock's [skills repository at 7739eae](https://github.com/mattpocock/skills/tree/7739eaed7f8f3915437a8def198a6d0d7206dbc7/skills/engineering/improve-codebase-architecture), including related design and domain-modeling guidance. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for provenance and the upstream MIT license.

## Load progressively

- Read [CODEBASE-DESIGN.md](CODEBASE-DESIGN.md) for module, interface, implementation, depth, seam, adapter, leverage, and locality.
- Read [DEEPENING.md](DEEPENING.md) when classifying dependencies and planning tests.
- Read [HTML-REPORT.md](HTML-REPORT.md) when presenting candidates.
- Read [GLOSSARY-FORMAT.md](GLOSSARY-FORMAT.md) or [ADR-FORMAT.md](ADR-FORMAT.md) only when recording a selected decision.
- Read [DESIGN-IT-TWICE.md](DESIGN-IT-TWICE.md) only when comparing alternative interfaces.

## 1. Choose scope, then explore

Scope before scanning. If the user named a module, subsystem, direction, or pain point, begin there. Otherwise inspect recent commit history for frequently changed areas. Widen only when the evidence does not identify a useful focus.

Read the project's domain language and relevant architectural decision records before judging existing design. Follow the existing documentation layout. When present, use `GLOSSARY-MAP.md` and the relevant `GLOSSARY.md`; support an existing `CONTEXT-MAP.md` / `CONTEXT.md` convention instead of replacing it. Read relevant system-wide and local ADRs.

Use a fresh isolated, read-only subagent when the host provides one. Give it the selected paths, scope, vocabulary, and a requirement to cite source paths and caller behavior. Otherwise perform the same bounded exploration inline. Subagent reports are leads: verify decisive findings in source and tests.

Look for:

- A concept requiring jumps between many small modules.
- An interface nearly as complex as the implementation it exposes.
- Scattered rules or tightly coupled modules leaking knowledge across seams.
- Pure functions extracted for tests while the actual bugs hide in caller composition.
- Behavior that cannot be exercised through the current interface.

For each candidate, enumerate callers, identify the leaking knowledge, apply the deletion test, and classify dependencies. Inspect existing tests and ADRs before calling something untested or accidental. Cite concrete friction; do not propose abstractions for hypothetical variation.

## 2. Present candidates, not interface designs

Write a single offline HTML report using [HTML-REPORT.md](HTML-REPORT.md). Use the platform's temporary directory, obtained through its native temporary-directory facility, and a unique `architecture-review-<timestamp>.html` filename. Open it through the platform file opener when available; otherwise provide the absolute path. Report whether rendering was actually checked. Keep reusable findings in the project's durable review destination when requested, not only in a disposable file.

Each candidate includes:

- Files and caller evidence.
- Problem: the observed architectural friction.
- Solution: a plain-language direction, without designing the interface yet.
- Benefits: locality, leverage, and testability.
- Before/after visual showing the shallowness and proposed deepening.
- Dependency category and recommendation strength: `Strong`, `Worth exploring`, or `Speculative`.
- Any ADR conflict, plus the measured or source-backed reason to reopen it.

Use project glossary terms for the domain and the bundled design vocabulary for architecture. End with a top recommendation and its reason. Ask the user to choose a candidate through the host's approval prompt or an explicit chat reply. Do not start the refactor or silently choose a design.

## 3. Explore the chosen design

Resolve material design decisions one at a time: constraints, dependencies, seam placement, what the implementation hides, and which tests must survive. Recommend an answer for each genuine tradeoff. Answer factual questions from source or tools instead of asking the user to investigate.

When alternatives would change the decision, use [DESIGN-IT-TWICE.md](DESIGN-IT-TWICE.md). Compare depth, locality, actual caller needs, and migration risk rather than file counts.

Within the authorized documentation scope:

- Update the existing glossary as durable domain terms become clear. Create one lazily only when needed, following [GLOSSARY-FORMAT.md](GLOSSARY-FORMAT.md).
- Keep domain definitions free of implementation details.
- Offer an ADR for a load-bearing choice or rejection that a future reviewer needs, using [ADR-FORMAT.md](ADR-FORMAT.md). Do not record ephemeral preferences as architecture decisions.

The review does not authorize code edits, production writes, or deployment. Before an approved implementation, define observable acceptance checks and preserve behavioral coverage while replacing shallow modules and their callers.
