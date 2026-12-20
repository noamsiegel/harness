---
name: create-artifact
description: "Author invite-only review forms and sandboxed HTML/JavaScript document pages. Includes a local Worker, D1/R2 emulation, verified identity, append-only answers, anchored comments, answer-first visibility and guarded operations on named deployed targets. Use for interactive documents, human review queues, adjudication pages, structured feedback, exports, new rounds and page teardown. A separate publisher deploys infrastructure."
license: MIT
compatibility: "Bun 1.4+, Node.js 22.12+ and a supported Cloudflare Wrangler/Vite runtime. Install dependencies before offline work. Chromium is required only for Playwright checks. Local work needs no cloud account. Deployed operations require an existing Access-protected Worker and either cloudflared or service-token environment credentials."
---

# Create artifact

If local/instructions.md exists beside this file, read it before acting; it holds this installation's private rules.

Build and review locally, then operate an explicitly named deployed page through the same CLI. A separate publisher deploys infrastructure; this skill does not change cloud resources or distribute links.

## Progressive load

1. Read [Policy.md](Policy.md) before using sensitive data.
2. Pick a workflow below.
3. Read [Tools/README.md](Tools/README.md) and `bun Tools/artifacts.ts --help` before tool source.
4. For UI changes, read [product](Tools/app/PRODUCT.md) and [design](Tools/app/DESIGN.md).

## Routes

| Task | Read |
|---|---|
| Form, review queue, deployed load/reload/revival, round, export, page teardown | [Run artifact](Workflows/run-artifact.md) |
| Custom document, interactive page, selection comments, decision list | [Build document](Workflows/build-document.md) |
| Element annotations, changed blocks, feedback Send/take, per-note dispositions, layout findings | [Local review loop](Workflows/build-document.md#local-review-loop) |
| Infrastructure deployment handoff | [Publisher interface](Workflows/publisher-interface.md) |

## Hard rules

- Use one stable purpose-named ID. Reload the same ID for content changes; start a new round for fresh answers.
- Iterate with invented data locally. Show screenshots and the target-bound `digest` to the user. Record approval through the host's approval prompt or an explicit chat reply before passing `--approve DIGEST`. The CLI enforces matching design bytes, same-ID reload rules, verified durable backups and post-load history comparison.
- The local identity stub is development-only. The Worker derives identity and timestamps from verified Access claims and its own clock, never page data.
- Keep source bytes, inputs, exports and credentials out of model messages and Git. Move them directly with local scripts.
- Answers and comments are append-only. Export their latest state before a new round or any deletion.
- Start forms with the existing adjudication composition. Preserve recorded votes and cite their evidence; never invent votes or source pages. The [dummy](Tools/examples/dummy/artifact.json) fixture is fabricated.
- Custom documents use the SDK bridge. Never enable same-origin frames, native form submission, direct network access or page-supplied identity.
- Review Send queues feedback, never approval. Keep tab drafts until acknowledged delivery and account for every submitted note with an explicit disposition.
- Obtain a design brief approval before UI work. Show local screenshots before a production load. Keep readable typography, keyboard access, source links and explicit status labels.

## Attribution

Original review workflow and application. UI components are adapted from [shadcn/ui](https://github.com/shadcn-ui/ui) by shadcn and contributors (MIT); the originally copied revision is not recorded. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for the retained license and local changes.
