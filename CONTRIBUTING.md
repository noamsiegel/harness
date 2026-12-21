# Contributing to Harness

Follow the [progressive-disclosure contract](skills/create-skill/references/disclosure.md): one owner per fact, pointers elsewhere and safety before action.

Add one self-contained folder under `skills/<name>/`:

```text
skills/example-skill/
  SKILL.md
  LICENSE
  Tools/        # optional scripts and tests
  references/   # optional supporting material
```

Start `SKILL.md` with YAML frontmatter. Required here: `name`, `description`, `license: MIT`. The name must match the folder: 1-64 lowercase letters, digits or hyphens, without leading, trailing or consecutive hyphens. Describe what the skill does and when to use it in 1-1024 characters.

Optional fields: `compatibility` (1-500 characters, only real environment requirements), `metadata` (string-to-string map), `allowed-tools` (string). No other keys. See the [Agent Skills specification](https://agentskills.io/specification).

Copy the root [LICENSE](LICENSE) into the skill folder. Keep third-party licenses and notices with bundled assets. Follow [create-skill's disclosure contract](skills/create-skill/references/disclosure.md) for ownership, skill dependencies and private add-ons. Use host-neutral instructions, explicit approval boundaries and documented fallbacks for optional host features.

Never include private data, credentials, personal paths or internal service details. Tests use invented data and fake external services, run offline and cover behavior changes.

Add a linked row to the root README's Skills table and an entry to `.claude-plugin/marketplace.json` in the same change. Stage intended new files so the tracked-file checks see them, then run the [checks](#checks).

Run the added skill's own tests too and wire them into CI. Before publication, scan for secrets with `gitleaks dir skills/<name> --no-banner`.

## Bots

Add one definition at `bots/<name>/BOT.md`. Start with the [create-bot skill](skills/create-bot/SKILL.md), its [frontmatter schema and harness wiring](skills/create-bot/references/bot-format.md), and the [recurring bot](skills/create-bot/Templates/recurring.md) or [project bot](skills/create-bot/Templates/project.md) template.

Require `format: 1`; unknown versions fail closed. Use `kind: recurring` for ongoing work or `kind: project` for finite acceptance and archive conditions. Declare cron schedules with timezones or filtered event sources, public skills, escalation boundaries, all five feedback-loop fields and bounded local memory (`max_chars`: integer 1-2200 Unicode code points). Optional `routines` contains nonempty one-line summaries. Aim under about 400 frontmatter tokens; fetch the detailed body before action. Include every required body section. Referenced local skills must exist here; third-party skills need `external: true` and an HTTPS source.

Keep the definition public and harness-neutral. Store identities, accounts, credentials, approved destinations, trigger IDs and live Now/Remember memory only in local runner configuration or state. Triggers do not authorize writes. OMP, Claude Code and Codex wiring uses available host features with explicit activation approval, never a bundled runner service. Unsupported triggers stay disabled; manual invocation remains valid.

Stage intended bot Markdown so `bun scripts/check.ts` checks its links as well as every definition's schema and referenced skills. For validator changes, add a focused failing-then-passing regression and mutation-check its assertions with rejected definitions and disabled validation. Before publication, run `bun test ./scripts` and scan `bots/` with `gitleaks dir bots --no-banner --redact`.

## Checks

Run from the repository root:

For runbook checker changes, edit `shared/runbook.ts`, then regenerate the skill copies with `bun scripts/sync-runbook.ts` before running checks.

```sh
bun scripts/check.ts
bun scripts/check-rules.ts
bun scripts/check-copies.ts
bun test ./scripts
bun test hooks/read-gate
bun test shared skills/build-feature/Tools skills/fix-bug/Tools skills/address-pr-feedback/Tools
cd skills/create-video/Tools && bun test
```

Each skill's tool guide lists its own setup and checks, including [create-artifact](skills/create-artifact/Tools/README.md), [create-presentation](skills/create-presentation/Tools/README.md), [create-video](skills/create-video/Tools/README.md#verification) and [publish](skills/publish/Tools/README.md).

The create-video tests require Bun, Node.js, Git, FFmpeg/FFprobe, Python 3 and NumPy. CI runs on macOS to exercise the QuickTime handoff routing tests as well as platform-independent logic. Tests use invented data and fake external services; they do not download speech models or launch a player.
