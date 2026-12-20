# Contributing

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

Copy the root [LICENSE](LICENSE) into the skill folder. Keep third-party licenses and notices with bundled assets. Keep relative links inside the skill folder so standalone installs work. Use host-neutral instructions, explicit approval boundaries and documented fallbacks for optional host features.

Never include private data, credentials, personal paths or internal service details. Tests use invented data and fake external services, run offline and cover behavior changes.

Add the skill to the root README and marketplace. Stage intended new files so the tracked-file checks see them, then run:

```sh
bun scripts/check.ts
bun test scripts
cd skills/create-video/Tools && bun test
```

Run the added skill's own tests too and wire them into CI. Before publication, scan for secrets with `gitleaks dir skills/<name> --no-banner`.
