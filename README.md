# Skills

Reusable agent skills by Noam Siegel, plus portable engineering rules and bot definitions. Each skill is self-contained under `skills/` and can be installed independently.

| Skill | Purpose | Prerequisites |
| --- | --- | --- |
| [bug-to-root-fix](skills/bug-to-root-fix/SKILL.md) | Take an incident through end-to-end reproduction, root fix, prevention, exact-head merge and measured production verification. | Bun and Git |
| [create-agent](skills/create-agent/SKILL.md) | Define bots and project agents in a portable BOT.md: mission, triggers, skills, escalation, feedback loop and memory contract. | None |
| [create-artifact](skills/create-artifact/SKILL.md) | Author review forms and sandboxed HTML/JS document pages, run them locally, and operate deployed pages behind their approval, reload and backup gates. | [Tools and setup](skills/create-artifact/Tools/README.md) |
| [create-cli](skills/create-cli/SKILL.md) | Build or extend TypeScript CLIs with Bun, machine-readable output and focused tests. Adapted from Daniel Miessler's PAI CreateCLI. | None |
| [create-presentation](skills/create-presentation/SKILL.md) | Build evidence-grounded talk decks, timed scripts and Q&A backups as offline HTML. | [Tools and setup](skills/create-presentation/Tools/README.md) |
| [create-skill](skills/create-skill/SKILL.md) | Create, update and validate self-contained Agent Skills. Adapted from Daniel Miessler's PAI CreateSkill. | None |
| [create-video](skills/create-video/SKILL.md) | Script, narrate, animate and export local explainers with HyperFrames and Phonon. | [Tools and setup](skills/create-video/Tools/README.md) |
| [delegate-task](skills/delegate-task/SKILL.md) | Write and review bounded task briefs with acceptance checks for subagents or teammates. | None |
| [diagnose-bug](skills/diagnose-bug/SKILL.md) | Find and fix the root of a bug, incident, regression or data problem, with prevention and a measured check. | None |
| [idea-to-merge](skills/idea-to-merge/SKILL.md) | Take a build request through one aligned spec, gated implementation, verification, review and a merged PR, with local run state. | Bun and Git |
| [improve-codebase-architecture](skills/improve-codebase-architecture/SKILL.md) | Find deepening opportunities in module interfaces, locality and testability, and present a visual review. Adapted from Matt Pocock's skill. | None |
| [improve-codebase-documentation](skills/improve-codebase-documentation/SKILL.md) | Audit, consolidate and rewrite codebase documentation against live source. | None |
| [plain-writing](skills/plain-writing/SKILL.md) | Write or edit brief, plain prose without filler or AI writing tells. Adapted from Mobbin's plain-writing. | None |
| [pr-feedback-to-merge](skills/pr-feedback-to-merge/SKILL.md) | Inventory review comments on an authored PR, fix technical findings, settle decisions, reply in-thread and shepherd the exact head to merge. | Bun and Git |
| [publish](skills/publish/SKILL.md) | Publish files and video exports to Google Drive, static pages to Cloudflare Pages, and the create-artifact app to Cloudflare, with dry-run approval and URL-preserving replacement. | [Tools and setup](skills/publish/Tools/README.md) |
| [reduce-context](skills/reduce-context/SKILL.md) | Reduce the code and prompt context an agent has to read. | None |
| [session-closeout](skills/session-closeout/SKILL.md) | Check whether a coding session is safe to end: uncommitted work, worktrees, jobs, follow-ups. | None |
| [ship-change](skills/ship-change/SKILL.md) | Ship a scoped change from a worktree through local CI guards, scoped commit, push and trunk verification. | None |
| [triage-production-issues](skills/triage-production-issues/SKILL.md) | Triage production issues from Sentry, Logfire or Cloudflare Workers Observability to root-cause fixes. | Access to the issue source |

[Engineering rules](rules/README.md): portable `AGENTS.md`-style rules with copies for Claude Code, Gemini CLI, Cursor, Cline, GitHub Copilot and Windsurf. Installing a skill does not install them.

[Bots](bots/): `bots/<name>/BOT.md` defines a bot's mission, triggers, skills, escalation, feedback loop and memory contract for any harness; see [create-agent](skills/create-agent/SKILL.md). Pilots: [harness](bots/harness/BOT.md), [host-perf](bots/host-perf/BOT.md), [oncall](bots/oncall/BOT.md). No runner service is included.

## My stack

Third-party skills I use alongside these. Install them from their upstream repositories; this repository does not vendor them.

| Skill | Upstream | Install |
| --- | --- | --- |
| `mobbin-*` (UI references from Mobbin) | [mobbin/skills](https://github.com/mobbin/skills) | `npx skills add mobbin/skills` |
| impeccable (design vocabulary, critique and audit) | [pbakaus/impeccable](https://github.com/pbakaus/impeccable) | `npx impeccable install` |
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
bun test shared skills/idea-to-merge/Tools skills/bug-to-root-fix/Tools skills/pr-feedback-to-merge/Tools
cd skills/create-video/Tools && bun test
```

Each skill's own tests are listed in its `Tools/README.md`. The create-video tests require Bun, Node.js, Git, FFmpeg/FFprobe, Python 3 and NumPy. CI runs on macOS to exercise the QuickTime handoff routing tests as well as platform-independent logic. Tests use invented data and fake external services; they do not download speech models or launch a player.

See [CONTRIBUTING.md](CONTRIBUTING.md) to add or change a skill and [SECURITY.md](SECURITY.md) to report a vulnerability.

The repository code and original content are MIT licensed. Bundled third-party assets retain their own licenses; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
