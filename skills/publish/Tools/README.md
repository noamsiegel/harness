# publish CLI

## Contents

- [Commands](#commands)
- [Approval and private destinations](#approval-and-private-destinations)
- [Configuration](#configuration)
- [Drive protocol and recovery](#drive-protocol-and-recovery)
- [Transport interface](#transport-interface)
- [Cloudflare application deployment](#cloudflare-application-deployment)
- [Tests](#tests)

## Commands

Run `bun Tools/publish.ts COMMAND` from the skill directory, or use its absolute installed path. No global installation is required. Stdout is AXI-style labeled values and JSON plan records, not provider diagnostics. Success exits 0, execution failure 1, usage/approval refusal 2, approval/input pause 3.

```sh
bun Tools/publish.ts drive report.pdf page.html --destination reviews --dry-run
bun Tools/publish.ts drive report.pdf page.html --destination reviews --approve DIGEST
bun Tools/publish.ts drive --create-video PROJECT --profile drive --destination reviews --dry-run
bun Tools/publish.ts drive --create-video PROJECT --profile drive --destination reviews --replace
bun Tools/publish.ts cleanup --create-video PROJECT --profile drive --dry-run
bun Tools/publish.ts cleanup --create-video PROJECT --profile drive --approve DIGEST
bun Tools/publish.ts pages SITE_DIRECTORY --destination site --dry-run
bun Tools/publish.ts artifact-app APP_SOURCE --app-config PRIVATE_TARGET_JSON --dry-run
```

`drive FILE...`: any nonempty regular files, unique basenames. `--create-video PROJECT --profile drive` instead selects the existing `dist/ID-drive.mp4`, `.srt`, `ID-drive-transcript.txt`, `ID-drive-poster.png`, and optional `ID-cheatsheet.pdf`. It never exports or renders. Review the actual MP4 and optional PDF before first sharing.

Drive flags: `--destination NAME_OR_SHARED_DRIVE_PATH_OR_DRIVE_URL`, `--replace`, `--continue UPLOAD_ID`, `--transport MODULE`, `--project DIR`, `--journal FILE`. Cleanup accepts the same local-file/project/journal/transport selection but never `--replace` or a private approval exemption. A generic file list defaults to the current directory's `.cache/share.json`; use `--journal` for independent bundles. A video always defaults to its project's original `.cache/share.json`.

`pages DIRECTORY_OR_HTML`: `--destination NAME_OR_PROJECT`, `--branch BRANCH` (otherwise configured branch), with an explicit account ID in configuration. The existing project is verified read-only; automatic project creation and server-side Pages functions are refused. A single page is staged as `index.html`; a directory retains its paths. `artifact-app APP_SOURCE`: requires `--app-config PRIVATE_TARGET_JSON`.

Every command accepts `--dry-run`, `--approve DIGEST` and `--help`. Unknown, duplicate and data-plane flags are refused.

## Approval and private destinations

Dry-run prints the exact plan, complete file paths, sizes/content hashes, target IDs and a 20-character SHA-256 plan digest. The agent must obtain approval of that exact plan through the host's approval prompt or an explicit chat reply. Supplying a digest is an attestation by the operator, not a cryptographic proof that a person approved. A changed plan invalidates the digest.

The `private: true` flag must be deliberately set by the user in trusted local configuration. It only exempts uploads and static pages from the first-publish digest, never access changes. It does not configure or prove provider privacy. Drive permissions are still checked. Check the actual Pages production and preview access controls before marking a destination private.

Standing approval applies only to journaled files at the same resolved Drive/folder IDs and matching remote file IDs. A newly added cheat-sheet PDF still needs approval unless the destination itself is configured private. App deploys use a single-use nonce receipt: every redeployment requires a new dry-run and exact approval, even when bytes and destination are unchanged. Dry-runs do not write providers; app dry-runs write a private local plan receipt.

This CLI never exposes artifact load/reload/round/teardown commands. Private targets cannot waive the authoring skill's design approval, trusted same-ID design hash, covering durable export, history comparison or pending-verification block. Do not use static publishing to expose private review datasets or to bypass those guards.

## Configuration

`${XDG_CONFIG_HOME:-~/.config}/publish/config.json`:

```json
{
  "drive": "reviews",
  "pages": "site",
  "restrictedFolders": ["Studio/Restricted"],
  "destinations": {
    "reviews": {"target":"drive", "destination":"Studio/Review files", "private":false, "allowed_domain":"example.com"},
    "personal": {"target":"drive", "destination":"https://drive.google.com/drive/folders/FOLDER_ID", "private":true},
    "site": {"target":"pages", "destination":"example-review", "account_id":"CLOUDFLARE_ACCOUNT_ID", "branch":"production", "private":false}
  }
}
```

Optional `allowed_domain` accepts one exact lowercase domain on a named Drive destination only: no wildcard, leading dot, `@` or scheme. It applies only when selected by name or the publish-configured default name, never raw URLs/paths, legacy defaults or `restrictedFolders`. Dry-run includes `open_to_domain` in the approval digest.

The `drive` and `restrictedDrive` fields in an existing `create-video/config.json` are read-only fallback inputs when their new equivalents are absent. Nothing updates that file or silently marks a migrated destination private. No new default is saved by publishing.

A create-video manifest with `privacy.mode = internal-real-data` additionally needs a nonempty `privacy.optIn` and a destination resolving to the configured Drive default or `restrictedFolders`. Its folder and files always require user/group-only permissions; `allowed_domain` is ignored. Inspect/redact actual capture pixels; a blur flag is not proof of redaction.

## Drive protocol and recovery

Default metadata operations use [gws](https://github.com/googleworkspace/cli): `gws drive files list|get|create --params JSON [--json JSON]`, `permissions list`, `drives list`, and `revisions list|update|delete`. Listings paginate with repeated-token and incomplete-search refusal. Exact-name shared-drive paths reject duplicate/non-folder collisions. Drive file URLs resolve their authoritative single parent; folder URLs also support personal Drive.

Existing parents, newly created folders and existing files are checked before writes; uploaded files are checked after completion. Journal resumes recheck permissions against current configuration. User/group permissions pass; domain permissions pass only with the exact configured `allowed_domain` for unrestricted inputs. Empty, unknown, missing-domain, other-domain and anyone permissions (including discovery-disabled links) fail closed. No permission is changed.

Upstream's [README upload syntax](https://github.com/googleworkspace/cli#multipart-uploads) is `gws drive files create --json JSON --upload FILE`. Its [request implementation](https://github.com/googleworkspace/cli/tree/main/crates/google-workspace-cli/src) uses multipart, not a resumable chunk interface. Therefore metadata uses gws and uploads use Google's [documented resumable protocol](https://developers.google.com/workspace/drive/api/guides/manage-uploads#resumable) directly with `fetch` and a bearer token read only at runtime from `GOOGLE_WORKSPACE_CLI_TOKEN`. Configure gws for the same intended identity. This skill never exports credentials, installs gws globally or writes/prints bearer tokens. Resumable session identifiers are private capabilities: journals are atomic mode-600 files; keep them out of Git.

Chunks are at most 8 MiB, aligned to 256 KiB except the final chunk. The next offset is the provider's acknowledged byte count, never the requested end. Zero/backwards, out-of-chunk, fractional or unaligned acknowledgements fail closed. Completed files require matching ID (for replacements), name, size and MD5, plus an unchanged local MD5. `starting` or `sending` means an uncertain write: inspect the provider session rather than restarting it.

`--replace` is explicit. Journal shape remains `destination`, `driveId`, `folderId`, and `files[]` with `name`, `bytes`, `md5`, `action`, `fileId`, `previousMd5`, `previousRevisionId`, `pinnedRevisionIds`, `phase`, `offset`, `uploadId`, `requestId`, `approvalRequired`, `id`, `webViewLink`. Older upload-only entries without `action` are read as uploads. Optional pending-retention/cleanup fields do not change existing fields. Resolved IDs, not path spelling, own destination identity. Changed exports require completed prior files and confirmed retention pins; no new edit while retention failed.

Each superseded head is looked up by its recorded revision ID and MD5, pinned with `keepForever: true`, then recorded. Never prune to work around the provider's 200-pin limit. Cleanup preflights the entire bundle's local MD5 against every remote head and takes the head ID from file metadata, not revision order. Only approved non-head revisions are deleted; recheck the head before each delete. Video cleanup also removes regular `.cache/video.pre-*.json` and `.cache/export` intermediates, without following symlinks or deleting current exports/narration/chapter caches. Keep iterating files and revisions until the user approves cleanup.

A transport pause exits 3 with `request_id` and optional `approval_url`. Do not repeat the write. Resume a first-upload or unjournaled-replacement request only after explicit confirmation, then rerun the identical command with `--continue UPLOAD_ID` (and `--replace` if applicable). Saved journaled replacement approval requests and retention pins can resume under standing approval. New uploads, unjournaled replacements, revision deletion and input forms never auto-resume. Pending deletion is persisted so reruns report the same request rather than issuing it twice.

## Transport interface

Use `--transport /absolute/module.ts` or `PUBLISH_DRIVE_TRANSPORT`. The explicitly selected module is trusted executable local code, never supplied by an uploaded payload. Export `createTransport()` returning:

```ts
type DriveTransport = {
  call(operation: string, input: Record<string, unknown>): Promise<Record<string, unknown>>;
  resume?(requestId: string): Promise<Record<string, unknown>>;
};
```

Operations and envelopes match `drive.ts`: `drives.driveDrivesList`, `files.driveFilesList|Get|Create`, `permissions.drivePermissionsList`, `revisions.driveRevisionsList|Update|Delete`, `upload.start` and `upload.chunk`. Metadata uses `{path?, query?, body?}`; folder creation uses a base64 JSON `body` for compatibility. Start receives `{name, parentId|fileId, mimeType, size, supportsAllDrives}` and returns `{uploadId}`. Chunk receives `{uploadId, offset, size, base64}` and returns `{status:'incomplete', received}` or `{status:'complete', file:{id,name,size,md5Checksum,webViewLink}}`. Deletion returns `{}` for HTTP 204. No permission mutation operation is supported.

For pauses, import `ApprovalPause` from this installed skill's `Tools/core.ts` and throw `new ApprovalPause(requestId, isApprovalNotInput, approvalUrl?)`. `resume` accepts only a saved request ID and returns the completed operation value; it must never silently treat an input form as approval. The public journal decides when standing approval applies.

## Cloudflare application deployment

Use the create-artifact publisher-interface v1 and its `wrangler.publisher.example.jsonc`. The app source root is its `Tools/app`, not an artifact data bundle. Fill the template from trusted private configuration; local/generated configs and unresolved placeholders are refused. Supply a private target JSON:

```json
{
  "wrangler_config":"wrangler.publisher.jsonc",
  "worker_id":"WORKER_ID",
  "access_app_id":"ACCESS_APP_ID",
  "viewer_emails":["reviewer@example.test"],
  "database_mode":"migrate",
  "migrations_dir":"reviewed-additive-migrations"
}
```

Wrangler config supplies account/Worker identity, D1 `DB`, R2 `FILES`, issuer/audience, nonempty admins/domains, `dist/artifacts/index.js`, `dist/client` and Worker-first `/api/*`. Target files are private operator-owned JSON/JSONC, never accepted from artifact payloads. All resources and the Access app must already exist. The publisher verifies D1/R2 identity and the actual paginated Access policy against explicit viewer emails. It refuses bypass/domain/unknown policies; it does not create policies or broaden access. Provision infrastructure and any policy narrowing separately under explicit target-specific approval.

`CLOUDFLARE_API_TOKEN` is read only in memory for Access/resource verification and inherited by Wrangler. Obtain it through the user's existing credential mechanism, never chat or a checked-in file. No token retrieval is implemented here. Actor/dependency preflight: the operator configures authentication and existing resources; the agent probes the configured target during dry-run; Bun installs/builds; Wrangler migrates/deploys only after exact approval. Missing provider authority blocks deployment without claiming success.

The approved plan binds source, resolved config, schema, migration bytes, resource IDs and Access-policy digest. Build is exactly `bun install --frozen-lockfile`, then `bun run build`, run in a temporary copy of the approved source files, so the build cannot read sibling directories or edits made after approval. The publisher writes an isolated resolved remote config preserving static assets and `/api/*`; it never deploys the generated local configuration. `database_mode: initialize` checks the remote database is empty before applying `worker/schema.sql`; `migrate` applies the reviewed additive migration directory with Wrangler, never resets an existing database. Destructive migration words are refused. Prior versions and data stay; no cleanup or teardown occurs. Receipts persist locally under the app's `.cache`, including failure/possible partial changes. A failed or consumed plan needs a fresh dry-run/approval.

This is application infrastructure deployment, not a complete remote artifact lifecycle client. It does not claim a load UUID, design approval, artifact URL, backup coverage or post-load comparison that it did not produce. Follow the authoring publisher contract before any separate production load/reload/new round/teardown.

## Tests

`cd Tools && bun test` runs offline with invented data, fake gws/Wrangler processes, a fake HTTP transport, and journal fixtures. No live upload, deploy or permission change is part of tests. Critical guards also have mutation tests in `mutation.test.ts`.
