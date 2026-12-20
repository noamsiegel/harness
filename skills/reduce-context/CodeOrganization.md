# Code Organization for Low Context

File structure, modularity, and naming conventions that minimize context overhead.

## File Size Guidelines

| File Type | Target | Warning | Refactor |
|-----------|--------|---------|----------|
| Source files | <300 lines | 300-500 | >500 |
| Config files | <100 lines | 100-200 | >200 |
| Test files | <400 lines | 400-600 | >600 |
| Documentation | <500 words | 500-1000 | >1000 |

**Why these limits:**
- Smaller files = selective loading
- Focused files = relevant context only
- Split files = parallel processing possible

## Directory Structure

### Flat Over Deep

```
// Good: Flat structure (max 2 levels)
src/
  auth.ts
  users.ts
  api.ts
  utils/
    dates.ts
    strings.ts

// Bad: Deep nesting
src/
  features/
    auth/
      services/
        handlers/
          authHandler.ts
```

**Rule:** Maximum 2 directory levels from project root.

### Colocation Over Separation

```
// Good: Related files together
components/
  Button/
    Button.tsx
    Button.test.tsx
    Button.styles.ts

// Bad: Separated by type
components/
  Button.tsx
tests/
  components/
    Button.test.tsx
styles/
  components/
    Button.styles.ts
```

**Rule:** Tests and styles next to implementation.

## Module Design

### Single Responsibility

Each module should answer one question:

```typescript
// Good: One responsibility
// auth.ts - "How do we authenticate?"
export function login() { ... }
export function logout() { ... }
export function validateToken() { ... }

// Bad: Multiple responsibilities
// utils.ts - "Everything else"
export function login() { ... }
export function formatDate() { ... }
export function calculateTax() { ... }
```

### Clear Interfaces

```typescript
// Good: Explicit public API
// index.ts (barrel file)
export { login, logout } from './auth';
export { formatDate } from './dates';

// Bad: Expose everything
export * from './auth';
export * from './dates';
export * from './internal';  // Leaking internals
```

### Dependency Direction

```
// Good: Clear dependency flow
lib/           <- No dependencies
  config.ts
  logger.ts
services/      <- Depends on lib/
  auth.ts
  users.ts
handlers/      <- Depends on services/
  api.ts
```

## Naming Conventions

### Files

| Type | Convention | Example |
|------|------------|---------|
| Source | camelCase or kebab-case | `authService.ts` |
| Components | PascalCase | `UserCard.tsx` |
| Constants | SCREAMING_SNAKE | `API_ENDPOINTS.ts` |
| Config | lowercase | `config.json` |

### Functions

```typescript
// Verbs for actions
createUser()
validateInput()
fetchData()

// Predicates for booleans
isValid()
hasPermission()
canAccess()

// Getters for retrieval
getUserById()
getConfig()
```

### Variables

```typescript
// Descriptive over short
const userAuthenticationToken = '...';  // Clear
const uat = '...';                       // Cryptic

// Boolean prefixes
const isLoading = true;
const hasErrors = false;
const canSubmit = true;

// Collections are plural
const users = [];
const itemMap = new Map();
```

## Import Organization

### Order

```typescript
// 1. Node built-ins
import { readFileSync } from 'fs';
import path from 'path';

// 2. External packages
import express from 'express';
import { z } from 'zod';

// 3. Internal absolute imports
import { config } from '@/lib/config';
import { logger } from '@/lib/logger';

// 4. Relative imports
import { validateUser } from './validation';
import type { User } from './types';
```

### Minimize Imports

```typescript
// Good: Import what you need
import { readFileSync } from 'fs';

// Bad: Import everything
import * as fs from 'fs';  // Larger bundle, more context
```

## Configuration Files

### settings.json Pattern

```json
{
  "display": {
    "label": "Demo catalog"
  },
  "limits": {
    "maxResults": 100,
    "maxTokens": 2000
  }
}
```

**Rules:**
- JSON for structured config (not YAML prose)
- Flat where possible
- Group related settings
- No comments (use separate docs)

### Environment Variables

```bash
# Good: Minimal, essential
DATABASE_URL=...
API_KEY=...

# Bad: Everything in env
DATABASE_URL=...
DATABASE_POOL_SIZE=...
DATABASE_TIMEOUT=...
DATABASE_RETRY_COUNT=...
# (Put these in config file instead)
```

## Documentation Location

### In-Code vs External

| Documentation Type | Location | Example |
|-------------------|----------|---------|
| API contracts | In-code (types) | TypeScript interfaces |
| Usage examples | External | README.md, examples/ |
| Architecture | External | docs/architecture.md |
| Inline explanation | Avoid | (use meaningful names) |

### README.md Template

```markdown
# Project Name

One-line description.

## Quick Start

\`\`\`bash
bun install
bun run dev
\`\`\`

## Commands

| Command | Purpose |
|---------|---------|
| `bun run dev` | Start dev server |
| `bun run build` | Production build |
| `bun run test` | Run tests |

## Structure

\`\`\`
src/
  lib/     - Shared utilities
  api/     - API handlers
  types/   - TypeScript types
\`\`\`
```

**Target:** <200 words. Link to detailed docs.

## Repository instructions (AGENTS.md or host equivalent)

### Optimal Structure

```markdown
# Project Name

One-line context.

## Commands
- build: `bun run build`
- test: `bun run test`
- deploy: `bun run deploy`

## Code Style
- TypeScript strict mode
- ES modules
- Prefer composition

## Key Files
- `src/index.ts` - Entry point
- `src/config.ts` - Configuration
```

### Rules

| Rule | Limit |
|------|-------|
| Total instructions | <200 |
| Project context | 1 line |
| Commands | Exact, not explained |
| Preferences | What linters can't enforce |

**Don't include:**
- Linter-enforceable rules
- Obvious conventions
- Repeated information
- Full documentation

## Summary Checklist

- [ ] Files under 300 lines (source) / 500 words (docs)
- [ ] Max 2 directory levels
- [ ] Single responsibility per module
- [ ] Clear, descriptive naming
- [ ] Organized imports (built-in → external → internal → relative)
- [ ] JSON config over YAML prose
- [ ] README under 200 words
- [ ] Repository instructions focused on essential project rules
