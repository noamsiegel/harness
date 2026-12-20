# improve-codebase-documentation Policy

## Progressive Disclosure

Start with the smallest context sufficient for the reader's task. Disclosure is task-dependent, not merely a hierarchy of increasingly long files.

- Entry point: purpose, system boundaries, shared terminology, and descriptive links for the most common tasks.
- Task guide: prerequisites, steps, expected results, and recovery for one task.
- Source contracts: module, class, and function docstrings beside the implementation.
- Deep references: detailed constraints, external-system observations, architecture decisions, and historical evidence, reached when needed.

Readers may enter at any layer. Give each document enough local context to stand alone and a route to related material. Prefer direct links to relevant sections over chains of indexes. Use stable symbols and descriptive headings rather than brittle line-number references.

Offer a few relevant next steps where useful: after a capture guide, link to inspecting its result or diagnosing a failure. Do not append the entire documentation catalog everywhere. Use consistent terminology, descriptive link text, semantic headings, and accessible diagrams with a text explanation.

Safety constraints must be visible before the operation they govern, even in a short guide. Never hide identity checks, credential handling, production-write restrictions, or data-loss risks behind optional reading.

## Evidence and Ownership

Before writing, search existing documentation, skills, source contracts, tests, and command help. State what was searched, the closest reusable material, and why a change is needed. Read directory instructions and READMEs first.

Trace the actual flow and its callers before describing behavior. Source, schema, command implementation, and observed results are evidence; old plans and recalled memory are leads. Tests show what they exercise, not every supported behavior. If documentation disagrees with code, establish the intended contract rather than silently blessing a defect. Separate a discovered code bug from a documentation-only change.

Give each fact one authoritative home. Choose the owner that changes when the fact changes; link other readers to it. Summaries may orient readers but must not become competing specifications. Keep project-specific facts in the project, reusable documentation methodology here, and skill-construction rules in the project's authoring guide.

Do not duplicate generated schemas, option lists, type signatures, configuration defaults, or registries by hand. Reuse existing generators and command help. Add generation or synchronization checks only when there is an actual second representation to maintain. Do not introduce a documentation framework or dependency for a prose rewrite.

## Choosing the Home

- Function or class docstring: observable contract, non-obvious input meaning, output semantics, side effects, exceptions, preconditions, and safety invariants. Include only applicable details; do not restate types or narrate each line.
- Module or package docstring: responsibility, ownership boundaries, collaborating components, and extension seams. Keep local extension instructions here when the module owns that contract.
- Inline comment: a constraint or rationale needed to safely change the nearby code. Put incident chronology and reviewer conversations elsewhere.
- Nearby README: an entry point and a concise explanation of the system's lifecycle and boundaries, linking to source and task guides.
- Task guide or runbook: an operational sequence spanning functions or services, with prerequisites, expected observations, and recovery.
- Reference: detailed facts readers look up. Generate mechanical API reference from authoritative source when the project already supports it.
- Decision or incident record: why a choice was made, its tradeoffs, or time-bounded observations. Distinguish historical evidence from current behavior and planned work.

Prefer docstrings for contracts, not for every kind of knowledge. Separate learning-oriented tutorials, task-oriented how-to guides, reference, and explanation when mixing them would interrupt the reader. These are reader needs, not a requirement to create four directories or documents.

## Writing and Consolidation

Lead with the answer or purpose. Use precise domain terms, active verbs, short paragraphs, and examples that resolve real ambiguity. Explain why and what callers can rely on. Remove filler and repeated explanations. Prefer one idea per sentence and imperative instructions. Use the same term consistently for the same concept. Preserve full grammar, qualifications, safety constraints, and exact technical text when shortening prose.

Match existing docstring conventions; a short summary may be sufficient.

Preserve unique constraints, exceptions, recovery steps, and external-system observations during consolidation. Before retiring a document, map its useful content to a destination, update inbound links, and retain a pointer when external references cannot be updated. Follow repository authorization rules for deletion. Do not rewrite auto-generated files manually.

Use placeholders in examples, never real credentials or private customer data. Show relevant environment and prerequisites. Distinguish illustrative snippets from executable commands and read-only checks from operations that mutate state, cost money, or touch external accounts. Documentation verification does not itself authorize those operations. When an operation requires approval, use the host's approval prompt or an explicit chat reply naming the action and target.

Keep current contracts free of incident history. Date/version external observations when their validity depends on that context. Update documentation alongside the code that owns the behavior; link to owners rather than copying volatile details.

## Verification and Delivery

Check the rewritten claims against the relevant source and supported flow. Resolve local links, headings, symbols, and inbound references affected by moves. Use the repository's existing documentation builder, link checker, formatter, or skill linter where applicable. Review rendered output when layout affects understanding.

Run safe, relevant examples with their stated prerequisites. Do not execute production writes or paid integrations just to validate prose. If an example cannot be exercised, label it unverified and explain the limitation. For docstring edits, confirm that executable statements, doctests, annotations, and tooling-sensitive metadata are unchanged unless explicitly in scope.

Walk one representative reader task from its entry point through the required detail. Check that it can be completed without hidden prerequisites, circular navigation, or missing safety guidance. Structural lint does not prove factual accuracy or future agent behavior.

Report the canonical entry point, what was consolidated, exact verification commands and observed results, and remaining uncertainty. For an audit, report concrete source-backed discrepancies and proposed homes without edits. Keep delivery concise; put extensive evidence in an artifact only when useful.

## Sources and Adaptation

- [PEP 257](https://peps.python.org/pep-0257/): docstring summaries and applicable contracts, including side effects, exceptions, and calling restrictions. Follow the project's established formatting conventions.
- [Diataxis](https://diataxis.fr/): distinguish tutorials, how-to guides, reference, and explanation by reader need.
- [Write the Docs](https://www.writethedocs.org/guide/writing/beginners-guide-to-docs/): audience needs, a useful README, examples, and maintained documentation.
- [axi-axi](https://github.com/CodyEngel/axi-axi/tree/405850d4e5c715a514f4b82b9dec5e58a38658a3) and its [principle index](https://github.com/CodyEngel/axi-axi/blob/405850d4e5c715a514f4b82b9dec5e58a38658a3/skills/axi-axi/SKILL.md): just-in-time slices, useful entry content, contextual next steps, and generated skill content that avoids drift. This is a pinned reference snapshot; the originally consulted revision is not recorded. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

The layered reading path is our documentation adaptation, not a claim of AXI compliance. AXI targets agent-facing CLIs; do not impose TOON, CLI exit conventions, numerical truncation limits, hooks, or a new CLI on ordinary documentation. Refresh upstream sources before claiming their current requirements.
