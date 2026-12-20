# Context Efficiency Patterns

Patterns to evaluate for reducing token usage while maintaining code quality. Token figures below are rough illustrative estimates, not measured savings; compare with the target tokenizer. Preserve validation, permissions, error handling and complete results.

## 1. Prompt Caching

**Principle:** Put unchanging content at the TOP of context.

When the host supports prefix caching, keep static content (system prompts, project context, skill definitions) first and stable. Verify cache hits and current pricing from the selected provider before claiming savings.

**Implementation:**
```
[STATIC CONTENT - cached]     <- Load first, rarely changes
  - System prompt
  - Project context
  - Skill definitions
  - Configuration

[DYNAMIC CONTENT - not cached] <- Load second, changes per request
  - User prompt
  - Recent context
  - Current file contents
```

**Example:** Load stable repository instructions once, then append task-specific files as needed.

## 2. Structured Data Over Prose

**Principle:** JSON/tables convey information with fewer tokens than paragraphs.

| Format | Tokens (approx) | Use When |
|--------|-----------------|----------|
| JSON | 5-10 overhead | Machine parsing, configs |
| Tables | 3-5 per row | Comparisons, options |
| Bullet lists | 2-3 per item | Quick references |
| Prose paragraphs | 15-25 per sentence | Narratives only |

**Before (prose):**
```
The system supports three authentication methods. OAuth provides single sign-on
capabilities and is recommended for enterprise users. API keys offer simple
integration for developers. Session tokens are used for web applications.
```
~45 tokens

**After (table):**
```
| Method | Use Case | Users |
|--------|----------|-------|
| OAuth | SSO | Enterprise |
| API Key | Integration | Developers |
| Session | Web apps | All |
```
~25 tokens (44% reduction)

## 3. Self-Documenting Code

**Principle:** Meaningful names eliminate need for comments.

**Pattern:** Name variables/functions to answer "what" and "why."

```typescript
// Before: needs comment
// Check if the user has exceeded their monthly API limit
if (user.apiCalls > 1000) { ... }

// After: self-documenting
const hasExceededMonthlyApiLimit = user.apiCalls > 1000;
if (hasExceededMonthlyApiLimit) { ... }
```

**Naming Guidelines:**
- Booleans: `is`, `has`, `can`, `should` prefix
- Functions: verb + noun (`calculateTotal`, `validateInput`)
- Constants: describe the value, not the type (`MAX_RETRY_ATTEMPTS`)

## 4. Centralized Configuration

**Principle:** Single source of truth prevents repeated parsing.

**Before (scattered):**
```typescript
// File 1
const settings = JSON.parse(readFileSync('settings.json'));
const name = settings.identity?.name || 'Default';

// File 2 (same parsing)
const settings = JSON.parse(readFileSync('settings.json'));
const name = settings.identity?.name || 'Default';

// File 3 (same parsing again)
const settings = JSON.parse(readFileSync('settings.json'));
```

**After (centralized):**
```typescript
// lib/config.ts (single location)
export const config = loadAndCacheSettings();

// All other files
import { config } from './lib/config';
```

**Benefits:**
- Parse once, use everywhere
- Single point for defaults/fallbacks
- Type safety in one place

## 5. Conditional Context Injection

**Principle:** Load context only when semantically relevant.

**Implementation:**
```typescript
// Guard conditions
if (!prompt || prompt.length < MIN_LENGTH) {
  return; // Skip context injection for trivial prompts
}

// Relevance check
if (!isRelevantToTopic(prompt, contextTopic)) {
  return; // Don't inject unrelated context
}

// Hard limits
const context = searchResults.slice(0, MAX_CHUNKS);
```

**Example:** A documentation retriever:
- Skips requests unrelated to its topic
- Limits optional search snippets to 3 chunks and 2 facts
- Never suppresses mandatory safety instructions based on prompt length

## 6. Reference-Based Context

**Principle:** Store details externally; include brief references only.

**Before (inline):**
```markdown
The API supports the following endpoints:
- GET /catalog - Returns entries with fields id, title, edition, status,
  created_at, updated_at, last_login, preferences...
  [500 more words of API documentation]
```

**After (reference):**
```markdown
API endpoints documented in `knowledge/api.md`.
Key endpoints: GET /catalog, POST /catalog, GET /catalog/:id
```

**When to Reference:**
- Documentation > 100 words
- Schemas/specs that change rarely
- Examples that aren't immediately needed

## 7. Optional Display Defaults

**Principle:** Default optional presentation values, not safety-critical configuration.

```typescript
const label =
  settings.display?.label ??
  process.env.APP_LABEL ??
  'Demo';
```

Keep missing-file, parse and permission errors explicit. Never use a permissive default for credentials, authorization, required inputs or data completeness.

## 8. Bounded Operations

**Principle:** Hard limits prevent unbounded context growth.

```typescript
// Constants at top of file
const MAX_RESULTS = 100;
const MAX_CONTEXT_CHARS = 2000;
const RELEVANCE_THRESHOLD = 0.25;

// Applied in queries
const results = query().limit(MAX_RESULTS);
const context = text.slice(0, MAX_CONTEXT_CHARS);
const relevant = items.filter(i => i.score > RELEVANCE_THRESHOLD);
```

**Critical Limits:**
- Query results: bound each page; paginate when the task needs every row
- Context injection: Character/token cap
- Search results: top N for discovery; expand when evidence is incomplete
- Recursion: Max depth

## Summary: Pattern Priority

When optimizing, apply in this order:

1. **Caching** - Reuse stable prefixes when supported
2. **Structured data** - Compare token counts without dropping meaning
3. **Self-documenting code** - Remove comments that merely repeat code
4. **Centralization** - Prevents N duplications
5. **Conditional loading** - Contextual relevance
6. **References** - Moves bulk content out of path
7. **Defaults** - Simplify optional display values only
8. **Bounds** - Safety net for growth
