---
name: improve-codebase-documentation
description: "Audit, consolidate, and rewrite codebase documentation against live source. USE WHEN improve codebase documentation, documentation rewrite, consolidate docs, documentation audit, source-adjacent documentation, or reorganize docstrings and runbooks."
license: MIT
---

# improve-codebase-documentation

If local/instructions.md exists beside this file, read it before acting; it holds this installation's private rules.

Make existing codebase knowledge accurate, discoverable, and maintainable.

Original documentation synthesis informed by [PEP 257](https://peps.python.org/pep-0257/), [Diataxis](https://diataxis.fr/) and [Write the Docs](https://www.writethedocs.org/guide/writing/beginners-guide-to-docs/), with progressive-disclosure ideas adapted from [Cody Engel's axi-axi](https://github.com/CodyEngel/axi-axi/tree/405850d4e5c715a514f4b82b9dec5e58a38658a3) (Apache-2.0). This is not an AXI compliance guide.

See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for the adaptation and retained upstream license.

## Progressive Load

1. Read [Policy.md](Policy.md#progressive-disclosure), starting with Progressive Disclosure and Evidence and Ownership.
2. Follow [the rewrite workflow](Workflows/improve-documentation.md); load other policy sections as needed.
3. Read only the project instructions, source, and references required by the current task.

## Scope

Use for documentation audits and rewrites, including docstrings, READMEs, runbooks, and reference guides. An audit reports findings without edits. Keep project behavior in its repository; this skill owns the reusable method. Follow the project's skill-authoring conventions when creating or restructuring a skill itself.

## Non-Negotiables

- Verify behavioral claims against their producing source; label uncertainty.
- Preserve safety constraints before the actions they govern.
- Consolidate without losing unique knowledge or changing runtime behavior.
