#!/usr/bin/env bash
# Curate the pinned FinaticAPI artifact and regenerate src/openapi (typescript-axios).
# Usage: scripts/generate.sh   (needs python3, docker, and `npm ci` for prettier)
# One rule for every Finatic SDK: curate_spec.py (shared FinaticORG/.github sdk-tooling) keeps only operations whose
# x-sdk-audiences contains "sdk" and prunes components to what those operations
# reference, so credential-accepting models never reach the generator.
# Every generated file under src/openapi is replaced; the hand-tuned support files
# listed in src/openapi/.openapi-generator-ignore are kept.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; cd "$ROOT"
PROFILE=server
IMAGE="openapitools/openapi-generator-cli:v7.18.0"
scripts/tooling.sh curate_spec --profile "$PROFILE" >/dev/null
SCRATCH="${TMPDIR:-/home/claw/work-tmp}"; [ -d "$SCRATCH" ] || SCRATCH=/tmp
TMP="$(mktemp -d "$SCRATCH/sdk-gen.XXXXXX")"; trap 'rm -rf -- "$TMP"' EXIT
SPEC="$(mktemp -d "$SCRATCH/sdk-spec.XXXXXX")"; trap 'rm -rf -- "$TMP" "$SPEC"' EXIT
python3 scripts/decimal_spec.py "spec/curated/$PROFILE.json" "$SPEC/$PROFILE.json"  # COV15-04: decimal fields are strings
docker run --rm -u "$(id -u):$(id -g)" -v "$SPEC:/spec:ro" -v "$TMP:/out" "$IMAGE" generate \
  -g typescript-axios -i "/spec/$PROFILE.json" -o /out \
  --additional-properties=withSeparateModelsAndApi=true,apiPackage=api,modelPackage=models,supportsES6=true,useSingleRequestParameter=false \
  --inline-schema-name-mappings Notional=Notional2,Timeinforce=Timeinforce1 \
  --global-property apiDocs=false,modelDocs=false,apiTests=false,modelTests=false \
  --skip-validate-spec >"$TMP/generate.log" 2>&1 || { tail -30 "$TMP/generate.log" >&2; exit 1; }
if grep -rIli 'mcpbootstrap\|linkusertomcpsession' "$TMP" --include='*.ts' >/dev/null; then
  echo "forbidden MCP surface in generated output" >&2; exit 1; fi
npx prettier --config "$ROOT/.prettierrc" --write "$TMP/**/*.ts" >/dev/null
# Hand-tuned files are never overwritten: the support files and the six typed
# webhook / grouped-sync models (the generator collapses their unions) and the
# two position-lot models, exported publicly but referenced by no SDK operation.
HAND_KEPT=(models/fdxorders-sync-summary-change-counts.ts models/fdxsync-summary-change-counts.ts
  models/fdxsync-summary-data.ts models/fdxsync-summary-result.ts
  models/fdxwebhook-payload-resource.ts models/fdxwebhook-payload.ts
  models/fdxbroker-position-lot.ts models/fdxbroker-position-lot-fill.ts)
for f in base.ts common.ts configuration.ts index.ts "${HAND_KEPT[@]}"; do rm -f "$TMP/$f"; done
KEEP="$(mktemp -d "$SCRATCH/sdk-keep.XXXXXX")"; mkdir -p "$KEEP/models"
for f in "${HAND_KEPT[@]}"; do cp "src/openapi/$f" "$KEEP/$f"; done
rm -rf -- src/openapi/api src/openapi/models
mkdir -p src/openapi/models; cp "$KEEP"/models/* src/openapi/models/; rm -rf -- "$KEEP"
rm -rf "$TMP/.openapi-generator-ignore" "$TMP/git_push.sh" "$TMP/generate.log" "$TMP/.gitignore" "$TMP/.npmignore" "$TMP/.openapi-generator"
cp -R "$TMP/." src/openapi/
echo "regenerated src/openapi ($PROFILE profile) from FinaticAPI $(python3 -c 'import json;print(json.load(open("spec/finaticapi-v1.provenance.json"))["source_sha"][:12])')"
