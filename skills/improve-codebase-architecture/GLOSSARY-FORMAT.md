# Record domain vocabulary

Follow the project's existing glossary layout. Prefer a root `GLOSSARY.md` for one context and an existing glossary map for multiple contexts. If the project uses `CONTEXT.md` for this purpose, preserve that convention rather than migrating it during a review.

Create a glossary lazily, only after a durable domain concept has been resolved within the authorized scope.

## Entry format

```markdown
# Ordering

Receives and tracks customer orders.

## Language

**Order:** A customer's request for specified items.
_Avoid_: Purchase, transaction

**Invoice:** A request for payment after delivery.
_Avoid_: Bill, payment request
```

Pick one term for each concept and name misleading synonyms under `_Avoid_`. Definitions should say what the concept is in one or two sentences. Keep implementation details and general programming vocabulary out of domain definitions.

Group naturally related terms when useful. In a multi-context project, the map names each context, its glossary location, and important relationships. Resolve context ownership before adding a term to the wrong glossary.
