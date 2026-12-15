#!/usr/bin/env bash
# Regenerate src/openapi from spec/finaticapi-v1.json (pinned FinaticAPI artifact).
# Usage: scripts/generate-openapi.sh   (needs docker and npm install for prettier)
# Overlays generator output onto src/openapi: ignored APIs (see
# src/openapi/.openapi-generator-ignore) and MCP bootstrap/link surface are never
# written; hand-kept legacy models stay in place.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; cd "$ROOT"
IMAGE="openapitools/openapi-generator-cli:v7.18.0"
python3 - <<'PY'
import hashlib, json
p = json.load(open("spec/finaticapi-v1.provenance.json"))
h = hashlib.sha256(open("spec/finaticapi-v1.json", "rb").read()).hexdigest()
assert h == p["sha256"], f"spec sha256 {h} != provenance {p['sha256']}"
PY
TMP="$(mktemp -d "${TMPDIR:-/home/claw/work-tmp}/node-gen.XXXXXX")"; trap 'rm -rf -- "$TMP"' EXIT
cp src/openapi/.openapi-generator-ignore "$TMP/"
mkdir -p "$TMP/in"
python3 - "$TMP/in/spec.json" <<'PY'
import json, sys
allowed = {tuple(l.split(None, 1)) for l in open("scripts/openapi-operations.txt")
           if l.strip() and not l.startswith("#")}
allowed = {(m, p.strip()) for m, p in allowed}
spec = json.load(open("spec/finaticapi-v1.json"))
found = set()
for path in list(spec["paths"]):
    item = spec["paths"][path]
    for m in list(item):
        if m in ("get", "put", "post", "delete", "patch"):
            if (m, path) in allowed: found.add((m, path))
            else: del item[m]
    if not any(k in item for k in ("get", "put", "post", "delete", "patch")): del spec["paths"][path]
missing = allowed - found
if missing: sys.exit(f"operations in scripts/openapi-operations.txt missing from spec: {sorted(missing)}")
json.dump(spec, open(sys.argv[1], "w"))
PY
docker run --rm -u "$(id -u):$(id -g)" -v "$TMP/in:/spec:ro" -v "$TMP:/out" "$IMAGE" generate \
  -g typescript-axios -i /spec/spec.json -o /out \
  --additional-properties=withSeparateModelsAndApi=true,apiPackage=api,modelPackage=models,supportsES6=true,useSingleRequestParameter=false \
  --inline-schema-name-mappings Notional=Notional2,Timeinforce=Timeinforce1 \
  --global-property apiDocs=false,modelDocs=false,apiTests=false,modelTests=false \
  --skip-validate-spec >"$TMP/generate.log" 2>&1 || { tail -30 "$TMP/generate.log" >&2; exit 1; }
rm -rf "$TMP/git_push.sh" "$TMP/in"
# Never ship MCP bootstrap/link surface.
find "$TMP" -type f \( -iname '*mcp*' \) -delete
if grep -rIli 'mcpbootstrap\|linkusertomcpsession' "$TMP" --include='*.ts' >/dev/null; then
  echo "forbidden MCP surface in generated output" >&2; exit 1; fi
npx prettier --config "$ROOT/.prettierrc" --write "$TMP/**/*.ts" >/dev/null
# models/index.ts: union of generated and existing export lines (legacy models stay exported).
python3 - "$TMP" <<'PY'
import sys, pathlib
gen = pathlib.Path(sys.argv[1]) / "models/index.ts"
cur = pathlib.Path("src/openapi/models/index.ts")
lines = [l for l in gen.read_text().splitlines()]
have = set(lines)
for l in cur.read_text().splitlines():
    if l.startswith("export ") and l not in have and "mcp" not in l.lower() \
       and (cur.parent / (l.split("'./")[1].split("'")[0] + ".ts")).exists():
        lines.append(l); have.add(l)
head = [l for l in lines if not l.startswith("export ")]
body = sorted(l for l in lines if l.startswith("export "))
gen.write_text("\n".join(head + body) + "\n")
PY
# Hand-tuned support files (listed in the ignore file) are never overwritten.
for f in api.ts base.ts common.ts configuration.ts index.ts \
  models/fdxorders-sync-summary-change-counts.ts models/fdxsync-summary-change-counts.ts \
  models/fdxsync-summary-data.ts models/fdxsync-summary-result.ts \
  models/fdxwebhook-payload-resource.ts models/fdxwebhook-payload.ts; do rm -f "$TMP/$f"; done
cp -R "$TMP/." src/openapi/
rm -rf src/openapi/generate.log src/openapi/.gitignore src/openapi/.npmignore src/openapi/.openapi-generator
echo "regenerated src/openapi from FinaticAPI $(python3 -c 'import json;print(json.load(open("spec/finaticapi-v1.provenance.json"))["source_sha"][:12])')"
