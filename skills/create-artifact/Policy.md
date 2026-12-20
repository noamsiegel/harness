# Sensitive-data policy

## Scope

This is a baseline a deployment may tighten, never silently relax. The authoring tools accept only local HTTP targets. The local Worker, database and object store are emulators, not a secure shared service. Do not expose the local port or identity stub to a network. Use invented data by default.

## Architecture

The app has a Worker API, D1 persistence, R2 file storage, a React UI and a sandboxed document SDK. Each artifact is a stable namespace. The local Access plugin signs disposable development assertions so the same Worker identity checks execute locally. It is excluded from builds.

A separate publisher supplies every remote resource, domain, identity and credential. See [the publisher interface](Workflows/publisher-interface.md). This skill contains no remote control-plane client.

## Identity

- Use the verified Access assertion, pinned audience and issuer, expiry and explicit allowed domains. A plain email header must agree with the verified assertion.
- Restrict administration to `ADMINS`; artifact `allow` may narrow viewer access further. Missing identity or an empty domain list fails closed.
- The Worker writes each answer/comment email and creation time. Reject top-level identity fields from document bodies. Page timestamps are payload, never authoritative metadata.
- Review forms expose the viewer's answers and agreement counts. Documents initially expose only the viewer's latest answers. A key's tally, other answers and keyed comments unlock after that viewer saves an answer to the key in the current round, including for administrators on viewer routes. Own comments remain visible; comments on non-answerable blocks are shared immediately.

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
- Obtain explicit approval of the exact design before a production load. Approval must identify the artifact ID, target and reviewed code. A publisher must not treat an old chat message, page-supplied marker or peer report as approval.
- Reuse a consumed design approval only for same-ID data-only reloads with a trusted approval-time code hash: hash the exact `artifact.json` bytes and, for documents, the exact declared entry bytes. Exclude `items.jsonl`, `files.json` and non-entry source/data bytes. Manifest names/flags and every definition byte are design code; data embedded in entry HTML is design code too. Missing approval/hash, changed code/ID or revival requires fresh design approval.
- Before an eligible reload, bind the exact bundle and target, obtain a fresh full raw export, validate its answer/comment coverage and retain a verified private backup. After the completed load UUID, export again and compare every answer/comment row and current round exactly, ignoring row order. A concurrent save, unconfirmed load, unavailable export or changed history fails verification, blocks further exempt reloads and requires investigation. Never claim a rollback without evidence.
- A new round requires a durable export covering the latest answer and comment. Prior rounds remain exportable. Current UI views use the current round; raw export contains every round and superseded answer. Mapped export defaults to latest per reviewer in the current round; `--all` keeps history and `$round` is available to templates.
- Never modify answer, comment, export, round or teardown records through a database console. Use the Worker routes so their invariants execute.

## Deletion

Use local teardown only when deleting disposable local data, never to refresh content. The Worker requires an export covering the latest answer/comment, and the database requires a teardown record before deletion. Local revival reuses the original ID but does not restore deleted answers or content. A remote publisher owns any remote deletion and must require an explicit target-scoped approval plus durable backup. Report the storage provider's actual recovery window; do not promise immediate unrecoverability.

## Output

Report the local URL, artifact ID, bundle path, item/file counts, checks actually run and design approval status. For exports report the private path, digest and record count without disclosing content. Report any unverified identity, coverage or post-load comparison as a failure, not a successful operation.
