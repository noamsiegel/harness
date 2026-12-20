# Publisher interface v1

A separate publisher deploys infrastructure. `create-artifact` owns local authoring and the deployed Worker's data operations: load/revive, same-ID reload, export, new rounds and page teardown. Do not reimplement those gates in a publisher or bypass them through direct database writes.

## Infrastructure inputs

Pass a private handoff containing:

- `interface_version: 1`, exact named target, intended infrastructure change and source/build digest. A prepared page bundle is data, not permission to change cloud resources.
- App source `Tools/app`, self-contained: the build reads no file outside it, because publishers build an isolated copy; dependency command `bun install --frozen-lockfile`; build command `bun run build`; output `Tools/app/dist`, with static assets in `dist/client` and Worker output in `dist/artifacts`. Preserve static-asset headers and the `/api/*` Worker-first route. Never deploy the dev Access plugin, local bindings or generated local Wrangler configuration.
- [Wrangler configuration template](../Tools/app/wrangler.publisher.example.jsonc). Resolve account ID, Worker name, D1 name/ID, R2 bucket, Access issuer/audience, `ADMINS` and `ALLOWED_DOMAINS` from trusted private target configuration. Access app ID and viewer policy remain private publisher configuration, not page payload or Wrangler identity claims. Empty/unresolved identity placeholders fail closed.
- Schema `Tools/app/worker/schema.sql`. Distinguish initialization from migration; preserve existing rows and append-only triggers. Never reset an existing database as setup.
- Local check results and reviewed screenshots. Infrastructure approval is separate from approval of page design/data and does not authorize a production load.

An operator may create ignored `Tools/app/wrangler.publisher.jsonc` from the template. The artifact CLI never executes it.

## Publisher gates

1. Dry-run the exact target and complete infrastructure change. Obtain explicit approval through the host's approval prompt or chat before every app deploy/redeploy. Private destination status never waives this approval.
2. Verify the real destination's Access app/policy, issuer/audience and administrator/domain variables against the approved private target record. Never broaden them as a side effect of deployment. Unavailable evidence blocks the policy-dependent operation. Keep source/answer data behind verified identity even if static UI assets are public.
3. User-token authentication needs no new service credential. If service automation is explicitly requested, separately approve both the exact Access Service Auth client ID and the matching `SERVICE_TOKEN_ADMINS` entry. It defaults empty. Service tokens remain administration-only and audit as `service:CLIENT_ID`, never a human reviewer. The client ID is a signed `common_name` claim after normal Access verification; a request header alone is not identity.
4. Deploy the matching Worker version. New round/deletion requests bind an exact export ID and the Worker advertises that capability. Older Workers must be redeployed, not treated as compatible because they ignore an unknown request body.
5. Verify anonymous Access protection on the actual endpoint and authenticated admin reachability without printing credentials or private bodies. Preserve versions and provider recovery mechanisms until separately approved cleanup.
6. Whole-app deletion is an independent infrastructure operation. First retire each page through the artifact CLI's backup and teardown gates. Obtain explicit target/resource-scoped approval before deleting Access, Worker, D1 or R2 resources, following the provider's backup/recovery requirements. Page teardown never implies approval to destroy the app.

Return observed target/resource IDs, deployed version, build digest, approval provenance, access-policy read-back and verification status to the operator's private record. Never put live identities, provider IDs or tokens in public examples.

## Return to the artifact CLI

Configure the resulting base URL and Access method under a named `targets` entry outside Git; see [deployed targets](../Tools/README.md#deployed-targets). Never change the local default to a remote URL.

1. Run `digest DIR --config PRIVATE_CONFIG --target NAME` and show its artifact ID, target, exact digest and screenshots. Record human design approval from the host prompt or explicit chat reply, then pass `--approve DIGEST` to `load`. The CLI can verify bytes, not human provenance; an agent must not manufacture approval by repeating its own flag.
2. Keep the same ID for data updates. The CLI reuses saved design approval only when `artifact-design-v1` matches and no verification is pending. It saves and validates fresh full raw backups, persists a pending block before loading, requires a confirmed publication UUID and compares every answer/comment/round after loading. Fresh approval is required for new/changed designs, targets and revival.
3. Run `export` with `--raw` for complete private answer/comment coverage. Mapped output is not a complete backup. Keep the original source bundle separately: raw answer exports do not contain R2 source bytes.
4. Obtain explicit target-scoped approval before `new-round ID --confirm-round ID` or `teardown ID --retire-id ID`. The CLI saves a fresh private covering backup and binds its export ID in the request; Worker/database guards remain authoritative for concurrent writes.
5. Never widen artifact `allow` restrictions. New and revived pages require an explicit nonempty list; revival retains the previous audience from private state. Preserve that state after teardown. Unknown retired-page audience blocks revival rather than guessing.

See [Policy: Answers](../Policy.md#answers) for the exact hash framing, reload failure behavior and approval boundary.

## Worker data-plane surface

All writes require `X-Artifacts: 1`; JSON writes require `Content-Type: application/json`. Normal TLS verification and Worker issuer/audience checks remain enabled. The caller must be an explicitly authorized administrator.

| Purpose | Producer contract |
|---|---|
| Capabilities | `GET /api/me` identifies the authenticated admin and export-binding capability. |
| Inventory | `GET /api/artifacts`; `GET /api/admin/a/ID/inventory` returns `base` and item key/hash records. |
| Staging | `POST /api/admin/a/ID/loads` with the validated definition returns a load UUID. Explicit revival uses `?revive=1`. |
| Files/items | `PUT /api/admin/a/ID/loads/LOAD/files/NAME` carries bytes with an allowed content type; `PUT .../items` carries `{items, start}`. |
| Activation | `POST /api/admin/a/ID/loads/LOAD/publish` carries `{items, keys, base}`. A stale base is a conflict; a successful response confirms the load UUID. |
| Full export | `POST /api/admin/a/ID/exports` returns definition, all items, all answer/comment history, current round and recorded coverage. Save and verify the complete response. |
| Round/deletion | `POST /api/admin/a/ID/rounds` or `DELETE /api/admin/a/ID` with `{export_id}` binds the exact backed-up export; current answer/comment coverage is checked atomically. |

Do not call these routes around the CLI's approval, backup or history-preservation gates.
