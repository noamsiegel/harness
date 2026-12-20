# Quick Reference

Fast lookup for context engineering decisions. Use inline or give the scoped task and relevant references to fresh isolated subagents when the host has them. Without subagents, run Audit, Optimize or Review directly. Figures below are rough review heuristics, not measured model behavior; count with the target tokenizer before claiming savings.

## Token Estimates

| Content Type | Tokens/Line | Tokens/100 chars |
|--------------|-------------|------------------|
| Code | 10-15 | 25-30 |
| Prose | 15-25 | 20-25 |
| JSON | 8-12 | 20-25 |
| Markdown table | 5-10 | 15-20 |

**Quick math:**
- 1 line code ≈ 12 tokens
- 1 sentence ≈ 20 tokens
- 1 paragraph ≈ 75 tokens
- 1 page (500 words) ≈ 650 tokens

## Cost Checks

Read the selected provider's current pricing and usage records. Distinguish cached input, uncached input, cache writes and output; do not assume a fixed multiplier or universal cache discount.

## Context Window Health

Use these as triage thresholds only; observed retrieval quality and the host's actual limits take precedence.

| Usage | Status | Action |
|-------|--------|--------|
| <50% | Healthy | Normal operation |
| 50-70% | Caution | Monitor growth |
| 70-90% | Warning | Optimize now |
| >90% | Critical | New session recommended |

## Red Flags (Instant Flags)

Flag these immediately in any review:

```
[ ] Files >500 lines
[ ] Functions >50 lines
[ ] Nesting >3 levels
[ ] Comments >30% of code
[ ] No LIMIT on queries
[ ] Unbounded loops/recursion
[ ] Same code in multiple files
[ ] Always-on context loading
```

## Green Flags (Good Patterns)

Look for these positive indicators:

```
[x] Self-documenting names
[x] Structured data (JSON/tables)
[x] Centralized config
[x] Hard limits (MAX_*, LIMIT)
[x] Conditional context loading
[x] Flat file structure
[x] Single responsibility modules
```

## Quick Wins (Easy Optimizations)

| Action | Check before changing | Intended benefit |
|--------|-----------------------|------------------|
| Delete obvious comments | Preserve contracts and non-obvious rationale | Less repetition |
| Convert prose to table | Preserve meaning; compare token counts | Selective lookup |
| Bound query pages | Preserve completeness through pagination | Bounded retrieval |
| Extract duplicate code | Verify shared behavior and callers | One source of truth |
| Split a mixed-purpose file | Follow repository conventions and actual read paths | Selective loading |

## Decision Tree

```
Is this file >500 lines?
├─ Yes → Split by responsibility
└─ No → Continue

Is this query bounded?
├─ Yes → OK
└─ No → Bound pages; paginate when every row is required

Is this comment necessary?
├─ Code is unclear without it → Keep, but consider renaming
└─ Code is clear → Delete

Is this context always needed?
├─ Yes → Cache it (put at top of context)
└─ No → Load conditionally
```

## Pattern Quick Reference

### Replace Prose with Table

```markdown
// Before
The function accepts three parameters: name which is a string,
age which is a number, and active which is a boolean.

// After
| Param | Type | Description |
|-------|------|-------------|
| name | string | User name |
| age | number | User age |
| active | boolean | Account status |
```

### Self-Documenting Code

```typescript
// Before
// Check if user can access the resource
if (u.r === 'admin' || u.p.includes(rid)) {

// After
const canAccessResource = user.role === 'admin'
  || user.permissions.includes(resourceId);
if (canAccessResource) {
```

### Centralize Config

```typescript
// Before (repeated)
const settings = JSON.parse(readFileSync('settings.json'));

// After (once)
import { settings } from './lib/config';
```

### Bound Queries

```typescript
// Before
db.query("SELECT * FROM users").all();

// After
const MAX = 100;
db.query("SELECT * FROM users LIMIT ?").all(MAX);
```

## Reporting Template

When reporting context analysis:

```markdown
## Summary
- Files: N
- Est. tokens: X,XXX
- Issues: N (H high, M medium, L low)

## Top Issues
1. [File:line] - [Issue] - [Fix]
2. [File:line] - [Issue] - [Fix]
3. [File:line] - [Issue] - [Fix]

## Recommendation
[One sentence: highest impact action]
```

## Remember

1. **Every token must justify its existence**
2. **Measure cost using current provider records**
3. **Optimize when observed retrieval quality or context limits require it**
4. **Use a fresh session with a verified handoff when drift persists**
5. **Prefer structure when it preserves meaning**
