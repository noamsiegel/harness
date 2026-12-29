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

Use `bun Tools/artifacts.ts --help` for exact arguments. Without `--target`, every network operation accepts only local loopback URLs. The default config is `Tools/app/dev/app.json`; `ARTIFACTS_CONFIG` or `--config FILE` selects another config. A named deployed target must come from its `targets` object.

- `load DIR`: validate and stage definition, files and changed items, then activate membership atomically. Preserve the same ID for refresh. A successful response contains the load UUID and counts.
- `merge --out DIR IN_DIR IN_DIR...`: combine byte-identical definitions with disjoint keys; refuse conflicting files or existing output before writing.
- `status`: inventory on the selected target.
- `export ID --map FILE --out FILE [--all] [--raw FILE]`: validate the map, atomically save a full raw backup, then write template-mapped JSONL. Without `--raw`, the backup is `OUT.raw.json`. Its path is printed even if mapping or a derived output fails, and successful JSON output includes `raw_out`. Raw, mapped and comment paths must be distinct. Document comments also have a `.comments.jsonl` file. Outputs are private mode 600; failed writes preserve the previous file.
- `new-round ID`: fresh answers at the same ID, after automatically saving and verifying a fresh full backup. Remote use also requires `--confirm-round ID`.
- `teardown ID --retire-id ID`: intentionally delete page data only after automatically saving and verifying a fresh full backup. Never a refresh command. `load DIR --revive` restores a retired ID with supplied content, not its former answers.
- `reload-check.ts --help`: synthetic local same-ID history preservation proof. Requires fabricated bundles, a new `reload-check-*` ID and private output.

The export map is JSON with values such as `$item.key`, `$answer.fields`, `$email`, `$created_at`, `$round`, `$answer_id`; `$$text` escapes a literal leading dollar sign. See [mapper](lib/export-map.ts) and [tests](test/export-map.test.ts) for supported forms. Default mapped export keeps the latest answer per reviewer in the current round; `--all` preserves superseded answers and prior rounds. Raw export always preserves all rows.

Local round/teardown backups are saved under `.artifacts-state/backups` beside the selected config. Both local and deployed destructive commands bind the exact verified export ID using the existing `export-binding-v1` Worker capability; an export recorded by a failed CLI invocation cannot authorize them. Older Workers without that capability are refused. The CLI proves its own save, not storage on another client's machine; the Worker API itself has no disk-acknowledgement protocol.

Element annotations, author-declared round changes, feedback Send with `review take|restore|done|status`, per-note dispositions and layout findings are described in [Local review loop](../Workflows/build-document.md#local-review-loop).

## Deployed targets

The existing deployed Worker must match this skill's API. The separate publisher deploys its infrastructure and verifies Access policies, issuer/audience and administrator/domain variables. This CLI never modifies them. Keep config, approval state, backups and source bundles outside Git on private durable storage. Do not use a temporary directory for production state.

```json
{
  "url": "http://localhost:5199",
  "targets": {
    "review": {
      "url": "https://review.example.com",
      "state_dir": "./private-state",
      "auth": { "type": "cloudflared" }
    }
  }
}
```

`state_dir` resolves relative to the config file; it defaults to `.artifacts-state` beside that file. The local top-level `url` is never promoted to a remote target. Unknown target names fail closed. Deployed URLs must be HTTPS origins without credentials, queries or paths. HTTP loopback is accepted only so isolated fake-Worker tests can exercise the same remote gates; a named loopback target still requires approval and authentication.

For user identity, sign in separately with `cloudflared access login -app=https://review.example.com`. The CLI runs exactly `cloudflared access token -app=URL`, captures both output streams and keeps the token only in memory. It does not open a login browser, write a token or print credential-command diagnostics.

For [Access service tokens](https://developers.cloudflare.com/cloudflare-one/access-controls/service-credentials/service-tokens/), choose:

```json
{ "type": "service-token", "client_id_env": "CF_ACCESS_CLIENT_ID", "client_secret_env": "CF_ACCESS_CLIENT_SECRET" }
```

Those environment names are the defaults and may be omitted. Populate them through the user's secret manager without exposing values. The CLI sends `CF-Access-Client-Id` and `CF-Access-Client-Secret`, never stores them and never prints remote response bodies on errors. The publisher must separately approve/configure the exact service ID in an Access Service Auth policy and `SERVICE_TOKEN_ADMINS`. This optional Worker CSV defaults to no service access. Its signed `common_name` is verified using the [Access application-token contract](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/application-token/#service-token-authentication); administrative audit records say `service:CLIENT_ID`, never a human email. Service identities cannot read or submit reviewer routes.

Run `digest DIR --config PRIVATE_CONFIG --target review`. Show the exact `artifact-design-v1` digest, target, artifact ID and reviewed local screenshots through the host's approval prompt or chat. Record the user's approval, then run `load DIR --config PRIVATE_CONFIG --target review --approve DIGEST`. The flag is an assertion of that externally recorded approval, not proof of human provenance by itself.

The digest includes the version label and length-framed target URL, artifact ID, exact definition bytes, and document entry name/bytes. Only item rows and non-entry data may change without fresh approval. Same-ID reloads without `--approve` require a matching saved digest, a fresh verified private raw backup and exact post-load answer/comment/round preservation. A pending verification block survives restarts. A changed design, new ID/target or revival requires fresh approval. Remote entries must exist locally; data/source files may still use S3.

Mutations use a per-target/artifact exclusive state lock. A crash retains its PID record; investigate the owner and pending state before removing a proven stale lock. Never remove live locks, approval state or backups to defeat a refusal. Serialize cross-machine operations too: a local lock does not coordinate different state directories.

New/revived pages require explicit nonempty `allow` lists. Existing or retained audience restrictions may only narrow, never widen during load, even with design approval. Retain private state after teardown; revival without evidence of the old audience is refused. Infrastructure policy changes go through the publisher, never a page refresh.

After separate explicit approval of the target and destructive operation, run `new-round ID --confirm-round ID` or `teardown ID --retire-id ID` with the same config/target. The CLI saves a fresh covering raw backup before either request. The Worker binds that backup's exact export ID atomically, so another client's export cannot authorize deleting unbacked rows. Older Workers without export-binding capability are refused. Keep original source bundles too: answer exports do not copy R2 source-file bytes.

## Checks

Install once while dependency access is available. The commands below then run without cloud access, live upstream comparisons or real data. Set `WRANGLER_SEND_METRICS=false` to disable Wrangler telemetry.

From `Tools/app` (the app typecheck includes browser-check scripts that import the document starter's dependencies, so install both first):

```sh
bun install --frozen-lockfile
(cd ../document-starter && bun install --frozen-lockfile)
WRANGLER_SEND_METRICS=false bun run typecheck
bunx --no-install tsc --ignoreConfig --noEmit --strict --skipLibCheck \
  --module preserve --moduleResolution bundler --target esnext --types bun \
  --typeRoots ./node_modules/@types ../artifacts.ts \
  ../test/remote-target.test.ts ../test/remote-mutations.test.ts
bun test ../test
```

The explicit CLI check uses the app's installed Bun types; these sibling files are outside the app's build project. `remote-mutations.test.ts` runs the focused remote regressions against isolated broken implementations and requires assertion failures, not import or syntax errors.

`bun test` covers Worker identity/authorization, validation, append-only database rules, rounds/deletion guards, staging, reload history, export mapping, bridge contracts and UI helpers. Named-target tests exercise the real Worker with fake D1/R2 behind an isolated loopback Access stub, plus byte-bound approval, durable backups, persistent reload blocks, service/user transport and export-bound races. No production endpoint is contacted. The former network-only UI-upstream comparison is not part of the offline runner.

The browser checks use the installed Playwright Chromium, not a personal profile or host-specific launcher. Browser installation is a separate connected prerequisite:

```sh
bunx --no-install playwright install chromium
(cd ../document-starter && bun run build)
WRANGLER_SEND_METRICS=false bunx --no-install playwright test --config scripts/playwright.config.ts
```

Files ending `.pw.ts` require Chromium. They cover real local Worker/UI interaction, document sandbox restrictions, SDK anchors, decision-list reflow, theme contrast, screenshots, layout and accessibility. They are deliberately not named `.test.ts`, so plain Bun tests never collect them. Screenshots are local review candidates, not automatically approved reference images. Reports, traces, candidates, generated bundles and dependency directories are ignored.

`bun run build` typechecks the shipped app and Worker and creates Worker/static assets for a publisher handoff; it reads only files inside `Tools/app` and the app's own dependencies (`bun install --frozen-lockfile` there), which is the publisher contract: publishers build an isolated copy of the approved app directory. `bun run typecheck` also covers the dev and browser-check scripts. It is not a remote operation. Optional focused mutation checks are exposed by `bun Tools/check-safety.ts --help`; `--answer-persistence` exercises private exports, local teardown, cleared draft choices and delayed form saves against isolated broken implementations, including the real local browser app. Run only the relevant safety slice, not an unbounded mutation campaign.

## Design loop

1. Approve the brief before UI work.
2. Reuse the existing composition with invented examples. Keep source evidence and recommendations beside their fields.
3. Run plain tests/typecheck, then the relevant browser checks. `bun run shots --out PRIVATE_DIR` captures the local viewport/zoom matrix using isolated Playwright. Never aim automated captures at a real shared page.
4. Inspect screenshots, console/network failures, geometry, keyboard access, font floors, targets and serious/critical axe findings. Fix the cause rather than suppressing a gate.
5. Show the user the exact screenshots, obtain design approval and bind it to the artifact/entry bytes. A screenshot capture or passing test is not human approval.

## Publisher boundary

The [publisher interface](../Workflows/publisher-interface.md) defines infrastructure build outputs, private identity configuration and deployment approval. A publisher deploys the Worker, D1/R2 bindings and Access policy. Return to this CLI for production loads, same-ID reloads, export, new rounds, revival and page teardown. Whole-app destruction remains an independently approved infrastructure operation.
