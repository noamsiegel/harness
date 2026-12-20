#!/usr/bin/env bash
# Tests for landed.sh's claim check.
#
# The case that matters is a match near the TOP of a file bigger than a pipe buffer. The original
# implementation piped `git show` into `grep -Eq`, so grep quit at the first match, `git` died with
# SIGPIPE, and `set -o pipefail` turned that into "nothing matches" - reported as the file shipping
# without the behaviour. It was position-dependent: the same regex matching late in the same file
# passed. So each fixture below asserts both positions, and the file is padded past 64 KiB
# deliberately; shrink it and the early-match case stops being able to fail.
set -uo pipefail
unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_COMMON_DIR GIT_PREFIX \
	GIT_OBJECT_DIRECTORY GIT_ALTERNATE_OBJECT_DIRECTORIES
# Keep fixture Git commands offline and independent of user hooks and identity.
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1

landed="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/landed.sh"
tmp=$(cd "$(mktemp -d)" && pwd -P)
trap 'rm -rf "$tmp"' EXIT
fails=0

check() {
  local name=$1 expected=$2 actual=$3
  if [[ "$actual" == *"$expected"* ]]; then
    printf '  ok    %s\n' "$name"
  else
    printf '  FAIL  %s\n         wanted: %s\n         got:    %s\n' "$name" "$expected" "${actual//$'\n'/ | }"
    fails=$((fails + 1))
  fi
}

repo="$tmp/repo"
mkdir -p "$repo/nested/deeper"
git -C "$repo" init -q
git -C "$repo" symbolic-ref HEAD refs/heads/main

# ~260 KiB, marker on line 3 and again in the last 20 lines. Well past the 64 KiB pipe buffer, so an
# early-match hit leaves most of the blob unwritten - the SIGPIPE the old pipeline read as absence.
{
  printf 'line one\n'
  printf 'line two\n'
  printf '  const target = tokens[3];\n'
  for _ in {1..4000}; do printf 'filler xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx\n'; done
  printf '  notFound[String(number)] = now.toISOString();\n'
} >"$repo/nested/deeper/shipped.ts"
printf 'nothing to see\n' >"$repo/nested/plain.txt"
# A filename carrying its own pathspec metacharacters, and the decoy a glob reading of it also hits.
# Only the DECOY holds the marker: git matches a literal pathspec as well as a glob, so a fixture
# with the marker in the bracketed file cannot tell the two apart, and the check would pass either
# way. This way, searching `weir.txt` for a claim about `wei[rd].txt` reports a present behaviour
# that the named file does not have.
printf 'no marker here\n' >"$repo/nested/wei[rd].txt"
printf '  const target = tokens[3];\n' >"$repo/nested/weir.txt"
git -C "$repo" add -A
git -C "$repo" -c user.email=test@example.invalid -c user.name=t commit -q -m "ship it"
git -C "$repo" branch -f trunk main

run() { (cd "$1" && bash "$landed" --against trunk "${@:2}" 2>&1); }

early=$(run "$repo" 'nested/deeper/shipped.ts:const target = tokens\[3\]')
check "early match in a large blob is present" "present  nested/deeper/shipped.ts" "$early"
check "early match exits 0" "present" "$early"

late=$(run "$repo" 'nested/deeper/shipped.ts:notFound\[String\(number\)\]')
check "late match is present" "present  nested/deeper/shipped.ts" "$late"

# The claim check must still be able to fail, on both axes.
absent=$(run "$repo" 'nested/deeper/never-shipped.ts')
check "a path not on the trunk is ABSENT" "ABSENT   nested/deeper/never-shipped.ts" "$absent"

unmatched=$(run "$repo" 'nested/plain.txt:const target = tokens\[3\]')
check "a shipped file without the behaviour is NO MATCH" "NO MATCH nested/plain.txt" "$unmatched"

run "$repo" 'nested/plain.txt:const target' >/dev/null
check "an unmatched claim exits nonzero" "1" "$?"

# A claim is repo-relative, not cwd-relative: the same string must resolve from a subdirectory.
nested=$(run "$repo/nested/deeper" 'nested/deeper/shipped.ts:const target = tokens\[3\]')
check "claim resolves the same from a subdirectory" "present  nested/deeper/shipped.ts" "$nested"

# A `./`-prefixed path is the same claim. `rev:./path` is cwd-relative to git and a `./` pathspec
# under `:(top)` matches nothing, so both halves must see the stripped path.
dotted=$(run "$repo" './nested/deeper/shipped.ts:const target = tokens\[3\]')
check "a ./-prefixed claim is present" "present  nested/deeper/shipped.ts" "$dotted"

# The claim names the bracketed file, which lacks the marker; a glob pathspec finds it in `weir.txt`
# and reports a behaviour the named file does not ship.
literal=$(run "$repo" 'nested/wei[rd].txt:const target = tokens\[3\]')
check "a filename's own metacharacters are not globbed onto another file" "NO MATCH nested/wei[rd].txt" "$literal"

# Branch mode refreshes origin/main once, asks the forge once, then classifies every requested name.
origin="$tmp/origin.git"
branch_repo="$tmp/branch-repo"
git init -q --bare "$origin"
git init -q -b main "$branch_repo"
git -C "$branch_repo" config user.email t@e.com
git -C "$branch_repo" config user.name t
printf 'base\n' >"$branch_repo/base.txt"
git -C "$branch_repo" add base.txt
git -C "$branch_repo" commit -q -m "base"
git -C "$branch_repo" remote add origin "$origin"
git -C "$branch_repo" push -q -u origin main
stale_main=$(git -C "$branch_repo" rev-parse refs/remotes/origin/main)
git -C "$branch_repo" checkout -q -b feature
printf 'feature\n' >"$branch_repo/feature.txt"
git -C "$branch_repo" add feature.txt
git -C "$branch_repo" commit -q -m "feature"
git -C "$branch_repo" push -q -u origin feature

open_status=0
open=$(cd "$branch_repo" && bash "$landed" --branch feature 2>&1) || open_status=$?
printf '  branch OPEN output: %s\n' "$open"
check "a remote branch is OPEN" $'feature\tOPEN' "$open"
check "OPEN exits 1" "1" "$open_status"

git -C "$branch_repo" checkout -q main
git -C "$branch_repo" merge -q --no-ff feature -m "merge feature"
git -C "$branch_repo" push -q origin main
git -C "$branch_repo" push -q origin --delete feature
# Simulate another checkout whose remote-tracking trunk did not advance with the squash merge.
git -C "$branch_repo" update-ref refs/remotes/origin/main "$stale_main"

landed_status=0
landed_output=$(cd "$branch_repo" && bash "$landed" --branch feature 2>&1) || landed_status=$?
printf '  branch LANDED output: %s\n' "$landed_output"
check "a merged branch deleted on origin is LANDED" $'feature\tLANDED' "$landed_output"
check "LANDED exits 0" "0" "$landed_status"

git -C "$branch_repo" checkout -q -b still-open
printf 'open\n' >"$branch_repo/open.txt"
git -C "$branch_repo" add open.txt
git -C "$branch_repo" commit -q -m "still open"
git -C "$branch_repo" push -q -u origin still-open

batch_status=0
batch_output=$(cd "$branch_repo" && bash "$landed" --branch feature still-open 2>&1) || batch_status=$?
printf '  branch batch output: %s\n' "${batch_output//$'\n'/ | }"
check "a batch reports its LANDED branch" $'feature\tLANDED' "$batch_output"
check "a batch reports its OPEN branch" $'still-open\tOPEN' "$batch_output"
check "OPEN wins the mixed batch exit" "1" "$batch_status"

repeated_status=0
repeated_output=$(cd "$branch_repo" && bash "$landed" --branch feature --branch still-open 2>&1) || repeated_status=$?
check "repeated --branch flags append names" $'feature\tLANDED' "$repeated_output"
check "repeated --branch flags include the open name" $'still-open\tOPEN' "$repeated_output"
check "repeated mixed batch exits 1" "1" "$repeated_status"

# --against picks which trunk gets refreshed. A branch squash-merged into `develop` with a stale
# local origin/develop must read LANDED against origin/develop, exactly as `main` does above.
git -C "$branch_repo" checkout -q main
git -C "$branch_repo" checkout -q -b develop
git -C "$branch_repo" push -q -u origin develop
stale_develop=$(git -C "$branch_repo" rev-parse refs/remotes/origin/develop)
git -C "$branch_repo" checkout -q -b dev-feature
printf 'dev feature\n' >"$branch_repo/dev-feature.txt"
git -C "$branch_repo" add dev-feature.txt
git -C "$branch_repo" commit -q -m "dev feature"
git -C "$branch_repo" push -q -u origin dev-feature
git -C "$branch_repo" checkout -q develop
git -C "$branch_repo" merge -q --squash dev-feature
git -C "$branch_repo" commit -q -m "squash dev feature"
git -C "$branch_repo" push -q origin develop
git -C "$branch_repo" push -q origin --delete dev-feature
git -C "$branch_repo" update-ref refs/remotes/origin/develop "$stale_develop"

against_status=0
against_output=$(cd "$branch_repo" && bash "$landed" --against origin/develop --branch dev-feature 2>&1) || against_status=$?
printf '  --against develop output: %s\n' "$against_output"
check "--against refreshes the named trunk, not main" $'dev-feature\tLANDED' "$against_output"
check "--against LANDED exits 0" "0" "$against_status"

if ((fails)); then
  printf '%d check(s) failed\n' "$fails"
  exit 1
fi
printf 'all checks passed\n'
