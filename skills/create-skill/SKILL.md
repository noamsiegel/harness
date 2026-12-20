---
name: create-skill
description: Create, update, validate and maintain self-contained Agent Skills using the Agent Skills specification and repository contribution rules. Use for skill authoring, trigger descriptions, progressive disclosure, bundled resources, skill validation, or evidence-based refinement, merge and retirement reviews.
license: MIT
---

# Create a skill

Turn a repeatable task into a small, usable skill. Follow the [Agent Skills specification](https://agentskills.io/specification) and the target repository's contribution rules. Read its existing `CONTRIBUTING.md` before editing; do not invent a separate canonical layout or private runtime policy.

## 1. Establish the task

Extract from the request and existing files:

- What outcome the skill produces and which requests should activate it.
- Which nearby requests must not activate it.
- Required inputs, tools, permissions, and output shape.
- The facts an agent needs that are not already available in source or tool help.

Search the installed skills and target repository for the same workflow. Extend an adequate skill instead of adding a synonym. Ask only for missing decisions the repository and tools cannot answer.

For an existing skill's improvement cycle, read [the maintenance policy](references/maintenance.md). Its local [usage collector](scripts/skill-usage.ts) reports harness loads, coverage and intervention hints as JSON. Refine in this owner; do not create a separate maintenance skill.

## 2. Choose the smallest layout

A skill needs a folder and `SKILL.md`. This repository also requires a per-folder `LICENSE`, copied from its root license.

```text
create-example/
  SKILL.md
  LICENSE
  references/   # optional detailed guidance
  scripts/      # optional deterministic operations and tests
  assets/       # optional templates or static resources
```

The specification permits other directory names. Reuse a repository's existing `Tools/` convention rather than renaming it for style. Do not require a policy file, workflow directory, or tool for a one-page procedure.

Name new skills with a verb-first, lowercase-hyphen name. The folder and frontmatter name must match, use 1-64 ASCII lowercase letters, digits, or hyphens, and have no leading, trailing, or consecutive hyphens.

## 3. Write discoverable frontmatter

```yaml
---
name: create-example
description: Create a specific deliverable from specified inputs. Use when the user requests that deliverable or names its workflow.
license: MIT
---
```

Required by the specification: `name` and a nonempty `description` of at most 1024 characters. This repository additionally requires `license: MIT`.

Only add these optional fields when a reader needs them:

- `compatibility`: real environment requirements, 1-500 characters, not an unnecessary host preference.
- `metadata`: a map of string keys to string values.
- `allowed-tools`: a space-separated string. Support is experimental and host-dependent; it does not grant authority or override approval requirements.

Do not add arbitrary top-level keys. Describe both what the skill does and when it should run. Use concrete task language rather than a list of weak synonyms.

## 4. Write instructions and progressive disclosure

- Put the entry point, decision order, hard safety rules, and result format in `SKILL.md`.
- Keep the entry point under 500 lines and normally under the specification's recommended 5000 tokens. Split by task when detail starts obscuring the route, not to hit an arbitrary file count.
- Link supporting files directly from `SKILL.md`, using relative paths that stay inside the skill folder. Avoid deep chains of references.
- Load only the reference needed for the current step. Do not tell agents to read an entire directory by default.
- Keep each durable rule in one owner file. Workflows give order and link to that rule rather than copying it.
- Give concrete inputs, expected outputs, error handling, and a documented fallback when a tool is optional. Do not turn unavailable tools into fabricated results.
- Use host-neutral approvals: the host's approval prompt or an explicit chat reply. Identify the target and consequence before irreversible or externally visible actions.
- If fresh isolated subagents are available, give each a bounded brief and acceptance check. Otherwise document the equivalent inline sequence; never require a particular model or host-specific delegation tool.
- Use terse, imperative prose and plain hyphens. Exclude private paths, credentials, employer details, internal links, and session history.

## 5. Add resources only when useful

Search for an existing script or native tool first. Add code only for a repeated deterministic operation that instructions alone cannot perform reliably.

Scripts must declare dependencies, have useful help and errors, and make mutation explicit. Keep input validation and authorization at trust boundaries. Add focused offline tests for behavior changes, using invented data and fake external services.

Credit original authors in `SKILL.md`. For substantial adapted text or code, include provenance with a repository-and-revision link, `THIRD_PARTY_NOTICES.md`, and the applicable upstream license text. Do not relabel third-party assets under the skill's license.

## 6. Validate structure and behavior

1. Check frontmatter, folder naming, supported fields, the per-folder license, relative links, and standalone installation without sibling skills.
2. Review one positive trigger, one negative trigger, and one realistic task end to end. Inspect the actual result, not just whether the skill was discovered. For risky effects, use an isolated local fixture or approved dry run.
3. Run the repository's structural validator and focused tests after the last edit. If the reference validator is installed, `skills-ref validate <skill-directory>` is an additional format check, not proof of workflow correctness.
4. In this repository, add intended new files to Git's index so the tracked-file checks can see them, run `bun scripts/check.ts`, and scan each changed skill with `gitleaks dir skills/<name> --no-banner --redact`. Add its catalog entry and any tests to CI through the repository's normal review process.
5. When changing an existing skill, update every directly affected reference and remove obsolete guidance. Do not impose unrelated folder reshuffles.

Report structural checks, behavioral exercise, and unavailable integrations separately. Discovery, installation, and successful execution are different claims.

## Credits

Adapted from Daniel Miessler's [skill-authoring guide](https://github.com/danielmiessler/Personal_AI_Infrastructure/tree/fec59c253b0a030919263f9a08f7477f388dba4c/Packs/pai-createskill-skill/src/skills/CreateSkill). The linked revision is a verified historical source snapshot, not a proven installation revision. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for the upstream MIT license. Format requirements follow the [Agent Skills specification](https://agentskills.io/specification); repository modifications are covered by [LICENSE](LICENSE).
