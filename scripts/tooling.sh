#!/usr/bin/env bash
# The ONE per-repo entry point to FinaticORG/.github sdk-tooling (identical file in all 11 SDKs;
# canonical copy: sdk-tooling/tooling.sh).
#   scripts/tooling.sh curate_spec [--check]     curate spec/finaticapi-v1.json -> spec/curated
#   scripts/tooling.sh check_drift               curated + generated tree reproducible (needs Docker)
#   scripts/tooling.sh pull_spec [ref]           pin a FinaticAPI artifact (GH_TOKEN: FinaticAPI read)
#   scripts/tooling.sh version get|check|set X.Y.Z
#   scripts/tooling.sh release_changelog --version X.Y.Z | changelog_entry X.Y.Z | check_pin
# The tooling revision is the sha pinned as `tooling_ref:` in .github/workflows/spec-sync.yml (CI
# passes the same sha). SDK_TOOLING_DIR=<path to .github/sdk-tooling> overrides it for local work.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; cd "$ROOT"
DIR="${SDK_TOOLING_DIR:-}"
if [ -z "$DIR" ]; then
  REF="$(sed -n 's/^[[:space:]]*tooling_ref:[[:space:]]*\([0-9a-f]\{40\}\).*/\1/p' .github/workflows/spec-sync.yml | head -1)"
  [ -n "$REF" ] || { echo "no tooling_ref in .github/workflows/spec-sync.yml" >&2; exit 1; }
  CHECKOUT="$ROOT/.sdk-tooling"
  if [ ! -d "$CHECKOUT/.git" ]; then
    git init -q "$CHECKOUT"; git -C "$CHECKOUT" remote add origin https://github.com/FinaticORG/.github.git
  fi
  if [ "$(git -C "$CHECKOUT" rev-parse -q --verify HEAD 2>/dev/null || true)" != "$REF" ]; then
    git -C "$CHECKOUT" fetch -q --depth 1 origin "$REF" && git -C "$CHECKOUT" checkout -q --detach FETCH_HEAD
  fi
  DIR="$CHECKOUT/sdk-tooling"
fi
tool="${1:?usage: scripts/tooling.sh <tool> [args]}"; shift
case "$tool" in
  *.py|*.sh) ;;
  *) if [ -f "$DIR/$tool.py" ]; then tool="$tool.py"; else tool="$tool.sh"; fi ;;
esac
case "$tool" in
  *.py) exec python3 "$DIR/$tool" "$@" ;;
  *) exec bash "$DIR/$tool" "$@" ;;
esac
