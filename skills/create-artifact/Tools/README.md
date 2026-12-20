# Artifact tools

## Contents

- [Local stack](#local-stack)
- [Bundles and forms](#bundles-and-forms)
- [Document SDK](#document-sdk)
- [Commands](#commands)
- [Checks](#checks)
- [Design loop](#design-loop)
- [Publisher boundary](#publisher-boundary)

## Local stack

Requires Bun 1.4+, Node.js 22.12+ and the pinned dependencies in `app/package.json`. No cloud credentials or account are needed. Run from the skill root:

```sh
cd Tools/app
bun install --frozen-lockfile
bun run dev:setup
bun run dev
```

In another terminal, from the skill root:

```sh
bun Tools/artifacts.ts load Tools/examples/dummy --config Tools/app/dev/app.json
```

Open the reported local URL. Vite runs the Worker with local D1/R2 emulation. Its development-only Access stub signs a disposable assertion as `dev@example.com`; the Worker's normal identity verification still executes. `DEV_EMAIL=reviewer@example.com bun run dev` chooses another fabricated reviewer. Never use the stub outside loopback or with real credentials. `ARTIFACTS_DEV_PORT=5299` moves Vite, the stub issuer and the default config URL together. Keep the same value for every terminal in that stack.

`dev:setup` initializes local schema without erasing existing state. Local state lives in ignored `.wrangler/`. Do not delete it to refresh a page. Use a private output directory for real-data work and follow [Policy](../Policy.md). Browser tests use isolated disposable state and refuse an occupied test port rather than reusing an author's stack.

## Bundles and forms

A bundle contains:

```text
artifact.json          Stable ID, title, form/layout or document entry
items.jsonl            One validated answer unit per line, unique stable key
files/                 Source PDF/HTML/text/image files; document entry/data
files.json             Optional filename -> s3:// source map
```

Start from [dummy/artifact.json](examples/dummy/artifact.json) and [dummy/items.jsonl](examples/dummy/items.jsonl). They contain only fabricated records and exercise field confirmation, recorded reviewer votes, evidence, missing-value flags, dependent choices, per-kind rules, exact item-sourced options and context tables. Do not treat these invented input schemas as a real data adapter.

The adjudication composition uses `form.fields` with `type: "json"`, `from_choice`, a typed object schema and recorded `item.options`. Advisory panels are not votes. Preserve original vote/evidence lineage in `item.data`; do not infer a vote from an option index or note. Declaration-driven display rules classify data as shown, on demand or hidden. Unknown declared-path coverage fails validation rather than exposing technical fields accidentally.

Use one answer key per independent decision, not per raw data record. For per-row detail use the SDK's answer chunk support. `load` estimates six D1 row writes per key and refuses estimates above 20,000 by default. `--allow-writes N` is an explicit budget override, not a reason to model every raw row as a decision.

## Document SDK

[SDK source](app/sdk/document.ts), [protocol](app/sdk/protocol.ts), [starter](document-starter/README.md), [small HTML example](examples/document/page.html).

Declare `kind: "document"`, one `entry` HTML filename and optional `files` manifest in `artifact.json`. Declare answerable keys/schemas in `items.jsonl`. Build the SDK into a single self-contained entry; generated output stays ignored.

```ts
import { createAnswerStore, installComments } from "./path/to/app/sdk/document";
const store = createAnswerStore<{ choice: string }>();
const answers = await store.load();
await store.save("question-one", { choice: "agree" });
installComments(store.bridge);
const text = await store.bridge.file("data.json");
```

Place `data-artifact-key="question-one"` on the corresponding block. The host supplies identity, round, appearance and all persistence through the bridge. The page may not submit forms, fetch directly, choose an identity or rely on page storage as its hosted answer store. Preview storage in the starter is only for fabricated standalone local previews.

A declared data file example is `"files":{"data.json":{}}`. Only non-entry UTF-8 plain text, HTML text or JSON up to 1 MiB is readable; a mounted page accepts at most 32 distinct names and deduplicates reads/refusals. Private/server-only files, traversal, queries and undeclared names fail with `ArtifactFileRefused` / `file_refused`. Do not put locked reviewer answers in readable data files.

The iframe uses `sandbox="allow-scripts"`, never same-origin or popups. CSP and the source/origin/version-checked bridge keep its authority bounded. Answers unlock a key's tally and keyed comments only after the viewer saves in the current round. Selection comments retain stored quotes and support detached-anchor recovery.

Rebuild the small example with `bun Tools/examples/document/build.ts`. For the full starter use its own build command; neither generated entry is committed.

## Commands

Use `bun Tools/artifacts.ts --help` for exact arguments. All network commands refuse non-local targets, including reads. The default config is `Tools/app/dev/app.json`, resolved relative to the tool. `ARTIFACTS_CONFIG` or `--config FILE` selects another local config with a `url` field.

- `load DIR`: validate and stage definition, files and changed items, then activate membership atomically. Preserve the same ID for refresh. A successful response contains the load UUID and counts.
- `merge --out DIR IN_DIR IN_DIR...`: combine byte-identical definitions with disjoint keys; refuse conflicting files or existing output before writing.
- `status`: local inventory.
- `export ID --map FILE --out FILE [--all] [--raw FILE]`: full raw backup plus template-mapped JSONL. Document comments have a separate `.comments.jsonl` file. Exports are private mode 600.
- `new-round ID`: fresh local answers at the same ID, only after a covering export.
- `teardown ID --retire-id ID`: intentionally delete local page data after a covering export. Never a refresh command. `load DIR --revive` restores a retired local ID with new supplied content, not its former answers.
- `reload-check.ts --help`: synthetic local same-ID history preservation proof. Requires fabricated bundles, a new `reload-check-*` ID and private output.

The export map is JSON with values such as `$item.key`, `$answer.fields`, `$email`, `$created_at`, `$round`, `$answer_id`; `$$text` escapes a literal leading dollar sign. See [mapper](lib/export-map.ts) and [tests](test/export-map.test.ts) for supported forms. Default mapped export keeps the latest answer per reviewer in the current round; `--all` preserves superseded answers and prior rounds. Raw export always preserves all rows.

Element annotations, author-declared round changes, feedback Send with `review take|restore|done|status`, per-note dispositions and layout findings are described in [Local review loop](../Workflows/build-document.md#local-review-loop).

## Checks

Install once while dependency access is available. The commands below then run without cloud access, live upstream comparisons or real data. Set `WRANGLER_SEND_METRICS=false` to disable Wrangler telemetry.

From `Tools/app` (the app typecheck includes browser-check scripts that import the document starter's dependencies, so install both first):

```sh
bun install --frozen-lockfile
(cd ../document-starter && bun install --frozen-lockfile)
WRANGLER_SEND_METRICS=false bun run typecheck
bun test ../test
```

`bun test` covers Worker identity/authorization, validation, append-only database rules, rounds/deletion guards, staging, reload history, export mapping, bridge contracts and UI helpers. It does not require a browser. Test fixtures use local fake D1/R2 or disposable local HTTP servers. No production endpoint is contacted. The former network-only UI-upstream comparison is not part of the offline test runner.

The browser checks use the installed Playwright Chromium, not a personal profile or host-specific launcher. Browser installation is a separate connected prerequisite:

```sh
bunx --no-install playwright install chromium
(cd ../document-starter && bun run build)
WRANGLER_SEND_METRICS=false bunx --no-install playwright test --config scripts/playwright.config.ts
```

Files ending `.pw.ts` require Chromium. They cover real local Worker/UI interaction, document sandbox restrictions, SDK anchors, decision-list reflow, theme contrast, screenshots, layout and accessibility. They are deliberately not named `.test.ts`, so plain Bun tests never collect them. Screenshots are local review candidates, not automatically approved reference images. Reports, traces, candidates, generated bundles and dependency directories are ignored.

`bun run build` typechecks and creates Worker/static assets for a publisher handoff. It is not a remote operation. Optional focused mutation checks are exposed by `bun Tools/check-safety.ts --help`; run only the relevant safety slice, not an unbounded mutation campaign.

## Design loop

1. Approve the brief before UI work.
2. Reuse the existing composition with invented examples. Keep source evidence and recommendations beside their fields.
3. Run plain tests/typecheck, then the relevant browser checks. `bun run shots --out PRIVATE_DIR` captures the local viewport/zoom matrix using isolated Playwright. Never aim automated captures at a real shared page.
4. Inspect screenshots, console/network failures, geometry, keyboard access, font floors, targets and serious/critical axe findings. Fix the cause rather than suppressing a gate.
5. Show the user the exact screenshots, obtain design approval and bind it to the artifact/entry bytes. A screenshot capture or passing test is not human approval.

## Publisher boundary

The [publisher interface](../Workflows/publisher-interface.md) defines build outputs, configuration placeholders, approval/hash/backup/access gates and the required receipt. This skill stops at that handoff. It contains no remote control-plane commands, distribution workflow or remote deletion instructions.
