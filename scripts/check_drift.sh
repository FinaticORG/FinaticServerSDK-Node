#!/usr/bin/env bash
# CI gate: the curated spec and src/openapi must match what is committed.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; cd "$ROOT"
python3 scripts/curate_spec.py --check --profile server
scripts/generate.sh
if [ -n "$(git status --porcelain --untracked-files=all -- src/openapi spec/curated)" ]; then
  echo "Generated code drifts from the committed tree. Run scripts/generate.sh and commit:" >&2
  git status --short --untracked-files=all -- src/openapi spec/curated | head -50 >&2
  exit 1
fi
echo "generated SDK is reproducible from spec/finaticapi-v1.json"
