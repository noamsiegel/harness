# Context Anti-Patterns

Common mistakes that bloat context and degrade LLM performance.

## 1. Context Stuffing

**Problem:** Adding documentation "just in case" it might be useful.

**Symptoms:**
- Memory files growing unbounded
- "Comprehensive" documentation in every request
- "Including everything for context"

**Impact:** Context rot - model accuracy decreases as irrelevant tokens increase.

**Fix:** Every token must justify its existence. Prune regularly.

```markdown
// Anti-pattern: Stuff everything
<context>
  ${fullProjectDocs}
  ${allPreviousSessions}
  ${everyRelatedFile}
</context>

// Pattern: Targeted context
<context>
  ${relevantSection}        // Only what's needed
  ${recentContext.slice(-3)} // Last 3 items max
</context>
```

## 2. Context Drift

**Problem:** LLM becomes verbose and loses focus over long sessions.

**Symptoms:**
- Responses getting longer over time
- Model "forgets" earlier instructions
- Repeating same mistakes despite corrections

**Impact:** Session becomes unproductive; sunk cost fallacy kicks in.

**Fix:** Start fresh when stuck. Don't chase sunk costs.

```
// Anti-pattern: Push through
"Let me try again... and again... and again..."
(Session: 150k tokens, model confused)

// Pattern: Fresh start
"Starting new session with learnings from previous attempt"
(Session: 20k tokens, model focused)
```

## 3. Duplicate Information

**Problem:** Same information sent multiple times in context.

**Symptoms:**
- Settings parsed in every file
- Same docs included in multiple prompts
- Repeated explanations across messages

**Impact:** Repeated token waste; N copies consume N times the context.

**Fix:** Deduplicate. Use references. Centralize.

```typescript
// Anti-pattern: Parse everywhere
// file1.ts
const settings = JSON.parse(readFileSync('settings.json'));
// file2.ts
const settings = JSON.parse(readFileSync('settings.json'));
// file3.ts
const settings = JSON.parse(readFileSync('settings.json'));

// Pattern: Parse once
// lib/settings.ts
export const settings = JSON.parse(readFileSync('settings.json'));
// all files
import { settings } from './lib/settings';
```

## 4. Verbose Comments

**Problem:** Comments that restate what code already says.

**Symptoms:**
- Comments on every line
- JSDoc for obvious functions
- "Self-documenting" comments that don't self-document

**Impact:** ~15-25 tokens per comment line, often redundant.

**Fix:** Delete comments that restate code. Use meaningful names instead.

```typescript
// Anti-pattern: Obvious comments
// Increment the counter
counter++;
// Check if user is admin
if (user.role === 'admin') {
// Return the result
return result;

// Pattern: No comments needed
counter++;
if (user.role === 'admin') {
return result;
```

## 5. Unbounded Queries

**Problem:** Fetching all data without limits.

**Symptoms:**
- `SELECT * FROM table` without LIMIT
- `.all()` on potentially large datasets
- No pagination on API calls

**Impact:** Context explodes with data; memory issues; slow responses.

**Fix:** Always LIMIT. Always paginate. Always bound.

```typescript
// Anti-pattern: Unbounded
const users = db.query("SELECT * FROM users").all();
const files = fs.readdirSync(dir);  // Could be thousands

// Pattern: Bounded
const MAX_USERS = 100;
const users = db.query("SELECT * FROM users LIMIT ?").all(MAX_USERS);
const files = fs.readdirSync(dir).slice(0, 50);
```

## 6. Deep Nesting

**Problem:** Excessive indentation levels increase cognitive and token load.

**Symptoms:**
- >3 levels of indentation
- Callbacks within callbacks
- Nested conditionals

**Impact:** Each level adds context; harder to parse; more tokens for structure.

**Fix:** Early returns. Extract functions. Flatten.

```typescript
// Anti-pattern: Deep nesting
function process(user) {
  if (user) {
    if (user.active) {
      if (user.verified) {
        if (user.hasPermission) {
          // Finally do something
        }
      }
    }
  }
}

// Pattern: Early returns
function process(user) {
  if (!user) return;
  if (!user.active) return;
  if (!user.verified) return;
  if (!user.hasPermission) return;

  // Do something (flat)
}
```

## 7. God Files

**Problem:** Single files doing too many things.

**Symptoms:**
- Files >500 lines
- Multiple unrelated functions
- "utils.ts" with everything

**Impact:** Must load entire file for any piece; no selective context.

**Fix:** Split by responsibility. One concern per file.

```
// Anti-pattern: God file
utils.ts (800 lines)
  - date formatting
  - string manipulation
  - API calls
  - validation
  - logging

// Pattern: Split files
utils/
  dates.ts (50 lines)
  strings.ts (40 lines)
  api.ts (100 lines)
  validation.ts (60 lines)
  logging.ts (30 lines)
```

## 8. Always-On Context

**Problem:** Loading context regardless of relevance.

**Symptoms:**
- Same docs injected every prompt
- No conditional loading
- "Might need it" mentality

**Impact:** Constant token overhead; dilutes relevant context.

**Fix:** Conditional injection. Semantic matching. Relevance gates.

```typescript
// Anti-pattern: Always load
const context = readAllDocs();
prompt = context + userInput;

// Pattern: Conditional load
if (isRelevant(userInput, 'api-docs')) {
  prompt = apiDocs + userInput;
} else {
  prompt = userInput;  // No overhead
}
```

## 9. Excessive Error Messages

**Problem:** Multi-paragraph error explanations.

**Symptoms:**
- Stack traces in user-facing errors
- Suggestions, examples, and "did you mean" in every error
- Error documentation inline

**Impact:** Errors are context too; verbose errors waste tokens.

**Fix:** Concise errors. Reference docs for details.

```typescript
// Anti-pattern: Verbose error
throw new Error(`
  Failed to connect to database.

  This could be because:
  1. The database is not running
  2. The connection string is incorrect
  3. Network issues

  Please check your configuration at config/database.json
  and ensure the DATABASE_URL environment variable is set.

  For more information, see: https://docs.example.com/db-setup
`);

// Pattern: Concise error
throw new Error('Database connection failed. See knowledge/database.md');
```

## 10. Type Annotation Redundancy

**Problem:** Explicit types for values that TypeScript infers.

**Symptoms:**
- `const x: number = 5;`
- `const arr: string[] = ['a', 'b'];`
- Types on obvious returns

**Impact:** Extra tokens for no type safety benefit.

**Fix:** Let TypeScript infer. Annotate only when needed.

```typescript
// Anti-pattern: Redundant types
const count: number = 0;
const name: string = 'Alice';
const items: string[] = ['a', 'b', 'c'];
function add(a: number, b: number): number {
  return a + b;
}

// Pattern: Inference
const count = 0;
const name = 'Alice';
const items = ['a', 'b', 'c'];
function add(a: number, b: number) {  // Return type inferred
  return a + b;
}
```

## Summary: Anti-Pattern Checklist

Before committing code, check:

- [ ] No context stuffing (only relevant context)
- [ ] No duplicate information (centralized, referenced)
- [ ] No verbose comments (self-documenting code)
- [ ] No unbounded queries (LIMIT, paginate)
- [ ] No deep nesting (<4 levels)
- [ ] No god files (<500 lines per file)
- [ ] No always-on context (conditional loading)
- [ ] No excessive errors (concise messages)
- [ ] No redundant types (let inference work)
