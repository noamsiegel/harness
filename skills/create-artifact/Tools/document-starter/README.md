# Document starter

A self-contained React/shadcn document with typed answers, host-authoritative appearance, selection comments, a decision-list demo and local preview persistence for fabricated data.

Run from this directory:

```sh
bun install --frozen-lockfile
bun run dev
bun run build
```

`build` typechecks, creates one self-contained `dist/index.html`, writes a local `bundle/` with definition/items/entry, then runs term/privacy lint. Both output directories are ignored. Edit `answer-keys.json`, `src/main.tsx`, `src/decision-example.tsx` and the bundle definition in `scripts/bundle.ts` for your task. Keep IDs stable.

With the app's local stack running, use `bun run load`, then `bun run check` for browser persistence, keyboard, comment and accessibility checks. `bun run check --preview` checks the standalone built page. `bun run check --decisions` exercises the decision-list layout matrix. These checks use isolated Playwright Chromium and fabricated data; install Chromium first with the app's pinned Playwright CLI. They refuse remote targets, including `--host` overrides.

The app and starter share UI components and the document SDK by relative paths within this skill. Copy the whole skill if moving it; do not copy only this folder. The [SDK contract](../README.md#document-sdk) describes host persistence and file access. Starter load/check helpers remain local-only, including rejection of `--target` flags. For deployed page data, use the main CLI's `digest` and `load` with the generated `bundle/` and an [explicit named target](../README.md#deployed-targets). A separate [publisher](../../Workflows/publisher-interface.md) deploys infrastructure only.
