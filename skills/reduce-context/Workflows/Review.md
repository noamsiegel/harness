# Review Workflow

Review code changes (PR, commit, diff) for context efficiency impact.

## Step 1: Get the Changes

Identify what to review:
- **PR number**: `gh pr diff <number>`
- **Commit**: `git show <commit>`
- **Staged changes**: `git diff --staged`
- **Working changes**: `git diff`
- **File comparison**: Direct file read

## Step 2: Context Impact Analysis

For each changed file, evaluate:

### Additions Check
| Addition Type | Impact | Flag If |
|---------------|--------|---------|
| New comments | Medium | >5 lines or restates code |
| New documentation | High | >100 words per file |
| New imports | Low | >3 new imports |
| New functions | Medium | >50 lines each |
| New files | High | Could be consolidated |

### Modification Check
| Change Type | Impact | Flag If |
|-------------|--------|---------|
| Expanded comments | Medium | Doubled in size |
| Added type annotations | Low | Excessive/inferable |
| Increased nesting | Medium | >3 levels deep |
| Duplicated logic | High | Same pattern elsewhere |

### Anti-Pattern Detection

Flag these in review:

1. **Context stuffing** - Adding docs "just in case"
2. **Verbose error messages** - Multi-paragraph errors
3. **Defensive over-documentation** - Comments for simple code
4. **Copy-paste patterns** - Duplicated instead of extracted
5. **Unbounded additions** - New queries without limits
6. **Always-on loading** - New context that loads unconditionally

## Step 3: Calculate Delta

Estimate token impact of changes:

```
Added lines:    +XX lines × ~12 tokens = +XXX tokens
Removed lines:  -XX lines × ~12 tokens = -XXX tokens
Net change:     +/- XXX tokens
```

## Step 4: Generate Review

Output format:

```markdown
## Context Review: [PR/Commit/Changes]

### Summary
- **Files changed:** N
- **Net token impact:** +/- XXX tokens
- **Context efficiency:** [Good/Needs Work/Concerning]

### Flagged Issues

#### Must Fix
| Issue | File | Line | Suggestion |
|-------|------|------|------------|
| [Issue] | [file] | [line] | [Fix] |

#### Should Consider
| Issue | File | Line | Suggestion |
|-------|------|------|------------|

#### Minor (Optional)
| Issue | File | Line | Suggestion |
|-------|------|------|------------|

### Good Patterns Observed
- [Pattern]: [Where found]

### Recommendations
1. [Action item]
2. [Action item]
```

## Step 5: Severity Guidelines

### Must Fix (Block PR)
- Unbounded queries added
- >500 tokens of documentation added
- Duplicated logic that should be extracted
- Deep nesting (>4 levels) introduced

### Should Consider (Discuss)
- Verbose comments that could be simplified
- Type annotations that are inferable
- New files that could be consolidated
- Always-on context loading

### Minor (Informational)
- Slightly verbose naming
- Minor comment redundancy
- Small optimization opportunities

## Step 6: Provide Actionable Feedback

For each issue, include:
1. **What** - The specific problem
2. **Where** - File and line number
3. **Why** - Impact on context
4. **How** - Concrete fix suggestion

Example:
```
**Issue:** Verbose comment block
**Where:** src/utils.ts:45-52
**Why:** 8 lines of comments (~100 tokens) explaining a 3-line function
**How:** Remove comments; function name `calculateTaxRate` is self-documenting
```
