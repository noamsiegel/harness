# Inventory actual comments on the head

1. Use the repository's review/shepherd tool to obtain a fresh head-bound snapshot. Read inline threads, review bodies and conversation comments. An empty thread list, reviewDecision, a label or a single bot approval is not the inventory.
2. Enumerate bot findings, unanswered threads and decisions needing the author. Retain comment IDs, original authors, source links and whether each finding still applies to the current head. Account for outdated/resolved threads without treating them as current approval.
3. Lead with a current-head blocker, not an unpublished local fix. Inspect the tool's next action; use its recovery/reviewer-request procedure. A waiting mode signals action, not approval. Only reviewers clear their own verdicts.
4. Show the actual source-linked finding, relevant diff and before -> after evidence, not just a claim that feedback was handled.
5. Record `inventoried` with full `head`, HTTPS `pr_url`, `inline_threads`, `review_bodies`, `conversation_comments`, `bot_findings`, `unanswered_threads` and `needs_author`; check. For an empty set retain the producer's observed empty result, not an omitted field.
