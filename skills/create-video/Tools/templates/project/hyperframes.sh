#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
export DO_NOT_TRACK=1 HYPERFRAMES_NO_TELEMETRY=1 HYPERFRAMES_NO_UPDATE_CHECK=1 HYPERFRAMES_SKIP_SKILLS=1
export TMPDIR="$PWD/.cache/tmp"
mkdir -p "$TMPDIR" out
exec node_modules/.bin/hyperframes "$@"
