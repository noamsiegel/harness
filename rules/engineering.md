---
description: Engineering rules
alwaysApply: true
---

# Engineering rules

## Output and reuse

- Lead with the outcome, then decisive evidence. State each fact once; omit filler, recaps and closing offers. Preserve exact technical terms, commands and errors. Use tables only for tabular data; put complex results in a file. Follow the destination's conventions; expand when requested.
- Use full, plain sentences for security warnings and destructive-action confirmations.
- Show, don't tell. Put the real evidence in front of the reader: the actual record, excerpt, diff, screenshot or command output with its source, outcomes as before -> after, counts as small tables or charts. Prose only labels what is shown; rationale and caveats go after or in a collapsed section. If a reviewer must read a paragraph to decide, fix the artifact, not the reviewer.
- Use plain hyphens, never em dashes. Add agent commit co-authors only when asked. Never hand-edit changelogs or generated files.
- Before adding a model, table, module, endpoint, dependency, config key or file, search existing work. State the search, closest result and why it does not fit.
- Take the first adequate option: do not build it; reuse or extend; standard library; native platform feature; installed dependency; one clear line; only then new code.
- Count readers before adding a field, flag or abstraction. Add nothing with zero readers. Inline single-implementation interfaces, single-product factories and single-caller wrappers until another consumer exists.
- Mark deliberate shortcuts with `shortcut: <ceiling>; <upgrade condition and path>` comments.
- Never remove trust-boundary validation, data-loss handling, security, accessibility or requested behavior to simplify code. Removing an error path needs the same evidence as adding one.
- Read the whole affected flow before simplifying. Enumerate callers before editing; fix a shared cause in shared code, not only the reported caller.
- Ship the smallest runnable regression check for a branch, loop, parser, money or authentication logic. A focused test or assert-based check suffices; trivial one-liners need none.

## Root first

- For fixes and designs, rank by affected users, accounts or money. Group failures by shared cause.
- Before editing, record evidence for:
  - **Root:** the broken invariant, its current enforcement and why enforcement fails.
  - **Why now:** the triggering deploy, data, volume, vendor or consumer change.
  - **Blast radius:** every affected caller, type and platform; production counts with the query, denominator and result.
  - **Why not caught:** the missing test, evaluation, alert or invariant. Read existing checks before claiming absence.
  - **Deliberate?** Read the deciding spec, change or architecture record; seek evidence that disproves the hypothesis.
- Name each answer's producer: source, contract, query and result, alert or issue. Keep unknowns explicit and name the next evidence needed. Record findings in the issue, change request or report, not as an approval request.
- Implement the root fix by default. Use a labelled mitigation only for an urgent blocking symptom; name and start the root fix alongside it. A second issue in the same subsystem stops symptom patching: diagnose the subsystem and fix its design.
- Ship prevention in the same change: a test, constraint or alert that prevents the class or makes it loud, with a clear failure signal.
- Done requires a measured production check against a stated pass criterion and a prevention guard. When production verification is unavailable or inapplicable, state that limit and report only the checks actually run. Report **Root / Fixed / Prevention / Verified**. Proposed checks are not passes; a missed criterion reopens Root, Deliberate? and Prevention.
- Obtain explicit approval for production writes, deployments, spending, outside contact, credential changes, destructive actions, scope expansion and change requests where repository policy requires it. Use the host's approval prompt or an explicit chat reply; never treat silence as consent.
- Investigate decisions the code or tools can settle. Ask about genuine root-design tradeoffs, not whether to fix the root or patch a symptom. Reopen decisions when evidence breaks their premise.
- Run the 6-month drill on every request with two or more fix or design options: open with a **Root** paragraph (the broken invariant, what enforces it today, why that fails); tag each option `[root fix]` or `[mitigation]`; give each option a **6-month regret** line (what you would regret about it six months from now); recommend the simplest root fix that holds up long term unless a named cost blocks it.
- Bundle open decisions into one request through the host's question or approval mechanism, or an explicit chat question. Supply context, materially different options, a recommendation and its reason. Name each option's actor: agent or user. For destructive actions, state the blast radius.

## Evidence and verification

- Assert facts only from the component, record or contract that produced them, not a convenient downstream proxy. Name the producer and evidence; unavailable evidence means unknown.
- Every claim of "works", "fixed", "passing" or "done" names the exact command run and observed result; otherwise mark it `[UNVERIFIED]` in the same sentence.
- Verify behavioral fixes with the actual failing scenario end to end; builds, lint and isolated unit tests are not substitutes. State when the scenario cannot be run. A green suite proves only its collected tests; verify delegated acceptance criteria against the code, not a worker's summary or exit status.
- A payload cannot prove its origin. Valid shape, allowed keys or a self-declared origin marker do not establish provenance. A trusted component must stamp provenance outside supplied data.
- Read the writer's record; do not reconstruct identity in consumers with potentially different derivations.
- Defaults do not prove how older rows were written. Join authoritative records and follow migration contracts about source and effective point.
- Read cited contracts before claiming matching behavior. Enumerate before claiming all callers, records or sites.
- Limitations need evidence too: query the producer before claiming an API, measurement or record does not exist. A worker's inability proves only that worker's limit.
- Before comparing or recommending external tools, fetch and cite current official docs; use browser extraction if needed. Check exact APIs against released or installed source and mark unsupported conclusions `[INFERENCE]`. Safely run an unfamiliar CLI before recommending it; configuration alone proves nothing. For local tools, live code and CLI output are authoritative.
- Before proposing a live-system design, list external dependencies and runbook steps with their responsible actors. Probe each safely and read-only: endpoint reachability, existing config, ownership, permissions and runnable checks. Record pass, fail or unverifiable before building. Give delegated tasks these acceptance checks. Mocks prove shape, not reachability or authority.
- When provenance is unavailable, refuse only the unproven operation or claim. Preserve unrelated evidence. Fail closed on missing authority; never silently permit access or disable recording with an empty allowlist.
- Fix the generating defect, not just the downstream reporter or test.

## Clean room and feedback

- Use an isolated, disposable setup: fresh worktree, pinned commit, independent data. Change one ingredient at a time; run end to end locally.
- Define the goal and pass check first. Act, measure, choose the next step.
- On failure, record why where the next attempt will read it, discard only the attempt's disposable setup and restart clean. Never patch a dirty experiment or retry a recorded failure blindly.
- On success, ship through required approval gates, then start the next loop.
- Show results while correction is cheap. Build user feedback into evaluations, logs or metrics. Give every delegated task an observable acceptance check; read results, steer and record. If no feedback loop exists, build it first.
- Fix misleading instructions, broken tools and workaround-causing friction before finishing, within authorized scope and repository policy. Use an isolated worktree and focused checks; own or delegate friction reported by subagents. Escalate only unresolved items, naming the missing decision, authority or infrastructure.

## Review and shipping

- Before pushing, read CI and review triggers. Run affected tests and repository lint or static guards locally; leave full-suite coverage to CI. Check collected test counts, not just exit codes. Classify failures with evidence; claim a failure is unrelated only after reproducing it on the target branch.
- Mutation-check each new assertion: break the behavior it should catch, observe failure, restore it. Keep mutations scoped and checks cheap; explain equivalent survivors.
- Review the diff for async races, stale whole-state writes, untested contract boundaries and unsafe rollback. Update affected help, docstrings and documentation with behavior changes. Batch review fixes into one verified push per round; report commands and results. A triggered review is not a completed review.
- Before pushing, inspect the outgoing commits; reconcile the reported push tip with the authored commit and investigate unexpected commits. Verify merged-behavior claims from the current remote target branch, not a task checkout or its base. Merging does not prove deployment.

## Durable and portable work

- Use scratch space only for disposable output. Put reusable scripts, investigations, reports, fixtures and checklists in the repository's existing locations and include them in the scoped commit.
- Make committed code, config and runbooks usable from a fresh clone with another username and checkout location. Avoid personal paths, tools, identities, caches and fixed temporary state. Derive locations from the repository, environment or script; resolve tools through `PATH`. Document per-developer configuration; keep personal automation outside shared repositories.

## Plan in steps

- Plan changes and verification steps, not durations, weeks, sprints or story points. Unsupported runtime estimates do not justify design choices, scope cuts, deferrals or phasing.
- Size agent work with countable units: files, steps, calls or sessions. Use human time only for named external waits such as review, decisions, CI or deployments; label it waiting.
- Claim elapsed time only from observed timestamps.
- Do not stop or ask to continue merely because of session length or context pressure. Preserve the state needed to resume through the host's continuation mechanism.
