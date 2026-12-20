---
name: create-artifact
description: "Author invite-only review forms and sandboxed HTML/JavaScript document pages. Includes a local Worker, D1/R2 emulation, verified-identity development stub, append-only answers, anchored comments, answer-first visibility, exports and review rounds. Use for interactive documents, human review queues, adjudication pages and structured feedback. Hosting and distribution belong to a separate publisher."
license: MIT
compatibility: "Bun 1.4+, Node.js 22.12+ and a supported local Cloudflare Wrangler/Vite runtime. Install dependencies before offline work. Chromium is required only for Playwright browser checks. No cloud account is needed for local development."
---

# Create artifact

Build and review locally. This skill does not host, distribute or operate a remote deployment.

## Progressive load

1. Read [Policy.md](Policy.md) before using sensitive data.
2. Pick a workflow below.
3. Read [Tools/README.md](Tools/README.md) and `bun Tools/artifacts.ts --help` before tool source.
4. For UI changes, read [product](Tools/app/PRODUCT.md) and [design](Tools/app/DESIGN.md).

## Routes

| Task | Read |
|---|---|
| Form, review queue, local round, export | [Run artifact](Workflows/run-artifact.md) |
| Custom document, interactive page, selection comments, decision list | [Build document](Workflows/build-document.md) |
| Element annotations, changed blocks, feedback Send/take, per-note dispositions, layout findings | [Local review loop](Workflows/build-document.md#local-review-loop) |
| Handoff to an independent publisher | [Publisher interface](Workflows/publisher-interface.md) |

## Hard rules

- Use one stable purpose-named ID. Reload the same ID for content changes; start a new round for fresh answers.
- Iterate with invented data on the local stack. Obtain design approval through the host's approval prompt or an explicit chat reply before a production load. The separate publisher must enforce the reload and backup gates.
- The local identity stub is development-only. The Worker derives identity and timestamps from verified Access claims and its own clock, never page data.
- Keep source bytes, inputs, exports and credentials out of model messages and Git. Move them directly with local scripts.
- Answers and comments are append-only. Export their latest state before a new round or any deletion.
- Start forms with the existing adjudication composition. Preserve recorded votes and cite their evidence; never invent votes or source pages. The [dummy](Tools/examples/dummy/artifact.json) fixture is fabricated.
- Custom documents use the SDK bridge. Never enable same-origin frames, native form submission, direct network access or page-supplied identity.
- Review Send queues feedback, never approval. Keep tab drafts until acknowledged delivery and account for every submitted note with an explicit disposition.
- Obtain a design brief approval before UI work. Show local screenshots before handing the bundle to a publisher. Keep readable typography, keyboard access, source links and explicit status labels.
