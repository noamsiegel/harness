# Skills

Reusable agent skills by Noam Siegel. Each skill is self-contained under `skills/` and can be installed independently.

| Skill | Purpose | Prerequisites |
| --- | --- | --- |
| [context-engineering](skills/context-engineering/SKILL.md) | Reduce the code and prompt context an agent has to read. | None |
| [create-artifact](skills/create-artifact/SKILL.md) | Author review forms and sandboxed HTML/JS document pages, with a local development stack. | [Tools and setup](skills/create-artifact/Tools/README.md) |
| [create-video](skills/create-video/SKILL.md) | Script, narrate, animate and export local explainers with HyperFrames and Phonon. | [Tools and setup](skills/create-video/Tools/README.md) |
| [improve-codebase-documentation](skills/improve-codebase-documentation/SKILL.md) | Audit, consolidate and rewrite codebase documentation against live source. | None |
| [presentations](skills/presentations/SKILL.md) | Build evidence-grounded talk decks, timed scripts and Q&A backups as offline HTML. | [Tools and setup](skills/presentations/Tools/README.md) |
| [publish](skills/publish/SKILL.md) | Publish files and video exports to Google Drive, static pages to Cloudflare Pages, and the create-artifact app to Cloudflare, with dry-run approval and URL-preserving replacement. | [Tools and setup](skills/publish/Tools/README.md) |
| [sentry-issue-review](skills/sentry-issue-review/SKILL.md) | Triage Sentry issues and trace them to root-cause fixes. | Authorized Sentry access |

[Engineering rules](rules/README.md): portable `AGENTS.md`-style rules with copies for Claude Code, Gemini CLI, Cursor, Cline, GitHub Copilot and Windsurf. Installing a skill does not install them.

## My stack

Third-party skills I use alongside these. Install them from their upstream repositories; this repository does not vendor them.

| Skill | Upstream | Install |
| --- | --- | --- |
| `mobbin-*` (UI references from Mobbin) | [mobbin/skills](https://github.com/mobbin/skills) | `npx skills add mobbin/skills` |
| impeccable (design vocabulary, critique and audit) | [pbakaus/impeccable](https://github.com/pbakaus/impeccable) | `npx impeccable install` |
| improve-codebase-architecture | [mattpocock/skills](https://github.com/mattpocock/skills) | `npx skills add mattpocock/skills --skill improve-codebase-architecture` |
| diagram-design | [cathrynlavery/diagram-design](https://github.com/cathrynlavery/diagram-design) | `npx skills add cathrynlavery/diagram-design` |

## Install

### Skills CLI

```sh
npx skills add noamsiegel/skills --skill create-video
```

Replace `create-video` with any skill name from the table.

### Claude Code marketplace

```text
/plugin marketplace add noamsiegel/skills
/plugin install create-video@noamsiegel-skills
```

### Codex

Codex reads the same marketplace:

```sh
codex plugin marketplace add noamsiegel/skills
codex plugin add create-video@noamsiegel-skills
```

### Gemini CLI

```sh
gemini extensions install https://github.com/noamsiegel/skills
```

The extension exposes every skill in `skills/`.

### Manual

Clone the repository and link the skill into your harness's skill directory. For Claude Code:

```sh
git clone https://github.com/noamsiegel/skills.git
mkdir -p "$HOME/.claude/skills"
ln -s "$PWD/skills/skills/create-video" "$HOME/.claude/skills/create-video"
```

For Codex, use `$HOME/.codex/skills` instead. For another harness, use its documented custom skill directory.

## Checks

```sh
bun scripts/check.ts
bun scripts/check-rules.ts
bun scripts/check-copies.ts
bun test ./scripts
cd skills/create-video/Tools && bun test
```

Each skill's own tests are listed in its `Tools/README.md`. The create-video tests require Bun, Node.js, Git, FFmpeg/FFprobe, Python 3 and NumPy. CI runs on macOS to exercise the QuickTime handoff routing tests as well as platform-independent logic. Tests use invented data and fake external services; they do not download speech models or launch a player.

See [CONTRIBUTING.md](CONTRIBUTING.md) to add or change a skill and [SECURITY.md](SECURITY.md) to report a vulnerability.

The repository code and original content are MIT licensed. Bundled third-party assets retain their own licenses; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
