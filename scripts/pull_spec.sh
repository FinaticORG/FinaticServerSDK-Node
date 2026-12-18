#!/usr/bin/env bash
# Pin a FinaticAPI artifact: copy the spec and write provenance with sha256.
# Usage: scripts/pull_spec.sh [ref-or-sha]   (GH_TOKEN needs contents:read on FinaticORG/FinaticAPI)
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; REF="${1:-develop}"
SPEC_DIR="spec"
SHA=$(gh api "repos/FinaticORG/FinaticAPI/commits/$REF" -q .sha)
gh api -H "Accept: application/vnd.github.raw" \
  "repos/FinaticORG/FinaticAPI/contents/artifacts/openapi/finaticapi-v1.json?ref=$SHA" > "$ROOT/$SPEC_DIR/finaticapi-v1.json"
python3 - "$ROOT/$SPEC_DIR" "$SHA" "$REF" <<'PY'
import hashlib, json, sys, pathlib
d, sha, ref = pathlib.Path(sys.argv[1]), sys.argv[2], sys.argv[3]
spec = d / "finaticapi-v1.json"
(d / "finaticapi-v1.provenance.json").write_text(json.dumps({
    "source_repo": "FinaticORG/FinaticAPI", "source_ref": ref, "source_sha": sha,
    "artifact_path": "artifacts/openapi/finaticapi-v1.json",
    "sha256": hashlib.sha256(spec.read_bytes()).hexdigest(),
    "generator": "openapitools/openapi-generator-cli", "generator_version": "7.18.0"}, indent=2) + "\n")
PY
echo "pinned FinaticAPI@$SHA"
