---
name: create-presentation
description: "Build polished, evidence-grounded talk decks, timed scripts and Q&A backups as offline HTML. USE WHEN make a presentation, create a talk deck, prepare slides, write a timed talk, or verify an HTML presentation."
license: MIT
compatibility: "Bun for building; Python 3, uv/uvx and Playwright 1.58.0 Chromium for verification. First asset build and dependency setup need internet; cached builds and tests run offline."
---

# create-presentation

If local/instructions.md exists beside this file, read it before acting; it holds this installation's private rules.

Turn a presenter's story into a rehearsable, source-grounded deck.

## Progressive Load

1. Relevant sections of `Policy.md`.
2. `Workflows/create-deck.md` for the ordered loop.
3. `Tools/README.md` and tool `--help` for building or verification.
4. `Templates/deck.src.html` and `Templates/script.md` only when authoring.

## Route

| Trigger | Route |
|---|---|
| New talk, deck, script, backup Q&A | `Workflows/create-deck.md` |
| Build or verify an existing HTML deck | `Tools/README.md` |
| Internal sharing or public hosting decision | `Policy.md#Sharing` |

## Non-Negotiables

- Grill first; obtain design approval before building.
- Source claims from their producers. Attempts are not verified outcomes.
- Template values are fabricated, never evidence for a real talk.
- Verify every slide, including backups, at all four viewports; inspect and show screenshots.
- Local single-file output by default. Public hosting requires a separate explicit decision.
