# Record architectural decisions

Use the project's existing ADR convention. If none exists, use sequential files such as `docs/adr/0001-short-title.md` and create the directory only when a decision merits a record.

## Offer an ADR when all three apply

- The choice is hard to reverse.
- It would surprise a future reader without its context.
- Real alternatives had meaningful tradeoffs.

A rejected architecture candidate can qualify when recording its load-bearing reason will stop future reviews repeating the same suggestion. Ephemeral timing preferences and obvious choices do not need an ADR.

## Minimal record

```markdown
# Keep ordering and fulfillment asynchronous

Ordering publishes an accepted-order event. Fulfillment processes it asynchronously because delivery may pause independently. This preserves order intake during fulfillment outages, at the cost of eventual status updates.
```

State the context, decision, and reason in a short paragraph. Add status, rejected alternatives, and consequences only when useful. Record unexpected constraints and explicit non-goals; do not turn the ADR into an implementation diary.

Use the next available number without overwriting another decision. Before recording an accepted decision, confirm it has actually been selected through the host's approval prompt or an explicit chat reply. A review recommendation is not an accepted ADR.
