# Build a sandboxed document

Read [Policy](../Policy.md), especially Privacy and Answers, then [the SDK contract](../Tools/README.md#document-sdk).

1. Agree on a short design brief: reader, decision, evidence, answer keys, comments and before/after outcome. Obtain approval through the host's approval prompt or an explicit chat reply before UI work.
2. Reuse [document-starter](../Tools/document-starter/README.md) for React/shadcn pages, or the small [HTML example](../Tools/examples/document/page.html). Keep dependencies installed locally and assets self-contained. Use the [upstream shadcn guidance](https://ui.shadcn.com/docs) instead of vendoring an authoring skill.
3. Declare `kind: "document"`, one HTML `entry`, and any host-readable data files in `artifact.json`. Declare every answerable key and its schema in `items.jsonl`. Keep canonical keys stable and unique in `data-artifact-key` attributes.
4. Bundle `Tools/app/sdk/document.ts` into the HTML entry. Use `createAnswerStore()`, `await store.load()`, `store.save(key, body)` and `installComments(store.bridge)`. Never submit native forms or use direct fetch. Display saved, unsaved and failed-save states. Keep a failed draft visible.
5. For large data, declare plain filenames in the manifest and read with `await store.bridge.file("data.json")`. Keep data outside the HTML so data-only reloads can retain an approved design hash. Never store locked answers in these viewer-readable files.
6. Build and load only on the [local stack](../Tools/README.md#local-stack). Run unit/type checks plus relevant Playwright document, sandbox, answer-first, anchor and layout checks. Verify persistence after refresh, stable key navigation, source jumps, text-selection comments, detached-thread recovery and light/dark reflow at desktop sizes and 90-150% zoom.
7. Show local screenshots. Run the target-bound `digest`, obtain the user's approval of those exact artifact/entry bytes, then follow [deployed operations](run-artifact.md#deployed-operations). Use the [publisher handoff](publisher-interface.md) only when infrastructure must be deployed or changed.

## Decision lists

For a list of independent decisions, reuse `Tools/app/src/components/decision-list.tsx` and the starter's `decision-example.tsx`. Keep one canonical decision key and a distinct vote key per item. Put each recommendation beside its field, clickable to adopt, with its source or an explicit unresolved-evidence state. Keep the current item and save action visible without shrinking text. A ranking task is not a decision list.

## Local review loop

`installComments` keeps quote comments and adds element annotations, tab-scoped unsent notes, author-declared change stepping and advisory layout findings. Native controls remain interactive. Saved comments still use the host/Worker's append-only storage and answer-first visibility; queued notes are a separate local delivery channel.

### Stable element targets

Use `data-artifact-key` for stable blocks, `data-node` or an authored `id` for diagram nodes, and `data-row-key` on table rows. Give cells a `data-column-key`, or `headers` pointing to exactly one authored header ID. Labels come from that header, never the current sort position. Merged grids omit the readable cell label. Unkeyed or ambiguous targets remain visibly detached rather than acquiring invented positional identities. Click an element, then Comment; selecting text still creates the existing `TextQuoteSelector`.

### Author-declared changes

Put an optional `revisions.json` beside the starter source. Its bundler validates and copies it beside the entry and declares it in `artifact.json`. For hand-built bundles, put it at `files/revisions.json` and declare `"files":{"revisions.json":{}}`. The registry is author-owned:

```json
{"schema":"artifact-revisions/1","revision":"Draft two","changes":[{"key":"summary","kind":"updated","summary":"Clarified the source"}]}
```

Mark the corresponding block with `data-artifact-change="summary"`. Use `added`, `updated` or `removed`; retain a marked explanatory placeholder for a removed block. The drawer says "Author-declared changes, not a computed diff" and pairs words with solid, dashed and double outlines. Missing or ambiguous marked blocks are reported, never guessed. Lazy documents can handle `artifacts-change` with `{key,kind,summary}` to reveal the block; the SDK waits two animation frames before resolving it. The starter already handles its existing section keys.

### Send, take and account for every note

Start the local stack with `ARTIFACTS_REVIEW_PROJECT` set to the reviewed project's absolute directory:

```sh
export ARTIFACTS_REVIEW_PROJECT="$PWD" # Run at the reviewed project's root.
cd /path/to/create-artifact/Tools/app
bun run dev
```

Keep `.review/` gitignored in the reviewed project. The server binds loopback only and accepts same-origin JSON requests; it stamps the artifact reference itself. No hosted Worker gets filesystem authority.

Queue notes, select the notes to deliver, then Send. Drafts and the retry ID live in the host tab's `sessionStorage`, scoped by artifact, round and verified viewer, not in the opaque document's storage. A failed Send retains editable notes. Retry sends the frozen original batch with its original ID; edits made after failure remain unsent for a later batch. An acknowledged batch is not proof that a consumer read it or acted on it. No page action, saved answer, comment, batch or disposition is approval. Approval stays the host's approval prompt or an explicit chat reply.

From the reviewed project's root, call the skill's CLI by its installed path:

```sh
bun /path/to/create-artifact/Tools/artifacts.ts review take
# Deliver the printed batch. On delivery failure:
bun /path/to/create-artifact/Tools/artifacts.ts review restore BATCH_UUID
# After handling every item, record its actual outcome:
bun /path/to/create-artifact/Tools/artifacts.ts review done BATCH_UUID --item N1=applied --item 'N2=needs-evidence:Missing source'
bun /path/to/create-artifact/Tools/artifacts.ts review status
```

Send atomically writes `.review/outbox/<id>.json`, schema `review-batch/1`: `{schema,id,source:{skill:"create-artifact",ref:artifactId},createdAt,final,items:[{id,target,text}]}`. Batch UUIDs deduplicate across `outbox/`, `taken/` and `done/`. `take` atomically moves the oldest batch to `taken/` and prints at most one validated batch (100 items, 256 KiB maximum); an empty queue is explicit. `restore` returns that exact taken batch after failed delivery. `done` stores per-item `applied`, `declined` or `needs-evidence` dispositions with optional reasons (2000 characters maximum). Partial receipts remain incomplete. `status` lists pending/taken batches and missing item IDs, exiting 1 until all submitted items have dispositions; malformed storage exits 2.

`Tools/review-outbox.ts` is the harness-neutral integration point: `enqueueReview(project, batch)` returns `{id,deduplicated}`; `runReviewCli(project,args)` returns `{output,exitCode}`; `validReviewBatch(value)` validates incoming batches. All are dependency-free except standard Node APIs. Adapters own delivery and must restore a taken batch when delivery fails. No adapter is bundled. A crashed local filesystem operation can leave `.review/.lock`; remove that directory only after confirming its process has stopped. Keep review files private and retain them until their outcomes are accounted for.

The bridge caps tab drafts and submitted note content at 200000 characters. Send a smaller selection before reaching that limit; storage failures are visible and do not erase in-memory edits.

### Advisory layout findings

Check layout runs the same detector implementation used by `Tools/app/scripts/shots.ts`, with locally bundled axe, after fonts are ready. Findings are `open`, reviewer-selected `queued`, `recurring` after a later failed recheck, or `resolved`. Resolution requires a strictly newer full check at the exact same width, height and zoom. A partial check, viewport change or old result cannot resolve a finding. Queue finding adds an ordinary unsent note; neither the finding lifecycle nor a clean advisory check replaces screenshot, accessibility, design-approval or publisher gates.
