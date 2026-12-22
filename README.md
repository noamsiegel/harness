# Harness

Reusable skills, rules, bots, runbooks and read gates for agent harnesses.

For Claude Code, Codex, Gemini CLI, OMP and other Agent Skills-compatible harnesses. Install only the skills you need.

## Principles

My job used to be writing good code. Now it is improving the harness that writes it: the rules, tools and checks around the agent.

1. **Aim before building.** An agent can build anything, but I want one small point in a huge circle of possibilities. Start one degree off and the result lands far away. So the agent grills me first, until we agree on the vision. [build-feature](skills/build-feature/SKILL.md) starts there.
2. **Feedback loops are the lifeblood.** A user leaving the happy path, a client's comment, an agent struggling inside the harness: each is a signal. Without loops, I find out what is wrong when something catastrophic happens. [Clean room and feedback](rules/engineering.md#clean-room-and-feedback).
3. **Pass the baton.** The first agent is a trailblazer. It reports the friction it hit, and the harness is fixed so the next agent's path is already carved out. Passing the baton never means handing off work the agent can finish itself. [Delegation](rules/engineering.md#delegation).
4. **Work in a clean room.** Change one ingredient at a time in an isolated, disposable setup. When it fails, throw it away, write down why, and start clean. [Clean room and feedback](rules/engineering.md#clean-room-and-feedback).
5. **Fix the root.** Follow the symptom to the broken invariant, fix the whole class, and ship the test or alert that keeps it fixed. [fix-bug](skills/fix-bug/SKILL.md), [Root first](rules/engineering.md#root-first).
6. **Facts come from what produced them.** "Done" names the command that proved it, or says unverified. [Evidence and verification](rules/engineering.md#evidence-and-verification).
7. **Choose the best long-term simple solution.** Most of the circle is hard to maintain. Simplicity is what lets one developer keep creating instead of maintaining and rebuilding. [Output and reuse](rules/engineering.md#output-and-reuse).
8. **Delete as models improve.** A guard written for one model's failure is a guess about the next model. Remove it when the model changes, and restore it only if the failure returns. Safety controls stay. [Model changes](rules/engineering.md#model-changes).

## Quick start

With Node.js and npx installed:

```sh
npx skills add noamsiegel/harness --skill write-plainly
```

Then ask your agent: "Use write-plainly to shorten this README." Replace `write-plainly` with any skill below, or use [your harness's installer](#install-per-harness).

## Skills

Each linked `SKILL.md` owns its instructions, requirements and credits.

| Skill | Purpose |
| --- | --- |
| [fix-bug](skills/fix-bug/SKILL.md) | Diagnose failures and deliver root fixes with prevention and measured verification. |
| [create-bot](skills/create-bot/SKILL.md) | Define portable recurring and project bots. |
| [create-artifact](skills/create-artifact/SKILL.md) | Build review forms and sandboxed HTML/JS pages. |
| [create-cli](skills/create-cli/SKILL.md) | Build TypeScript CLIs with Bun and script-friendly output. |
| [create-presentation](skills/create-presentation/SKILL.md) | Build offline HTML decks, timed scripts and Q&A. |
| [create-skill](skills/create-skill/SKILL.md) | Create and validate self-contained Agent Skills. |
| [create-video](skills/create-video/SKILL.md) | Create narrated explainers with HyperFrames and Phonon. |
| [delegate-task](skills/delegate-task/SKILL.md) | Write bounded task briefs with acceptance checks. |
| [build-feature](skills/build-feature/SKILL.md) | Take a build request through an approved spec to a merged PR. |
| [improve-codebase-architecture](skills/improve-codebase-architecture/SKILL.md) | Review module boundaries, locality and testability. |
| [improve-codebase-documentation](skills/improve-codebase-documentation/SKILL.md) | Audit and rewrite documentation against live source. |
| [write-plainly](skills/write-plainly/SKILL.md) | Cut filler without changing meaning. |
| [address-pr-feedback](skills/address-pr-feedback/SKILL.md) | Resolve review feedback on your PR and take it to merge. |
| [publish](skills/publish/SKILL.md) | Publish to Google Drive or Cloudflare with approval gates. |
| [reduce-context](skills/reduce-context/SKILL.md) | Reduce the code and prompt context agents read. |
| [close-session](skills/close-session/SKILL.md) | Check unfinished work before ending a coding session. |
| [ship-change](skills/ship-change/SKILL.md) | Ship a scoped change with checks and trunk verification. |
| [fix-issues](skills/fix-issues/SKILL.md) | Triage or fix Sentry, Logfire and Cloudflare production issues. |

Tool setup: [artifacts](skills/create-artifact/Tools/README.md), [presentations](skills/create-presentation/Tools/README.md), [video](skills/create-video/Tools/README.md), [publishing](skills/publish/Tools/README.md).

## Rules

[Portable engineering rules](rules/README.md) provide opt-in copies for AGENTS-compatible agents, Claude Code, Gemini CLI, Cursor, Cline, GitHub Copilot and Windsurf. Skills CLI installs do not install rules; OMP marketplace plugins do.

## Bots

Portable `BOT.md` definitions cover mission, triggers, skills, escalation, feedback and memory. Recurring bots run ongoing missions; project bots end after acceptance. Pilots: [harness](bots/harness/BOT.md), [host-perf](bots/host-perf/BOT.md), [oncall](bots/oncall/BOT.md).

No runner service is included. Follow [create-bot's wiring contract](skills/create-bot/references/bot-format.md#harness-wiring); activation requires approval, and unsupported triggers stay disabled.

## Runbooks

Runbook skills take one piece of work from start to merged and verified, recording each stage in a local checker (Bun and Git): [build-feature](skills/build-feature/SKILL.md) for new builds, [fix-bug](skills/fix-bug/SKILL.md) for incidents, [address-pr-feedback](skills/address-pr-feedback/SKILL.md) for review feedback. State records progress, not permission; repository review and deployment gates still apply.

## Install per harness

Use one method per skill to avoid duplicate installs.

The plugin bundles required-read enforcement for OMP, Claude Code and Codex; Skills CLI installs contain instructions only. The hooks require Bun on PATH. Read the [disclosure and gate contract](skills/create-skill/references/disclosure.md#coverage-and-measurement) for scope, receipt proof and coverage limits.

<details><summary>Claude Code</summary>

Run inside Claude Code:

```text
/plugin marketplace add noamsiegel/harness
/plugin install write-plainly@harness
```

</details>

<details><summary>Codex</summary>

```sh
codex plugin marketplace add noamsiegel/harness
codex plugin add write-plainly@harness
```

Start a new session after installing. For manual installs, Codex reads `$HOME/.agents/skills`.

</details>

<details><summary>OMP</summary>

Install every skill and the always-apply [engineering rules](rules/AGENTS.md) from the same catalog:

```sh
omp plugin marketplace add noamsiegel/harness
omp plugin install harness@harness
```

Start a new session after installing; `/reload keep` does not activate new extension modules. Per-skill entries remain available; OMP also loads the rules from those root-source plugins. Claude Code and Codex can use `harness@harness` for all skills, but need their rules [installed separately](rules/README.md).

</details>

<details><summary>Orca</summary>

Install skills into the [shared global skill home](https://orca.dev/docs/cli/skills):

```sh
npx skills add noamsiegel/harness --global
```

Choose all skills and the Universal target (`~/.agents/skills`). Orca scans that directory and the Claude Code, Codex and OMP skill homes. This installs skills, not rules or running bots.

To [import a bot](https://orca.dev/docs/bots/import), clone this repository, open **Bots → + → New bot → Import from another app… → Another app…**, and add the local `bots/<name>/` folder. Approve the import plan, reconnect services, and keep automations paused until the old runner is off.

</details>

<details><summary>Gemini CLI</summary>

```sh
gemini extensions install https://github.com/noamsiegel/harness
```

The extension exposes every skill in `skills/`.

</details>

<details><summary>Other harnesses (manual install)</summary>

From your target project, clone the library and link one skill. OMP and Codex read project-local `.agents/skills`:

```sh
git clone https://github.com/noamsiegel/harness.git harness-library
mkdir -p .agents/skills
ln -s "$PWD/harness-library/skills/write-plainly" .agents/skills/write-plainly
```

For Claude Code, use `$HOME/.claude/skills` instead. For another harness, use its documented skill directory. Keep the checkout available, and do not replace an existing destination.

</details>

## Related skills

<details><summary>Third-party skills I use (installed separately, not vendored)</summary>

| Library | Purpose | Install |
| --- | --- | --- |
| [Mobbin](https://github.com/mobbin/skills) | UI references (`mobbin-*`). | `npx skills add mobbin/skills` |
| [Impeccable](https://github.com/pbakaus/impeccable) | Design vocabulary, critique and audit. | `npx impeccable install` |
| [diagram-design](https://github.com/cathrynlavery/diagram-design) | Diagrams. | `npx skills add cathrynlavery/diagram-design` |

</details>

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for authoring, catalog updates and [checks](CONTRIBUTING.md#checks).

Optional install smoke (Bun, OMP, Node.js/npx; network required):

```sh
bun scripts/smoke-harness.ts
```

Uses disposable HOME/XDG roots to check OMP installation, every skill and the canonical rules in its prompt, a headless model turn, Skills CLI installation and Orca discovery. It never copies real credentials or contacts the real Orca runtime. Missing authentication or runtime metadata is reported as a blocker with a nonzero exit. This is separate from the fast offline checks.

## Security

Run scripts only against trusted projects and review commands before granting access. Report vulnerabilities privately through [SECURITY.md](SECURITY.md), not public issues.

## License

Original code and content: [MIT](LICENSE). Bundled third-party assets retain their own licenses; see [third-party notices](THIRD_PARTY_NOTICES.md) and each skill's notices.
