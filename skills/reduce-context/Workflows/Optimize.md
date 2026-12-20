# Optimize Workflow

Apply context reduction patterns to code, reducing token footprint while maintaining functionality.

## Step 1: Read Before Modifying

**CRITICAL:** Always read the target file(s) before making changes.

Understand:
- Current structure and purpose
- Existing patterns in use
- Dependencies and consumers

## Step 2: Select Optimization Level

| Level | Scope | Risk | Use When |
|-------|-------|------|----------|
| **Conservative** | Comments, whitespace, obvious redundancy | Low | Production code |
| **Moderate** | + Restructure, consolidate, simplify | Medium | Active development |
| **Aggressive** | + Refactor architecture, change patterns | High | Greenfield/major refactor |

Default to **Conservative** unless user specifies otherwise.

## Step 3: Apply Patterns

### Pattern 1: Self-Documenting Code
Replace comments with meaningful names:

```typescript
// Before (high context)
// Check if user is allowed to access this resource
if (user.role === 'admin' || user.permissions.includes(resourceId)) {

// After (low context)
const canAccessResource = user.role === 'admin' || user.permissions.includes(resourceId);
if (canAccessResource) {
```

### Pattern 2: Structured Over Prose
Replace paragraphs with tables/JSON:

```markdown
// Before (high context)
The system supports three modes: fast mode which prioritizes speed over quality,
balanced mode which provides a good tradeoff, and quality mode which takes longer
but produces better results.

// After (low context)
| Mode | Priority | Tradeoff |
|------|----------|----------|
| fast | Speed | Lower quality |
| balanced | Tradeoff | Good default |
| quality | Results | Slower |
```

### Pattern 3: Consolidate Repeated Logic
Extract duplicated patterns:

```typescript
// Before (high context - repeated in 5 files)
const settings = JSON.parse(readFileSync(SETTINGS_PATH, 'utf-8'));
const name = settings.identity?.name || 'Default';

// After (low context - one shared module)
import { getIdentity } from './lib/identity';
const { name } = getIdentity();
```

### Pattern 4: Conditional Context Loading
Load only when relevant:

```typescript
// Before (always loads)
const fullDocs = readFileSync('docs.md');
console.log(fullDocs);

// After (loads conditionally)
if (needsDocumentation(request)) {
  const relevantSection = extractSection('docs.md', request.topic);
  console.log(relevantSection);
}
```

### Pattern 5: Hard Limits
Bound unbounded operations:

```typescript
// Before (unbounded)
const results = db.query("SELECT * FROM items").all();

// After (bounded)
const MAX_RESULTS = 100;
const results = db.query("SELECT * FROM items LIMIT ?").all(MAX_RESULTS);
```

### Pattern 6: Remove Redundant Documentation
Delete comments that restate code:

```typescript
// Before
// Increment the counter by one
counter++;

// After
counter++;
```

## Step 4: Verify Changes

After each optimization:
1. **Functionality preserved** - Code still works
2. **Tests pass** - If tests exist, run them
3. **No regressions** - Behavior unchanged

## Step 5: Report Changes

Output:

```markdown
## Optimization Applied: [File/Scope]

### Changes Made
| Change | Location | Tokens Saved |
|--------|----------|--------------|
| [Description] | [Line] | ~XX |

### Before/After Comparison
- **Before:** ~X,XXX tokens
- **After:** ~X,XXX tokens
- **Reduction:** XX% (XXX tokens)

### Patterns Applied
- [x] Self-documenting code
- [x] Structured data
- [ ] Not applicable: [reason]

### Verification
- [ ] Functionality preserved
- [ ] Tests pass (if applicable)
```

## Step 6: Offer Further Optimization

If more opportunities exist:
- "Apply moderate optimizations?" -> Continue with restructuring
- "Audit related files?" -> Route to Audit workflow
