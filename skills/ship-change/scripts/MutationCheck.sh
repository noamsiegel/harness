#!/usr/bin/env bash
# Check that a focused assertion detects a behavioral mutation, then restore exact bytes.
# Requires Bash 3.2+, Python 3.8+ (literal replacement and cache isolation), and standard Unix tools.
#
# Usage:
#   MutationCheck.sh --file <path> --sed <expr> [--valid <cmd>] [--keep-output <file>] -- <test command...>
#   MutationCheck.sh --file <path> --replace <old> --with <new> [--valid <cmd>] [--keep-output <file>] -- <test command...>
#
# The mutation must change bytes, still parse when --valid is supplied, and fail the
# assertion. Restoration must be byte-identical and the same test must pass again.
# Inspect the reported failure: an import error is not a caught assertion.
# In --valid, {} expands to the target path. Quote it when paths may contain spaces.
# The test command receives its arguments literally; pass the target path explicitly.
# The report shows the last 20 lines. --keep-output saves the full mutated run.
# Each phase uses a fresh Python bytecode cache, removed on exit. A caller's
# PYTHONPYCACHEPREFIX is overridden only for that phase's command.
#
# With a host write-scope guard, supply literal file and output paths, replacement
# operands and test commands so the host can inspect them before execution.
# Mutation and restoration use shell writes for hosts that journal file ownership.
#
# Example:
#   bash scripts/MutationCheck.sh --file lib/parse.sh --replace 'limit=3' --with 'limit=0' \
#     --valid 'bash -n "{}"' -- bash tests/parse.test.sh
#
# Exit: 0 all checks held; 1 a check failed; 2 usage or setup error.
set -euo pipefail

die() { printf 'MutationCheck: %s\n' "$1" >&2; exit 2; }
report() { printf '  %-9s %s\n' "$1" "$2"; }

file="" sed_expr="" old="" new="" valid="" keep="" with_provided=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --file)    file=${2:-}; shift 2 ;;
    --sed)     sed_expr=${2:-}; shift 2 ;;
    --replace) old=${2:-}; shift 2 ;;
    --with)    new=${2:-}; with_provided=1; shift 2 ;;
    --valid)   valid=${2:-}; shift 2 ;;
    --keep-output) keep=${2:-}; shift 2 ;;
    --)        shift; break ;;
    -h|--help) sed -n '2,/^set -euo pipefail/{ /^set -euo pipefail/d; p; }' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *)         die "unexpected argument: $1" ;;
  esac
done

[[ -n "$file" ]] || die "--file is required"
[[ -f "$file" ]] || die "no such file: $file"
[[ $# -gt 0 ]] || die "a test command is required after --"
if [[ -n "$keep" && ! -d "$(dirname "$keep")" ]]; then die "no directory for --keep-output: $keep"; fi
if [[ -n "$sed_expr" && -n "$old" ]]; then die "--sed and --replace are mutually exclusive"; fi
if [[ -z "$sed_expr" && -z "$old" ]]; then die "one of --sed or --replace is required"; fi
# An EMPTY --with is the most natural mutation there is: delete the line and see the test fail.
# Tracking whether the flag appeared, rather than whether its value is non-empty, is what keeps
# `--with ""` working while still catching a `--replace` with no `--with` at all.
[[ -z "$old" || $with_provided -eq 1 ]] || die "--replace requires --with (use --with '' to delete)"

backup=$(mktemp "${TMPDIR:-/tmp}/mutcheck.XXXXXX") || die "cannot create a backup"
log=$(mktemp "${TMPDIR:-/tmp}/mutcheck-log.XXXXXX") || die "cannot create a log"
cp "$file" "$backup"
# Print the tail of the last test run, so "red" shows WHY it went red (an assertion, not an
# import error) and a failed restore shows what is still broken.
show_log() { tail -n 20 "$log" | sed 's/^/    | /'; }

# Restore on ANY exit path, including a failed assertion or a Ctrl-C partway through. A
# mutation left on disk is worse than an unverified fix: it looks like working code.
# The backup outlives the restore so byte-identity can actually be compared afterwards;
# claiming "restored byte-identical" against a deleted reference would be theatre.
restore() { cp "$backup" "$file"; }
cache=""
cleanup() { restore; rm -f "$backup" "$log"; if [[ -n "$cache" ]]; then rm -rf "$cache"; fi; }
trap cleanup EXIT
cache=$(mktemp -d "${TMPDIR:-/tmp}/mutcheck-cache.XXXXXX") || die "cannot create a Python cache directory"

expand() { printf '%s' "${1//\{\}/$file}"; }

if [[ -n "$sed_expr" ]]; then
  sed "$sed_expr" "$backup" >"$file"
else
  # Substitute as literal text, not as a pattern: a fix worth mutating usually contains
  # regex metacharacters, and silently treating `max_retries < 3` or `$(...)` as a pattern
  # is the first failure mode this tool exists to catch.
  # Emit through the shell so write-journaling hosts observe the mutation.
  python3 - "$backup" "$old" "$new" >"$file" <<'PY'
import pathlib, sys
path, old, new = sys.argv[1], sys.argv[2], sys.argv[3]
sys.stdout.buffer.write(pathlib.Path(path).read_bytes().replace(old.encode(), new.encode(), 1))
PY
fi

printf 'MutationCheck  %s\n' "$file"

if cmp -s "$backup" "$file"; then
  report applied FAIL
  printf '\nThe mutation changed nothing, so the test run below would have proved nothing.\n' >&2
  if [[ -n "$old" ]]; then
    printf 'No occurrence of this literal text in the file:\n  %s\n' "$old" >&2
  else
    printf 'This sed expression matched nothing:\n  %s\n' "$sed_expr" >&2
  fi
  exit 1
fi
report applied "ok  ($(diff <(cat "$backup") "$file" | grep -c '^[<>]') lines differ)"

if [[ -n "$valid" ]]; then
  if ! PYTHONPYCACHEPREFIX="$cache/valid" eval "$(expand "$valid")" >/dev/null 2>&1; then
    report valid FAIL
    printf '\nThe mutated file no longer parses, so a failing test proves a broken file\n' >&2
    printf 'rather than a defended behaviour. Mutate the logic, not the syntax.\n' >&2
    exit 1
  fi
  report valid ok
else
  # Not fatal, because some targets have no cheap parse check. Loud, because without one
  # a mutation that merely breaks the file produces `red ok` and `restored ok` and exits 0
  # -- a check that proves nothing while reading as proof. Pass --valid 'bash -n {}',
  # 'python3 -m py_compile {}', 'node --check {}', or whatever rejects a malformed file.
  report valid "SKIPPED - a mutation that only breaks the syntax will read as a pass"
fi

mutated_failed=0
PYTHONPYCACHEPREFIX="$cache/mutated" "$@" >"$log" 2>&1 || mutated_failed=1
if [[ -n "$keep" ]]; then cp "$log" "$keep"; fi
if [[ $mutated_failed -eq 0 ]]; then
  report red FAIL
  printf '\nThe test passed while the fix was mutated away: it does not defend this behaviour.\n' >&2
  exit 1
fi
report red "ok  (test failed under mutation, as required; check the failure is the assertion):"
show_log
if [[ -n "$keep" ]]; then printf '    full output: %s\n' "$keep"; fi

restore
if ! cmp -s "$backup" "$file"; then
  report restored FAIL
  printf '\nThe file is NOT byte-identical after restoring. Do not trust the red above, and\n' >&2
  printf 'check the file before doing anything else.\n' >&2
  exit 1
fi

if ! PYTHONPYCACHEPREFIX="$cache/restored" "$@" >"$log" 2>&1; then
  report restored FAIL
  show_log >&2
  printf '\nThe test still fails after restoring, so the red above was not caused by the\n' >&2
  printf 'mutation. Something else is broken; fix that before trusting any mutation check.\n' >&2
  exit 1
fi
report restored "ok  (byte-identical, test green)"
