---
name: create-cli
description: Build or extend TypeScript command-line tools with Bun, predictable machine-readable output, explicit configuration, and focused tests. Use when creating a CLI, adding commands, or making a tool safe for scripts and agents.
license: MIT
compatibility: Requires Bun and TypeScript support in the target project.
---

# Create a CLI

If local/instructions.md exists beside this file, read it before acting; it holds this installation's private rules.

Write the smallest CLI that satisfies the real commands and callers. Preserve an existing project's conventions before introducing new ones.

## 1. Find the existing contract

- Read the requested behavior, package scripts, neighboring CLIs, and their help and tests.
- Search for an existing command, parser, configuration loader, and client before adding one. Reuse the first adequate option.
- Identify human callers, scripts, and agents. Record inputs, output shape, exit behavior, and any side effects before coding.
- Inspect current vendor documentation when integrating an external service. Verify a safe read-only request when access is available; otherwise label integration behavior unverified. Never print credentials.

## 2. Choose the implementation

- Use TypeScript with strict checking and Bun for runtime, package management, and tests in a new project. An existing repository's supported stack wins.
- Prefer the standard library and installed dependencies. Manual parsing is fine for a small command surface; use an existing parser when subcommands or option semantics justify it.
- Keep argument handling, the operation, and output distinguishable, but do not create one-use factories or framework scaffolding.
- Keep script execution and imports separate when tests need to import logic. Do not contact services or mutate state merely by importing a module.

## 3. Make the command predictable

- Provide useful `--help` with syntax, options, defaults, examples, and failure behavior. Help must not require credentials or perform the operation.
- Reject unknown options, missing values, invalid combinations, and malformed input before side effects. Support `--` before positional values that start with a hyphen when relevant.
- Accept relative paths against a documented working directory. Emit absolute paths when returning created or resolved files.
- Use JSON by default for data commands. Offer `--no-json` for human-readable output when useful. Honor an existing CLI's output contract when extending it.
- Keep stdout exclusively for the requested result. Put diagnostics and progress on stderr; never mix logs, terminal colors, or spinners into JSON.
- Keep output ordering stable where order has no domain meaning. Document whether multiple results are one JSON value or a stream of JSON lines; do not switch implicitly.
- Exit zero on success and nonzero on failure. Keep usage failures distinguishable from operation failures if callers need that distinction. Do not swallow errors or return an empty success result after failure.
- Make automation paths noninteractive. Missing required input fails with an actionable message instead of waiting for a prompt. Do not treat noninteractive mode as authorization.

## 4. Bound configuration and mutations

- Add configuration only when an actual caller needs it. Document precedence, normally explicit options > environment > an explicitly selected config file > defaults.
- Do not add a personal environment-file location or silently load secrets from unrelated directories. Never hardcode credentials, print secret values, or include them in examples, URLs, fixtures, or errors.
- Validate untrusted input at the point it enters the tool. Redact sensitive service responses before reporting errors.
- For destructive or externally visible commands, name the exact target and effect before execution. Require the host's approval prompt or an explicit chat reply where authorization is needed. A broad CLI request is not permission for arbitrary production mutations.
- A dry run, when provided, must be read-only and describe the same target and operation as execution. Do not replace real failures with fake success, blanket retries, or silent fallback data.

## 5. Exercise the contract

Use `bun:test` alongside nontrivial parsing and operation logic. Keep tests offline with invented data and fake external services.

Cover the smallest set that catches consumer-visible mistakes:

- One successful invocation with exact output and exit status.
- Invalid input rejected before any effect.
- An operation failure producing a nonzero status and no success payload.
- JSON stdout remaining parseable when diagnostics are emitted.
- Configuration precedence or path resolution when the command implements them.

Run the focused tests and strict type check supported by the project. Exercise help and one representative invocation after the final edit. Report commands and observed results; unexercised integrations remain unverified.

## Deliver

Return the command, usage example, changed files, and verification evidence. Explain installation only when needed. Do not add a global installer, template system, or dependency comparison document without a caller.

## Credits

Adapted from Daniel Miessler's [CLI-authoring skill](https://github.com/danielmiessler/Personal_AI_Infrastructure/tree/fec59c253b0a030919263f9a08f7477f388dba4c/Packs/pai-createcli-skill/src/skills/CreateCLI). The linked revision is a verified historical source snapshot, not a proven installation revision. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for the upstream MIT license. Repository modifications are covered by [LICENSE](LICENSE).
