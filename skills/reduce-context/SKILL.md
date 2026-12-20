---
name: reduce-context
description: "Reduce code context for LLM consumption. USE WHEN token optimization, reduce context, inherent context, context bloat, token efficiency, OR sub-agents analyze token usage."
license: MIT
---

# reduce-context

If local/instructions.md exists beside this file, read it before acting; it holds this installation's private rules.

Systematic approach to reducing inherent context in code for efficient LLM consumption. Treats the context window as programmable RAM that must be managed like a finite system resource.

Preserve behavior, validation, security controls and necessary rationale. Token savings never justify dropping required data or error handling. Treat size and token figures in this skill as review heuristics, not measured model limits; use the target tokenizer and observed retrieval behavior when available.

Original context-reduction workflows, first developed with skill scaffolding from [Daniel Miessler's Personal AI Infrastructure](https://github.com/danielmiessler/Personal_AI_Infrastructure/tree/fec59c253b0a030919263f9a08f7477f388dba4c) (MIT). The original upstream scaffold revision is not recorded.

See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for the retained scaffold license.

## Workflow Routing

| Workflow | Trigger | File |
|----------|---------|------|
| **Audit** | "audit context", "analyze tokens", "check context usage" | `Workflows/Audit.md` |
| **Optimize** | "reduce context", "optimize tokens", "make code leaner" | `Workflows/Optimize.md` |
| **Review** | "context review", "token review", "review for context" | `Workflows/Review.md` |
| **No specific trigger** | **Ask the user** | - |

### If No Specific Trigger Provided

When the user invokes this skill without a clear trigger, ask through the host's approval prompt or an explicit chat reply:

```
Question: "Which context engineering workflow?"
Options:
- "Audit" → Analyze codebase for context bloat and token usage
- "Optimize" → Reduce context footprint of code/docs (recommended for high token usage)
- "Review" → Review changes for context efficiency and anti-patterns
```

## Examples

**Example 1: Audit a codebase for context efficiency**
```
User: "Audit this project for context bloat"
-> Invokes Audit workflow
-> Analyzes file structure, documentation density, code patterns
-> Returns report with token estimates and improvement opportunities
```

**Example 2: Optimize code for lower context**
```
User: "Reduce the context footprint of this module"
-> Invokes Optimize workflow
-> Applies context reduction patterns (self-documenting names, structured data, etc.)
-> Returns optimized code with before/after token comparison
```

**Example 3: Review changes for context impact**
```
User: "Review this PR for context efficiency"
-> Invokes Review workflow
-> Analyzes changes for context anti-patterns
-> Flags issues like verbose comments, redundant documentation, deep nesting
```

## Quick Reference

**Core Principles:**
- Context window = finite RAM (every token must justify existence)
- Check the selected model's current input, output and cache pricing before estimating cost
- Watch retrieval quality and instruction retention rather than assuming a universal context-usage threshold
- Smart retrieval beats context dumping
- Keep repository instructions focused; move task-specific detail behind references

**Token Efficiency Hierarchy:**
1. **Structured data** > prose (JSON/tables over paragraphs)
2. **Self-documenting code** > comments (meaningful names over explanations)
3. **Conditional injection** > always-on context (load only when relevant)
4. **Hard limits** > unbounded growth (MAX_CHUNKS, thresholds)

**Full Documentation:**
- Efficiency patterns: `Patterns.md`
- Common mistakes: `AntiPatterns.md`
- Code organization: `CodeOrganization.md`
- Sub-agent cheat sheet: `QuickReference.md`
