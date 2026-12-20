---
name: create-cli
description: Build or extend TypeScript command-line tools with Bun, predictable machine-readable output, explicit configuration, and focused tests. Use when creating a CLI, adding commands, or making a tool safe for scripts and agents.
license: MIT
compatibility: Requires Bun and TypeScript support in the target project.
---

# Create a CLI

If local/instructions.md exists beside this file, read it before acting; it holds this installation's private rules.

Write the smallest CLI that satisfies the real commands and callers. AXI is the output contract, with JSON as the default and TOON optional. Read [the CLI contract](references/axi.md) before changing output, discovery or errors. Preserve existing callers through an explicit migration, not a silent format change.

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
- Consider upstream `axi-sdk-js` before writing shared AXI plumbing. Use its small reusable exports where they fit; its TOON-first dispatcher is not a JSON-default implementation. See [SDK boundaries](references/axi.md#sdk-boundaries).

## 3. Make the command predictable

- Bare invocation returns compact, safe live state and relevant next steps, not help or a mutation. Missing context produces a structured error; `--help` remains available without credentials or effects.
- Provide concise per-subcommand `--help`: syntax, required arguments, options, defaults, examples and failure behavior.
- Reject unknown commands, options and surplus arguments, missing values, invalid combinations and malformed input before dependency calls or effects. Usage errors include the valid inputs or a targeted replacement. Support `--` before hyphen-prefixed positional values when relevant.
- Accept relative paths against a documented working directory. Emit absolute paths when returning created or resolved files.
- Emit one documented JSON value by default; offer TOON only through explicit selection. JSON Lines requires an explicit streaming contract. Keep ordering stable where order has no domain meaning.
- Put structured success and error records on stdout; reserve stderr for optional debug/progress diagnostics. AXI puts recoverable failures where result-reading agents can consume them. Never mix logs, colors or spinners into structured output, or expose raw dependency responses.
- Use minimal list fields, authoritative total and returned counts, explicit scoped empty success, marked text previews with original size and a full escape, and actionable next-step hints. See the reference for unavailable totals and pagination.
- Exit 0 for success, empty results and already-satisfied idempotent mutations; 2 for usage failures; 1 for operation failures. Errors include a stable code, redacted message and actionable recovery, never a success payload.
- Never prompt, including through wrapped dependencies. Missing required input fails immediately. Noninteractive execution is not authorization.

## 4. Bound configuration and mutations

- Add configuration only when an actual caller needs it. Document precedence, normally explicit options > environment > an explicitly selected config file > defaults.
- Do not add a personal environment-file location or silently load secrets from unrelated directories. Never hardcode credentials, print secret values, or include them in examples, URLs, fixtures, or errors.
- Validate untrusted input at the point it enters the tool. Redact sensitive service responses before reporting errors.
- For destructive or externally visible commands, name the exact target and effect before execution. Require the host's approval prompt or an explicit chat reply where authorization is needed. A broad CLI request is not permission for arbitrary production mutations.
- A dry run, when provided, must be read-only and describe the same target and operation as execution. Do not replace real failures with fake success, blanket retries, or silent fallback data.

## 5. Exercise the contract

Use `bun:test` alongside nontrivial parsing and operation logic. Keep tests offline with invented data and fake external services.

Cover the smallest set that catches consumer-visible mistakes:

- A successful bare invocation returning useful read-only state, plus credential-free top-level and subcommand help.
- Success, explicit scoped zero and already-satisfied mutation: exact JSON stdout and exit 0.
- Unknown flags/commands/surplus arguments and invalid values: structured usage error, exit 2 and no dependency call or effect.
- Operation failure: stable error code and recovery on stdout, exit 1 and no success payload; stderr diagnostics cannot corrupt JSON.
- Minimal list projection, returned versus authoritative total, pagination and unavailable-total semantics.
- Text exactly at and beyond the preview limit: original size, truncation marker, conditional full-content hint and complete retrieval.
- Relevant scope-preserving next steps, and their omission when self-contained.
- Configuration precedence or path resolution when implemented.

Run the focused tests and strict type check supported by the project. Exercise help and one representative invocation after the final edit. Report commands and observed results; unexercised integrations remain unverified.

## Deliver

Return the command, usage example, changed files, and verification evidence. Explain installation only when needed. Do not add a global installer, template system, or dependency comparison document without a caller.

## Credits

Output guidance adapts [Kun Chen's AXI](https://axi.md/), with a deliberate JSON-default policy; see [the reference](references/axi.md#sources) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for provenance and license. Authoring guidance also adapts Daniel Miessler's [CLI-authoring skill](https://github.com/danielmiessler/Personal_AI_Infrastructure/tree/fec59c253b0a030919263f9a08f7477f388dba4c/Packs/pai-createcli-skill/src/skills/CreateCLI); that historical snapshot is not a proven installation revision. Repository modifications are covered by [LICENSE](LICENSE).
