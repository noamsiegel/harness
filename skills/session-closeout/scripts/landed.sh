#!/usr/bin/env bash
# Verify delivered behavior from the trunk tree, not the author's worktree.
# Requires Bash 3.2+ and Git; --pr also requires GitHub CLI and jq.
#
# Usage:
#   landed.sh <path>[:<regex>]...           # trunk paths and optional behavior markers
#   landed.sh --pr <n>...                   # merged PR paths checked on the trunk
#   landed.sh --branch <name>...            # remote branch presence and trunk content
#   landed.sh --against origin/develop ...  # alternate trunk (default origin/main)
#   landed.sh --repo owner/name --pr <n>    # PR metadata in the specified repository
#   landed.sh --pushed <old>..<new> --authored <commit> [--authored <commit> ...]
#
# --pushed reconciles the range printed by git push against the commits recorded
# while authoring. List each expected commit, with the intended tip last. Unknown
# additions or a different tip fail. This checks a supplied receipt, not deployment.
# Claims may accompany reconciliation. --branch is a separate batch mode.
#
# Exit 0: checks pass or every branch is LANDED. Exit 1: a claim or receipt fails,
# or a branch is OPEN. Exit 2: invalid input, unavailable refs, or UNKNOWN branches.
set -euo pipefail

AGAINST="origin/main"
REPO=""
CLAIMS=()
PRS=()
BRANCHES=()
PUSHED=""
AUTHORED=()

while [[ $# -gt 0 ]]; do
	case "$1" in
	--against)
		[[ $# -ge 2 ]] || {
			echo "--against needs a ref" >&2
			exit 2
		}
		AGAINST="$2"
		shift 2
		;;
	--repo)
		[[ $# -ge 2 ]] || {
			echo "--repo needs owner/name" >&2
			exit 2
		}
		REPO="$2"
		shift 2
		;;
	--branch)
		shift
		[[ $# -gt 0 && "$1" != -* ]] || {
			echo "--branch needs at least one name" >&2
			exit 2
		}
		while [[ $# -gt 0 && "$1" != -* ]]; do
			BRANCHES+=("$1")
			shift
		done
		;;
	--pr)
		[[ $# -ge 2 ]] || {
			echo "--pr needs a number" >&2
			exit 2
		}
		PRS+=("$2")
		shift 2
		;;
	--pushed | --authored)
		[[ $# -ge 2 && -n "$2" && "$2" != -* ]] || {
			echo "$1 needs a value" >&2
			exit 2
		}
		if [[ "$1" == --pushed ]]; then
			[[ -z "$PUSHED" ]] || { echo "--pushed may appear once" >&2; exit 2; }
			PUSHED="$2"
		else
			AUTHORED+=("$2")
		fi
		shift 2
		;;
	-h | --help)
		sed -n '2,/^set -euo pipefail/{ /^set -euo pipefail/d; p; }' "$0" | sed 's/^# \{0,1\}//'
		exit 0
		;;
	-*)
		echo "unknown option: $1" >&2
		exit 2
		;;
	*)
		CLAIMS+=("$1")
		shift
		;;
	esac
done

branch_content_state() {
	local branch=$1 branch_ref merge_base path
	local -a changed_paths=()

	if ! git check-ref-format --branch "$branch" >/dev/null 2>&1; then
		echo "UNKNOWN"
		return 2
	fi

	branch_ref="refs/heads/$branch"
	if ! git rev-parse --verify "$branch_ref^{commit}" >/dev/null 2>&1 ||
		! git rev-parse --verify "$AGAINST^{commit}" >/dev/null 2>&1 ||
		! merge_base=$(git merge-base "$branch_ref" "$AGAINST" 2>/dev/null); then
		echo "UNKNOWN"
		return 2
	fi

	while IFS= read -r -d '' path; do
		changed_paths+=("$path")
	done < <(git diff --name-only --diff-filter=ACDMRTUXB -z "$merge_base" "$branch_ref")

	if ((${#changed_paths[@]} == 0)) ||
		git diff --quiet "$branch_ref" "$AGAINST" -- "${changed_paths[@]}"; then
		echo "LANDED"
		return 0
	fi

	echo "UNKNOWN"
	return 2
}

# Refresh the trunk used by every content comparison. Network failure degrades to the local ref;
# it does not erase evidence already available in the checkout. Only a remote-tracking trunk
# (`<remote>/<branch>`) can be refreshed; a local ref such as `trunk` is used as-is.
refresh_trunk() {
	[[ "$AGAINST" == */* ]] || return 0
	local trunk_remote="${AGAINST%%/*}" trunk_branch="${AGAINST#*/}"
	if command -v timeout >/dev/null 2>&1; then
		timeout 20 git fetch -q "$trunk_remote" "$trunk_branch" >/dev/null 2>&1 || true
	else
		git fetch -q "$trunk_remote" "$trunk_branch" >/dev/null 2>&1 || true
	fi
}

classify_branches() {
	local remote_heads branch sha ref state state_code
	local any_open=0 any_unknown=0

	refresh_trunk

	if ! remote_heads=$(git ls-remote --heads origin 2>/dev/null); then
		for branch in "${BRANCHES[@]}"; do
			printf '%s\tUNKNOWN\n' "$branch"
		done
		return 2
	fi

	for branch in "${BRANCHES[@]}"; do
		state=""
		if ! git check-ref-format --branch "$branch" >/dev/null 2>&1; then
			state="UNKNOWN"
			any_unknown=1
		else
			while IFS=$'\t' read -r sha ref; do
				if [[ "$ref" == "refs/heads/$branch" ]]; then
					state="OPEN"
					any_open=1
					break
				fi
			done <<<"$remote_heads"
		fi

		if [[ -z "$state" ]]; then
			state_code=0
			state=$(branch_content_state "$branch") || state_code=$?
			if ((state_code != 0)); then
				state="UNKNOWN"
				any_unknown=1
			fi
		fi
		printf '%s\t%s\n' "$branch" "$state"
	done

	if ((any_open)); then
		return 1
	fi
	if ((any_unknown)); then
		return 2
	fi
	return 0
}

if ((${#BRANCHES[@]})); then
	((${#CLAIMS[@]} == 0 && ${#PRS[@]} == 0 && ${#AUTHORED[@]} == 0)) && [[ -z "$REPO" && -z "$PUSHED" ]] || {
		echo "--branch cannot be combined with claims, --pr, --repo, or push reconciliation" >&2
		exit 2
	}
	branch_status=0
	classify_branches || branch_status=$?
	exit "$branch_status"
fi

((${#CLAIMS[@]} + ${#PRS[@]} + ${#AUTHORED[@]})) || {
	echo "usage: landed.sh <path>[:<regex>]... | --pr <n> | --branch <name>... | --pushed <old>..<new> --authored <commit>..." >&2
	exit 2
}

if ((${#CLAIMS[@]} + ${#PRS[@]})); then
	refresh_trunk
	git rev-parse --verify "$AGAINST^{commit}" >/dev/null 2>&1 || {
		echo "trunk ref unavailable: $AGAINST (fetch first)" >&2
		exit 2
	}
fi

status=0

# Reconcile explicit session records, never infer authorship from Git's shared identity.
if [[ -n "$PUSHED" ]] || ((${#AUTHORED[@]})); then
	[[ "$PUSHED" == *..* && "$PUSHED" != *...* && ${#AUTHORED[@]} -gt 0 ]] || {
		echo "--pushed old..new and at least one --authored commit are required together" >&2
		exit 2
	}
	old_ref=${PUSHED%%..*}
	new_ref=${PUSHED#*..}
	[[ -n "$old_ref" && -n "$new_ref" ]] || { echo "push range needs both endpoints" >&2; exit 2; }
	old_oid=$(git rev-parse --verify "$old_ref^{commit}") || exit 2
	new_oid=$(git rev-parse --verify "$new_ref^{commit}") || exit 2
	expected=()
	for authored in "${AUTHORED[@]}"; do
		oid=$(git rev-parse --verify "$authored^{commit}") || exit 2
		expected+=("$oid")
	done
	printf '======== push receipt %s..%s\n' "$old_oid" "$new_oid"
	if [[ "$new_oid" != "${expected[${#expected[@]}-1]}" ]]; then
		echo "  TIP MISMATCH: pushed tip is not the last authored commit"
		status=1
	fi
	actual=$(git rev-list "$old_oid..$new_oid")
	for oid in "${expected[@]}"; do
		if ! grep -Fxq "$oid" <<<"$actual"; then
			printf '  MISSING authored commit %s from pushed range\n' "$oid"
			status=1
		fi
	done
	while IFS= read -r oid; do
		[[ -n "$oid" ]] || continue
		known=0
		for authored in "${expected[@]}"; do
			if [[ "$oid" == "$authored" ]]; then known=1; break; fi
		done
		if (( ! known )); then
			printf '  UNEXPECTED %s\n' "$(git show -s --format='%h %s' "$oid")"
			status=1
		fi
	done <<<"$actual"
	if ((status == 0)); then echo "  reconciled: pushed range contains exactly the recorded commits and intended tip"; fi
fi

# A path exists on the trunk, and optionally contains a marker. This is the whole point: the bytes
# are read from the trunk, so a claim cannot be satisfied by a file that only ever existed locally.
check_claim() {
	local claim=$1 path regex
	if [[ "$claim" == *:* ]]; then
		path="${claim%%:*}"
		regex="${claim#*:}"
	else
		path="$claim"
		regex=""
	fi
	# A claim is repo-relative. Strip a leading `./` rather than handing it to git, where the two
	# halves below would then disagree: `rev:./path` is cwd-relative while a pathspec `./path` under
	# `:(top)` is anchored at the root and matches nothing at all.
	while [[ "$path" == ./* ]]; do path="${path#./}"; done

	if ! git cat-file -e "$AGAINST:$path" 2>/dev/null; then
		printf '  ABSENT   %s\n' "$path"
		printf '           not on %s. Any documentation, ticket, or runnable recipe naming it is wrong.\n' "$AGAINST"
		status=1
		return
	fi

	if [[ -z "$regex" ]]; then
		printf '  present  %s\n' "$path"
		return
	fi

	# `git grep` reads the blob itself: no pipe, so nothing here can be decided by SIGPIPE. The
	# A git show pipeline can report a false failure when grep exits early and Git gets
	# SIGPIPE. Read the blob with git grep instead. Use a top-level literal pathspec so
	# a claim naming `wei[rd].txt` searches `weir.txt` instead, answering about the wrong file.
	if git grep -Eq -e "$regex" "$AGAINST" -- ":(top,literal)$path"; then
		printf '  present  %s  (matches /%s/)\n' "$path" "$regex"
	else
		printf '  NO MATCH %s\n' "$path"
		printf '           exists on %s but nothing matches /%s/ -- the file shipped, the behaviour did not.\n' \
			"$AGAINST" "$regex"
		status=1
	fi
}

if ((${#CLAIMS[@]})); then
	printf '======== claims against %s (%s)\n' "$AGAINST" "$(git rev-parse --short "$AGAINST")"
	for claim in "${CLAIMS[@]}"; do check_claim "$claim"; done
fi

gh_args=()
[[ -n "$REPO" ]] && gh_args=(--repo "$REPO")

for pr in ${PRS[@]+"${PRS[@]}"}; do
	printf '======== PR %s against %s\n' "$pr" "$AGAINST"

	meta=$(gh pr view "$pr" ${gh_args[@]+"${gh_args[@]}"} --json state,baseRefName,headRefOid,mergeCommit,title 2>/dev/null) || {
		echo "  cannot read PR $pr" >&2
		status=1
		continue
	}
	printf '  %s | state=%s | base=%s | merge=%s\n' \
		"$(jq -r '.title' <<<"$meta")" "$(jq -r '.state' <<<"$meta")" \
		"$(jq -r '.baseRefName' <<<"$meta")" "$(jq -r '.mergeCommit.oid // "-"' <<<"$meta" | cut -c1-10)"

	# refs/pull/<n>/head survives a squash merge and a deleted branch, and unlike a local branch it
	# cannot have drifted since. It is also where a foreign commit shows up.
	git fetch -q origin "refs/pull/$pr/head:refs/landed/pr-$pr" --force 2>/dev/null || {
		echo "  cannot fetch refs/pull/$pr/head" >&2
		status=1
		continue
	}

	mb=$(git merge-base "refs/landed/pr-$pr" "$AGAINST" 2>/dev/null) || {
		echo "  no merge base with $AGAINST" >&2
		status=1
		git update-ref -d "refs/landed/pr-$pr" 2>/dev/null || true
		continue
	}

	while IFS= read -r path; do
		[[ -n "$path" ]] || continue
		check_claim "$path"
	done < <(git diff --name-only --diff-filter=AM "$mb" "refs/landed/pr-$pr")

	# Commits on the merged head this machine's user did not write. A foreign commit arriving between
	# authoring and pushing can change what was published; read it before describing delivery.
	me=$(git config user.email 2>/dev/null || true)
	if [[ -n "$me" ]]; then
		foreign=$(git log --format='%h %an <%ae> %s' "$mb..refs/landed/pr-$pr" | grep -v -F "<$me>" || true)
		if [[ -n "$foreign" ]]; then
			printf '  commits not authored by %s:\n' "$me"
			printf '    %s\n' "$foreign"
		fi
	fi

	git update-ref -d "refs/landed/pr-$pr" 2>/dev/null || true
done

exit "$status"
