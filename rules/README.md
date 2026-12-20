# Portable engineering rules

[AGENTS.md](AGENTS.md) is canonical. The hidden directories here mirror project-level harness paths; they are installable templates, not repository-root configuration. This keeps the rules opt-in instead of silently steering every agent editing this skills library. Agents working inside `rules/` may still load its scoped instruction files.

Layout and copy synchronization follow [Ponytail's rule-file pattern](https://github.com/DietrichGebert/ponytail/blob/main/scripts/check-rule-copies.js); the rule text is maintained here. No hooks or extensions are installed. Skills CLI installs do not install rules. The root-source OMP marketplace plugins load [engineering.md](engineering.md), generated with `alwaysApply: true` from the canonical file; this includes the all-in-one `harness` entry. Claude Code and Codex marketplace installs still need the manual rule installation below.

## Install

Choose the file for your harness. Source paths are relative to this folder; destinations are relative to the target project's root.

| Harness | Source | Destination |
| --- | --- | --- |
| [Codex and AGENTS-compatible agents](https://developers.openai.com/codex/guides/agents-md) | [AGENTS.md](AGENTS.md) | `AGENTS.md` |
| [Claude Code](https://code.claude.com/docs/en/memory) | [CLAUDE.md](CLAUDE.md) | `CLAUDE.md` |
| [Gemini CLI](https://geminicli.com/docs/cli/gemini-md/) | [GEMINI.md](GEMINI.md) | `GEMINI.md` |
| [Cursor](https://cursor.com/docs/context/rules) | [.cursor/rules/engineering.mdc](.cursor/rules/engineering.mdc) | `.cursor/rules/engineering.mdc` |
| [Cline](https://docs.cline.bot/customization/cline-rules) | [.clinerules/engineering.md](.clinerules/engineering.md) | `.clinerules/engineering.md` |
| [GitHub Copilot](https://docs.github.com/en/copilot/customizing-copilot/adding-repository-custom-instructions-for-github-copilot) | [.github/copilot-instructions.md](.github/copilot-instructions.md) | `.github/copilot-instructions.md` |
| [Windsurf](https://docs.windsurf.com/windsurf/cascade/memories) | [.windsurf/rules/engineering.md](.windsurf/rules/engineering.md) | `.windsurf/rules/engineering.md` |

From this repository's root, set an absolute project path and copy only the matching file. These examples use a POSIX shell:

```sh
rules_dir="$PWD/rules"
project="/absolute/path/to/project"

# AGENTS-compatible agent:
cp -i "$rules_dir/AGENTS.md" "$project/AGENTS.md"

# Cursor alternative:
mkdir -p "$project/.cursor/rules"
cp -i "$rules_dir/.cursor/rules/engineering.mdc" "$project/.cursor/rules/engineering.mdc"
```

For another harness, use its source and destination from the table, creating the destination's parent directory first. If instructions already exist, cancel the overwrite and merge deliberately; preserve project-specific rules. Install only one format per harness to avoid duplicate context. Cursor includes `alwaysApply: true`; Windsurf includes `trigger: always_on`; the remaining files are unconditional plain Markdown.

Copies are portable and pinned until recopied. For a local live link instead, on a harness that supports symlinks:

```sh
ln -s "$rules_dir/AGENTS.md" "$project/AGENTS.md"
```

Use an absent destination; do not force-replace existing instructions. Links require this checkout to stay available and may require host approval for external files. Prefer copies for shared projects. Start a fresh session and inspect the harness's loaded-instructions view to confirm activation. These files guide behavior; they are not an authorization boundary.

## Maintain

Requires Bun; no dependencies to install. Edit only [AGENTS.md](AGENTS.md), then run from the repository root:

```sh
bun scripts/check-rules.ts --write
bun scripts/check-rules.ts
bun test scripts/check-rules.test.ts
```

The generator changes only drifted copies. Check mode is read-only and exits nonzero for missing or different copies, including frontmatter. Generation refuses an empty canonical file. Generated files must be committed alongside the canonical change; do not edit them independently.
