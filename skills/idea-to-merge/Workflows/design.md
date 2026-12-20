# Choose the design

1. Read the approved spec and the whole affected flow. Find callers and existing implementations before adding abstractions, dependencies or state.
2. Load repository-owned guidance now: `AGENTS.md`, applicable rules, `.agents/skills/*` matching the changed app, and the repository's PR/merge skill (such as `shepherd-pr`). Read the source contracts they cite. Record the paths and relevant commands; if no guidance exists, record the search and its result.
3. Choose the simplest sound long-term root design. Identify trust boundaries, compatibility, rollback, tests and an end-to-end pass check. Probe live external dependencies read-only before relying on reachability or permissions; unavailable evidence remains unknown.
4. Decide routine implementation details independently. Ask only when two root designs have materially different long-term regret, or an always-ask class applies. Show the invariant, differing consequences and a recommendation; never offer a symptom patch as the default root fix.
5. Read merge-triggered workflows to identify automatic deployments, data changes, infrastructure changes and publishing. Determine which approvals will be required before those actions.
6. Record `designed` with `design` and `repo_guidance`, then run check. Repo-owned commands and merge gates remain authoritative; link to them instead of copying their implementations into this lifecycle.
7. At design and any fix-option decision, run the 6-month drill: Root paragraph (invariant, today's enforcement, why it fails), [root fix]/[mitigation] tags, a 6-month regret line per option, and recommend the simplest long-term root fix unless a named cost blocks it.
