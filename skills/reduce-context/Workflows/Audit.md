# Audit Workflow

Analyze a codebase, directory, or file for context efficiency and token usage patterns.

## Step 1: Identify Scope

Determine what to audit:
- **Single file**: Analyze one file in detail
- **Directory**: Analyze all files in a directory
- **Project**: Full codebase analysis

Ask user if scope is unclear.

## Step 2: Gather Metrics

For each file/component, assess:

### Documentation Density
| Metric | Good | Warning | Bad |
|--------|------|---------|-----|
| Comment-to-code ratio | <10% | 10-30% | >30% |
| README size | <500 words | 500-2000 | >2000 |
| Inline docs | Self-documenting | Some needed | Excessive |

### Code Organization
| Metric | Good | Warning | Bad |
|--------|------|---------|-----|
| File size | <300 lines | 300-500 | >500 |
| Function length | <30 lines | 30-50 | >50 |
| Nesting depth | <3 levels | 3-4 | >4 |
| Import count | <10 | 10-20 | >20 |

### Context Patterns
| Pattern | Impact | Check |
|---------|--------|-------|
| Centralized config | Low context | Single source of truth? |
| Conditional loading | Low context | Loads only when needed? |
| Hard limits | Bounded growth | MAX values enforced? |
| Caching | Reduced I/O | Repeated reads avoided? |

## Step 3: Identify Anti-Patterns

Flag these context bloaters:

1. **Verbose documentation** - Comments explaining obvious code
2. **Redundant type annotations** - Types inferable from context
3. **Deep nesting** - >3 levels of indentation
4. **God files** - Files >500 lines doing multiple things
5. **Scattered config** - Same settings parsed in multiple places
6. **Unbounded queries** - No LIMIT on data fetches
7. **Always-on context** - Loading docs regardless of relevance

## Step 4: Estimate Token Impact

Rough token estimates:
- 1 line of code ~ 10-15 tokens
- 1 line of prose ~ 15-25 tokens
- JSON structure ~ 5-10 tokens overhead
- Each import ~ 5-10 tokens

Calculate:
- Current estimated tokens
- Potential reduction with optimizations
- Priority improvements (highest impact/effort ratio)

## Step 5: Generate Report

Output format:

```markdown
## Context Audit Report: [Scope]

### Summary
- **Total files analyzed:** N
- **Estimated tokens:** X,XXX
- **Potential reduction:** XX% (X,XXX tokens)

### Findings

#### High Impact (Fix First)
| Issue | Location | Impact | Fix |
|-------|----------|--------|-----|
| [Issue] | [File:line] | [tokens] | [Action] |

#### Medium Impact
| Issue | Location | Impact | Fix |
|-------|----------|--------|-----|

#### Low Impact (Optional)
| Issue | Location | Impact | Fix |
|-------|----------|--------|-----|

### Recommendations
1. [Top priority action]
2. [Second priority]
3. [Third priority]

### Patterns Detected
- [x] Good: [pattern found]
- [ ] Missing: [pattern to add]
```

## Step 6: Offer Next Steps

After presenting report:
- "Would you like me to apply optimizations?" -> Route to Optimize workflow
- "Review specific file?" -> Deep dive on that file
- "Explain a finding?" -> Provide detailed explanation
