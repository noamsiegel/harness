# Build a sandboxed document

Read [Policy](../Policy.md), especially Privacy and Answers, then [the SDK contract](../Tools/README.md#document-sdk).

1. Agree on a short design brief: reader, decision, evidence, answer keys, comments and before/after outcome. Obtain approval through the host's approval prompt or an explicit chat reply before UI work.
2. Reuse [document-starter](../Tools/document-starter/README.md) for React/shadcn pages, or the small [HTML example](../Tools/examples/document/page.html). Keep dependencies installed locally and assets self-contained. Use the [upstream shadcn guidance](https://ui.shadcn.com/docs) instead of vendoring an authoring skill.
3. Declare `kind: "document"`, one HTML `entry`, and any host-readable data files in `artifact.json`. Declare every answerable key and its schema in `items.jsonl`. Keep canonical keys stable and unique in `data-artifact-key` attributes.
4. Bundle `Tools/app/sdk/document.ts` into the HTML entry. Use `createAnswerStore()`, `await store.load()`, `store.save(key, body)` and `installComments(store.bridge)`. Never submit native forms or use direct fetch. Display saved, unsaved and failed-save states. Keep a failed draft visible.
5. For large data, declare plain filenames in the manifest and read with `await store.bridge.file("data.json")`. Keep data outside the HTML so data-only reloads can retain an approved design hash. Never store locked answers in these viewer-readable files.
6. Build and load only on the [local stack](../Tools/README.md#local-stack). Run unit/type checks plus relevant Playwright document, sandbox, answer-first, anchor and layout checks. Verify persistence after refresh, stable key navigation, source jumps, text-selection comments, detached-thread recovery and light/dark reflow at desktop sizes and 90-150% zoom.
7. Show local screenshots. Record exact artifact/entry bytes and the user's design approval. Return the bundle and [publisher handoff](publisher-interface.md); do not perform a remote operation.

## Decision lists

For a list of independent decisions, reuse `Tools/app/src/components/decision-list.tsx` and the starter's `decision-example.tsx`. Keep one canonical decision key and a distinct vote key per item. Put each recommendation beside its field, clickable to adopt, with its source or an explicit unresolved-evidence state. Keep the current item and save action visible without shrinking text. A ranking task is not a decision list.
