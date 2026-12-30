---
name: publish
description: "Publish files and approved video exports to Google Drive, static pages to Cloudflare Pages, or the create-artifact application to Cloudflare. Use when uploading, replacing shared files without changing URLs, deploying an artifact app, or cleaning retained Drive revisions."
license: MIT
compatibility: "Bun 1.3+, authenticated gws for Drive metadata and GOOGLE_WORKSPACE_CLI_TOKEN for resumable uploads; authenticated Wrangler and CLOUDFLARE_API_TOKEN for Cloudflare. Network required for provider operations. Private Drive transports are optional."
---

# publish

If local/instructions.md exists beside this file, read it before acting; it holds this installation's private rules.

Read [Tools/README.md](Tools/README.md) before running `bun Tools/publish.ts`. Each verb supports `--help`. Author and review content in its authoring skill first; publishing never renders a video or approves a design.

## Gates

- Dry-run first. Show the exact destination, complete file list and digest. Obtain approval through the host's approval prompt or an explicit chat reply; only then pass `--approve DIGEST`.
- Only configured private-to-the-user **file uploads and static pages** may skip first-publish approval. Never infer private status from a URL or folder name.
- Every app deploy/redeploy consumes its own approval. Private status never exempts apps, production data/design approval, same-ID reload guards, new rounds, teardown, backups, access expansion or revision deletion.
- Journaled `--replace` keeps existing Drive IDs/URLs with standing approval. New files and unjournaled replacements are first publications. Retain superseded revisions until separately approved cleanup.
- Never broaden access. Unknown, empty and anyone Drive permissions fail closed. Domain access requires the named destination's exact `allowed_domain`, never for `internal-real-data` inputs. Do not fix a permission refusal by changing access.
- App deployment is infrastructure-only. Production loads, same-ID reloads, new rounds and teardown remain subject to the create-artifact publisher interface, design approval, durable covering backup and post-load history comparison. This CLI provides no data-plane bypass.
