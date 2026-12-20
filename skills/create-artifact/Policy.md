# Sensitive-data policy

## Scope

This is a baseline a deployment may tighten, never silently relax. Local loopback is the default. Remote data operations require an explicit configured `--target NAME`, HTTPS and Access authentication. The local Worker, database and object store are emulators, not a secure shared service. Do not expose the local port or identity stub to a network. Use invented data by default.

## Architecture

The app has a Worker API, D1 persistence, R2 file storage, a React UI and a sandboxed document SDK. Each artifact is a stable namespace. The local Access plugin signs disposable development assertions so the same Worker identity checks execute locally. It is excluded from builds.

A separate publisher supplies remote infrastructure and its identity/access policy. This CLI operates the deployed Worker's data routes, never the cloud control plane. See [the publisher interface](Workflows/publisher-interface.md).

## Identity

- Use the verified Access assertion, pinned audience and issuer, expiry and explicit allowed domains. A plain email header must agree with the verified assertion.
- Restrict administration to `ADMINS`; artifact `allow` may narrow viewer access further. Missing identity or an empty domain list fails closed.
- The Worker writes each answer/comment email and creation time. Reject top-level identity fields from document bodies. Page timestamps are payload, never authoritative metadata.
- Review forms expose the viewer's answers and agreement counts. Documents initially expose only the viewer's latest answers. A key's tally, other answers and keyed comments unlock after that viewer saves an answer to the key in the current round, including for administrators on viewer routes. Own comments remain visible; comments on non-answerable blocks are shared immediately.
- Service credentials require a separately approved Access Service Auth policy and exact client IDs in `SERVICE_TOKEN_ADMINS`. After normal signature, issuer, audience and time verification, the Worker identifies their signed `common_name` as `service:CLIENT_ID`. They may administer pages but cannot use reviewer routes or impersonate a human. Empty configuration authorizes no service token.

## Privacy

- Collect only the data reviewers need. Confirm the data owner's permission and the deployment's retention, location and access requirements before using real records.
- Keep inputs, local databases, source files and exports in private storage. Use `umask 077`; exports are mode 600. Do not put them in Git, tool arguments, screenshots intended for public review, logs or model messages.
- The CLI transfers bytes directly. Optional S3 input uses the operator's AWS CLI identity and prints the ARN used; verify that identity before accepting the result.
- Treat all source HTML and document HTML as untrusted. Source HTML is script-less and sandboxed. Documents have an opaque script-enabled sandbox, restrictive CSP and no direct network access, cookies, storage or external navigation. Never add `allow-same-origin` or `allow-popups`.
- The bridge checks the exact iframe source, opaque origin and protocol version. Only the host performs authenticated API calls.
- `bridge.file(name)` reads only a declared, non-entry UTF-8 text/HTML/JSON file in the current artifact, up to 1 MiB each and 32 distinct names per mounted page. Refuse traversal, encoded paths, queries, undeclared files and manifest `private:true` or `server_only:true`. Return `ArtifactFileRefused` / `code: "file_refused"` without contents. HTML stays text. These files are visible to authorized viewers, not an answer-first storage channel: never put locked answers in them.

## Answers

- Append answers and comments; do not overwrite history. Newer answers supersede older answers without deleting them. Database triggers enforce update refusal and teardown-only deletion.
- Use one purpose-named ID with no default expiry. Same-ID reload preserves history; omission of `expires_at` clears expiry. Do not make date/version/round-suffixed replacement IDs.
- A document comment carries a text quote selector and optional nearest block. The Worker derives its answerable key from that block, not a caller's visibility flag.
- Obtain explicit approval of the exact design before a production load. Run `digest DIR --config PRIVATE_CONFIG --target NAME`, show its digest with the artifact ID, target and reviewed screenshots, and record the user's host-prompt or explicit chat approval. Then pass `--approve DIGEST`. The CLI checks bytes, not who typed the flag: only the host/user interaction can establish human approval. A payload marker, peer report or passing test cannot.
- `artifact-design-v1` hashes its literal version label followed by length-framed UTF-8 target URL, artifact ID and exact `artifact.json` bytes; documents additionally include entry filename and exact entry bytes. Each frame is the decimal byte length, a colon and the bytes. Manifest flags and entry-embedded data are design code; item rows and non-entry data are not. New pages, changed code/target, pending verification and revival require fresh approval. Entries must exist locally for a deployed load.
- Same-ID reloads reuse saved approval only with matching design bytes and no pending verification. The CLI obtains a fresh complete raw export, validates the Worker's answer/comment coverage hash, writes and reads back a private flushed backup, and persists a pending block before loading. After a confirmed publication UUID it exports again and compares every answer/comment row and current round exactly, order-independently. Concurrent saves, failed exports or unconfirmed publication leave the block on disk across CLI restarts. Investigate the retained backup before obtaining fresh approval; never claim a rollback.
- Mutations sharing a private state directory are serialized per target/artifact. A lock records the owning PID and survives a process crash. Investigate the owner and pending state before deliberately removing only a proven stale lock; never delete state or backups to bypass it. Coordinate operations across machines or separate configs rather than running competing writers.
- A new round requires a durable export covering the latest answer and comment. Prior rounds remain exportable. Current UI views use the current round; raw export contains every round and superseded answer. Mapped export defaults to latest per reviewer in the current round; `--all` keeps history and `$round` is available to templates.
- Deployed round resets and teardown require explicit target-scoped human approval, repeated ID confirmation and a freshly saved covering backup. Their requests bind the exact backed-up export ID; another client's newer export cannot authorize deletion of unbacked rows. An older Worker lacking this capability must be redeployed first.
- Never broaden access during a load, even with design approval. Keep or narrow the live page's `allow` list and any retained audience boundary. New and revived deployed pages need a nonempty explicit list. Revival also needs the retained private approval state so the former audience remains provable. The CLI never changes Access policies, administrator lists or allowed domains; infrastructure changes require the publisher's separate approval.
- Never modify answer, comment, export, round or teardown records through a database console. Use the Worker routes so their invariants execute.

## Deletion

Use teardown only when intentionally deleting page data, never to refresh content. The Worker requires a covering export, and the database requires a teardown record before deletion. Deployed teardown adds durable local backup and explicit `--target NAME --retire-id ID` gates. Revival restores the original link with supplied content, not deleted answers. Keep private approval state after teardown. Whole-app destruction belongs to the infrastructure publisher. Report the storage provider's actual recovery window; do not promise immediate unrecoverability.

## Output

Report target and stable URL, artifact ID, bundle path, item/file counts, checks actually run and design approval status. For exports report private path, digest and record count without disclosing content. Report any unverified identity, coverage or post-load comparison as a failure, not a successful operation.
