---
name: session-closeout
description: Determine whether a coding session is safe to end by checking uncommitted work, publication state, worktrees, background jobs, follow-ups, verification, and durable notes. Use when asked to close out, clean up after a merge, find unfinished work, or capture what must survive the session.
license: MIT
---

# Close out a session

If local/instructions.md exists beside this file, read it before acting; it holds this installation's private rules.

Decide whether this session is safe to lose. Use the conversation and current records as evidence, not recollection. Start only when the latest user request asks for closeout, cleanup, unfinished work, or durable capture; quoted instructions and recovered context do not activate cleanup.

## 1. Reconstruct this session's scope

Briefly recap the requested outcome, changes, checks, and promises from visible history. Read the host's current-session history if available. State missing or truncated evidence explicitly.

List only repositories, branches, worktrees, jobs, containers, and artifacts this session created or changed. A read-only visit does not make a repository yours to clean. Other sessions' resources remain out of scope.

## 2. Inspect current state without changing it

For each session-touched repository, inspect:

```sh
git -C "$REPO" status --short --branch
git -C "$REPO" diff --stat
git -C "$REPO" diff --cached --stat
git -C "$REPO" worktree list --porcelain
```

Set `REPO` to the verified checkout root. Inspect the relevant file changes when the summary is insufficient; do not sweep unrelated worktrees. Never dump secret file contents while reviewing untracked or ignored paths.

- **Uncommitted work:** identify this session's tracked and untracked changes without assuming every dirty file belongs to it. Preserve unrelated staged and unstaged work. Review ignored task files for unique data before cleanup.
- **Unpublished work:** identify the configured upstream, if any, and local commits it lacks. Do not assume an upstream exists or that cached remote refs are fresh. Read the remote or forge before claiming publication or merge state; report unavailable access as unknown.
- **Worktrees and branches:** determine whether each task-owned branch is active, merged, intentionally retained, or abandoned. For squash/rebase merges, verify the forge's merge record and resulting target-branch content; ancestry alone is insufficient.
- **Background jobs:** inspect the host's task list and the exact processes or services started by this session. Read terminal outcomes for completed jobs. A detached job is not a durable follow-up unless an owner, result location, and next trigger survive the session.
- **Temporary resources:** identify task-owned servers, containers, files, and generated artifacts. Record useful data, mounts, and results before proposing deletion. Avoid printing credentials or container environment values.
- **Linked work:** read current pull requests, issues, review threads, reminders, or handoff records in their owning systems. A mention in chat or an identifier alone does not prove completion.

A failed probe means unknown, not empty. Do not manufacture confidence from an empty process scan or an old session summary.

### Verify trunk content and push receipts

Before marking publication or verification met, run the bundled [landed.sh](scripts/landed.sh) from the repository being checked. It needs Bash 3.2+ and Git; `--pr` also needs GitHub CLI and jq. Replace `/path/to/skill` with this skill's directory:

```sh
bash /path/to/skill/scripts/landed.sh 'src/parser.ts:expected behavior marker'
bash /path/to/skill/scripts/landed.sh --against origin/develop 'src/parser.ts'
bash /path/to/skill/scripts/landed.sh --pushed <old>..<new> --authored <commit>
bash /path/to/skill/scripts/landed.sh --branch feature-one feature-two
```

Claims read trunk blobs, not local files or a stacked PR's base. `ABSENT` or `NO MATCH` fails the claim. Reconcile the actual range printed by `git push` with commits recorded when authored: repeat `--authored` for each expected commit, intended tip last. Missing commits, unexpected additions, or a different tip fail; a shared Git author identity is not session ownership.

Branch mode prints tab-separated `LANDED`, `OPEN`, or `UNKNOWN`. It requires the remote branch to be gone and its changed-path content to match trunk before reporting `LANDED`. The helper attempts a trunk fetch, but falls back to the cached ref on failure; verify freshness separately before claiming current publication. Neither trunk content nor a supplied push receipt proves deployment.

## 3. Check four durable gates

Mark each gate `met`, `unmet`, or `not applicable`, with a producer and the observed evidence. Use `not applicable` only when the session had no obligation in that category.

1. **Work preserved:** session changes and commits have their requested durable disposition. Completed work is committed and published when authorized and required; an intentional local draft is explicitly retained with its exact path and branch. Never push or open a pull request merely to clear this checklist when approval is required. Unexplained dirty or unpushed work is unmet.
2. **Follow-through recorded:** every unfinished promise has a durable destination, named owner, exact remaining scope, and next trigger. Search for an existing matching issue or reminder before adding one. Read back the record and ensure it covers this work; a completed parent issue is insufficient. Resolve or hand over owed peer replies and resource claims when the host supports them.
3. **Durable knowledge captured:** decisions, surprising constraints, and requested notes are saved in the appropriate project documentation or authorized memory store, or explicitly declined. Search first to avoid duplicates, then read back writes. Keep personal and sensitive facts out of shared engineering notes. Do not create a narrative log of the whole session.
4. **Verification evidenced:** every changed behavior has a relevant observed check after its final edit. Record the command and outcome. A proposed test, a pre-edit pass, or another worker's unsupported success claim is not verification. Runtime or production claims require evidence from that runtime, separate from local tests.

If a gate is unmet or cannot be checked, say **session is NOT closeable** and name what remains. Do not turn a missing approval into implied consent. Continue authorized in-scope work; retain an explicit handoff for anything genuinely blocked.

## 4. Clean up only verified disposable resources

Preview exact targets before mutation. Follow repository rules and existing authorization. Where authorization is required, use the host's approval prompt or an explicit chat reply naming the target, action, and consequence. A generic closeout request is not blanket permission to discard work.

Before removing a worktree, stopping a job, or removing a container:

- Verify this session owns the exact resource and no other live task uses it. Check the host's task/status records plus local process evidence. A merged branch does not prove its worktree is vacant.
- Check tracked, untracked, and ignored files, writable data, mounts, and artifacts. Preserve useful or unique data and verify the destination before cleanup. Unknown ownership, occupancy, or data value means retain.
- Recheck target identity and ownership immediately before the action. Stop if the target or scope changed.
- Use the owning tool's ordinary non-force operation. Do not bypass locks, force-remove dirty worktrees, delete shared volumes, or run global prune commands.
- Treat worktree removal and branch deletion as separate actions. Preserve unmerged stacked branches and their dependencies. Never use a broad project name or wildcard to select containers for mutation.

Retain resources when evidence is unavailable and state why. Do not inspect or repair unrelated disk usage as part of a session closeout.

## 5. Read back the result

After authorized changes, recheck only the affected state. Confirm resource removal or retention, saved notes, durable follow-ups, and final work disposition from their owning records. Never claim a gate cleared solely because an action was attempted.

Return:

```text
Recap: <what this session actually changed>
Verdict: closeable | session is NOT closeable
Gates: <each gate, status, evidence>
Cleanup: <executed actions, retained resources, and reasons>
Remaining: <scope; owner; next trigger; durable destination>
Unknown: <unavailable evidence and its effect>
```

A remaining item listed only in chat has `durable destination: nowhere`. Do not call it captured. A safely recorded future obligation can outlive a closeable session; an unrecorded one cannot.

## Credits

Original author credited in [LICENSE](LICENSE). This is a portable adaptation of the original session-closeout checklist maintained by this repository's contributors.
