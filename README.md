# Skills

Reusable agent skills by Noam Siegel. Each skill is self-contained under `skills/` and can be installed independently.

| Skill | Purpose | Prerequisites |
| --- | --- | --- |
| [create-video](skills/create-video/SKILL.md) | Script, narrate, animate and export local explainers with HyperFrames and Phonon. | [Tools and setup](skills/create-video/Tools/README.md) |

## Install

### Skills CLI

```sh
npx skills add noamsiegel/skills --skill create-video
```

### Claude Code marketplace

```text
/plugin marketplace add noamsiegel/skills
/plugin install create-video@noamsiegel-skills
```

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
cd skills/create-video/Tools && bun test
```

The tests require Bun, Node.js, Git, FFmpeg/FFprobe, Python 3 and NumPy. CI runs on macOS to exercise the QuickTime handoff routing tests as well as platform-independent logic. Tests use invented data and fake external services; they do not download speech models or launch a player.

The repository code and original content are MIT licensed. Bundled third-party assets retain their own licenses; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
