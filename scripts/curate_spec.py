#!/usr/bin/env python3
"""Curate the pinned FinaticAPI artifact into per-audience SDK specs.

Profiles:
  server  - partner backend SDKs (Go, Java, C#, Ruby, PHP, ...). Company API key
            operations (session init / sessions) plus session-scoped account data.
  client  - device SDKs (Swift, Kotlin, Dart). Same session-scoped surface, but
            every operation that needs the company API key is removed, so no key
            can ever be wired into a mobile binary. The app backend calls
            /session/init and hands the one-time token to the device.

Rules shared with FinaticServerSDK-Python/scripts/regenerate_openapi.py:
  * input artifact must match spec/finaticapi-v1.provenance.json sha256
  * MCP bootstrap/link surface is forbidden (/api/v1/session/mcp*, mcpbootstrap,
    linkusertomcpsession) and fails the run if it survives curation
  * Notional/Timeinforce inline names are remapped at generation time
Extra rules (multi-language):
  * keep only operations whose x-sdk-audiences contains "sdk"
  * drop x-finatic-internal, owner-portal (owner JWT) and portal (hosted UI) ops
  * drop header parameters that duplicate a security scheme (x-api-key,
    x-session-id) so generated methods do not take the secret as an argument
  * prune components.schemas to the transitive closure of kept operations
"""

from __future__ import annotations

import argparse
import copy
import hashlib
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ARTIFACT = ROOT / "spec/finaticapi-v1.json"
PROVENANCE = ROOT / "spec/finaticapi-v1.provenance.json"
OUT = ROOT / "spec/curated"

FORBIDDEN_PATH_PREFIX = "/api/v1/session/mcp"
FORBIDDEN_MARKERS = (b"mcpbootstrap", b"linkusertomcpsession")
EXCLUDED_TAGS = {"owner-portal", "portal", "mcp", "telemetry", "core", "mt-connectors"}
# Partner-backend concerns that never belong in a device binary.
CLIENT_EXCLUDED_TAGS = {"webhooks", "user-lifecycle"}
# Idiomatic, stable method names for every curated operation. A new SDK
# operation without an entry fails curation, so naming is a reviewed decision.
# (Long-term: FinaticAPI should own these via x-sdk-method-name.)
METHOD_NAMES = {
    "finaticV1GetAccountGrants": "listAccountGrants",
    "finaticV1PostAccountGrantsBatchRevoke": "batchRevokeAccountGrants",
    "finaticV1GetAccountGrantsGrantId": "getAccountGrant",
    "finaticV1PatchAccountGrantsGrantId": "updateAccountGrant",
    "finaticV1PostAccountGrantsGrantIdRevoke": "revokeAccountGrant",
    "finaticV1GetAccounts": "listAccounts",
    "finaticV1GetAccountsAccountId": "getAccount",
    "finaticV1GetAccountsAccountIdBalances": "listBalances",
    "finaticV1GetAccountsAccountIdOrderSchemas": "getOrderSchemas",
    "finaticV1GetAccountsAccountIdOrders": "listOrders",
    "finaticV1PostAccountsAccountIdOrders": "placeOrder",
    "finaticV1DeleteAccountsAccountIdOrdersOrderId": "cancelOrder",
    "finaticV1GetAccountsAccountIdOrdersOrderId": "getOrder",
    "finaticV1PatchAccountsAccountIdOrdersOrderId": "modifyOrder",
    "finaticV1GetAccountsAccountIdOrdersOrderIdEvents": "listOrderEvents",
    "finaticV1GetAccountsAccountIdOrdersOrderIdFills": "listOrderFills",
    "finaticV1GetAccountsAccountIdPositions": "listPositions",
    "finaticV1GetAccountsAccountIdRiskStatus": "getRiskStatus",
    "finaticV1GetAccountsAccountIdTransactions": "listTransactions",
    "finaticV1GetAccountsAccountIdResource": "getAccountResource",
    "finaticV1GetAccountsAllocation": "getAllocation",
    "finaticV1GetAccountsHistory": "getValueHistory",
    "finaticV1GetAccountsRealizedPnl": "getRealizedPnl",
    "finaticV1GetAccountsAccountIdAnalyticsBehavior": "getAccountBehaviorAnalytics",
    "finaticV1GetAccountsAccountIdAnalyticsConcentration": "getAccountConcentrationAnalytics",
    "finaticV1GetAccountsAccountIdAnalyticsRiskAdjusted": "getAccountRiskAdjustedAnalytics",
    "finaticV1GetAccountsAccountIdHoldings": "listAccountHoldings",
    "finaticV1GetAccountsAccountIdHoldingsChanges": "listAccountHoldingsChanges",
    "finaticV1GetAccountsAnalyticsBehavior": "getBehaviorAnalytics",
    "finaticV1GetAccountsAnalyticsConcentration": "getConcentrationAnalytics",
    "finaticV1GetAccountsAnalyticsRiskAdjusted": "getRiskAdjustedAnalytics",
    "finaticV1GetAccountsAccountIdAllocation": "getAccountAllocation",
    "finaticV1GetAccountsAccountIdFills": "listFills",
    "finaticV1GetAccountsAccountIdHistory": "getAccountValueHistory",
    "finaticV1GetAccountsAccountIdRealizedPnl": "getAccountRealizedPnl",
    "finaticV1DeleteCompanyMtIngestHost": "removeMtIngestHost",
    "finaticV1PutCompanyMtIngestHost": "setMtIngestHost",
    "finaticV1GetCompanyMtIngestHostStatus": "getMtIngestHostStatus",
    "finaticV1PostCompanyMtIngestHostVerify": "verifyMtIngestHost",
    "finaticV1GetIntegrationsBrokerOrderSchema": "getPublicOrderSchema",
    "finaticV1PostRealtimeTicket": "createRealtimeTicket",
    "finaticV1GetIntegrations": "listIntegrations",
    "finaticV1PostSessionInit": "initSession",
    "finaticV1GetSessionPortal": "getPortalUrl",
    "finaticV1PostSessionStart": "startSession",
    "finaticV1GetSessionSessionIdUser": "getSessionUser",
    "finaticV1PostSessions": "createSession",
    "finaticV1GetSessionsSessionId": "getSession",
    "finaticV1PostSessionsSessionIdPortalLinks": "createPortalLink",
    "finaticV1GetSessionsSessionIdSyncStatus": "getSessionSyncStatus",
    "finaticV1GetSessionsSessionIdUser": "getSessionUserForCompany",
    "finaticV1PostUsersUserIdBrokerConnectionsOffboarding": "offboardUserBrokerConnections",
    "finaticV1PostUsersUserIdOffboarding": "offboardUser",
    "finaticV1GetWebhooksCatalog": "getWebhookCatalog",
    "finaticV1GetWebhooksPayloadSchema": "getWebhookPayloadSchema",
    "finaticV1GetWebhooksSubscriptions": "listWebhookSubscriptions",
    "finaticV1PostWebhooksSubscriptions": "createWebhookSubscription",
    "finaticV1PatchWebhooksSubscriptionsSubscriptionId": "updateWebhookSubscription",
    "finaticV1PostWebhooksSubscriptionsSubscriptionIdRevoke": "revokeWebhookSubscription",
}
METHODS = {"get", "put", "post", "delete", "patch", "head", "options"}


def verify_provenance() -> None:
    expected = json.loads(PROVENANCE.read_text())["sha256"]
    actual = hashlib.sha256(ARTIFACT.read_bytes()).hexdigest()
    if actual != expected:
        sys.exit(f"artifact sha256 {actual} != provenance {expected}")


def security_names(op: dict, spec: dict) -> set[str]:
    sec = op.get("security", spec.get("security", []))
    return {name for req in sec for name in req}


def keep(path: str, op: dict, spec: dict, profile: str) -> bool:
    if path.rstrip("/").startswith(FORBIDDEN_PATH_PREFIX):
        return False
    if "sdk" not in op.get("x-sdk-audiences", []):
        return False
    if op.get("x-finatic-internal"):
        return False
    if set(op.get("tags", [])) & EXCLUDED_TAGS:
        return False
    if profile == "client" and set(op.get("tags", [])) & CLIENT_EXCLUDED_TAGS:
        return False
    if profile == "client" and "FinaticCompanyApiKey" in security_names(op, spec):
        return False
    if profile == "client" and any(
        p.get("in") == "header" and p.get("name", "").lower() == "x-api-key"
        for p in op.get("parameters", [])
    ):
        return False
    return True


def secret_headers(spec: dict) -> set[str]:
    return {
        s["name"].lower()
        for s in spec.get("components", {}).get("securitySchemes", {}).values()
        if s.get("type") == "apiKey" and s.get("in") == "header"
    }


def refs(node, found: set[str]) -> None:
    if isinstance(node, dict):
        ref = node.get("$ref")
        if isinstance(ref, str) and ref.startswith("#/components/schemas/"):
            found.add(ref.rsplit("/", 1)[1])
        for value in node.values():
            refs(value, found)
    elif isinstance(node, list):
        for value in node:
            refs(value, found)


def curate(spec: dict, profile: str) -> dict:
    out = copy.deepcopy(spec)
    hidden = secret_headers(spec)
    paths = {}
    for path, item in spec["paths"].items():
        new_item = {}
        for method, op in item.items():
            if method not in METHODS or not keep(path, op, spec, profile):
                continue
            op = copy.deepcopy(op)
            original = op["operationId"]
            if original not in METHOD_NAMES:
                sys.exit(f"{profile}: add a METHOD_NAMES entry for new operation {original}")
            op["operationId"] = METHOD_NAMES[original]
            op["x-finatic-operation-id"] = original
            op["parameters"] = [
                p
                for p in op.get("parameters", [])
                if not (p.get("in") == "header" and p.get("name", "").lower() in hidden)
            ]
            if profile == "client":
                op["security"] = [
                    r for r in op.get("security", []) if "FinaticCompanyApiKey" not in r
                ]
            new_item[method] = op
        if new_item:
            for key in ("parameters", "summary", "description"):
                if key in item:
                    new_item[key] = item[key]
            paths[path] = new_item
    out["paths"] = paths

    schemas = out.get("components", {}).get("schemas", {})
    collapse_freeform_unions(schemas)
    needed: set[str] = set(HELPER_SCHEMAS) if profile == "server" else set()
    refs(paths, needed)
    frontier = list(needed)
    while frontier:
        name = frontier.pop()
        found: set[str] = set()
        refs(schemas.get(name, {}), found)
        for dep in found - needed:
            needed.add(dep)
            frontier.append(dep)
    out["components"]["schemas"] = {k: v for k, v in schemas.items() if k in needed}
    if profile == "client":
        out["components"]["securitySchemes"].pop("FinaticCompanyApiKey", None)
    out["components"]["securitySchemes"].pop("FinaticOwnerJWT", None)
    used_tags = {t for item in paths.values() for op in item.values() if isinstance(op, dict) for t in op.get("tags", [])}
    if "tags" in out:
        out["tags"] = [t for t in out["tags"] if t.get("name") in used_tags]
    out["info"]["x-finatic-sdk-profile"] = profile
    return out


FREEFORM = {"additionalProperties": True, "type": "object"}
# Schemas the hand-written helpers decode (webhook events) even when no
# operation references them after collapse_freeform_unions.
HELPER_SCHEMAS = {"FDXWebhookPayload", "FDXSyncSummaryData", "FDXOrdersSyncSummaryChangeCounts"}


def collapse_freeform_unions(node) -> None:
    """anyOf/oneOf [free-form object, X, ...] -> free-form object.

    A free-form object already accepts every member, and generators mishandle
    the union (Java emits `Map<String, Object>.class`, which does not compile).
    Typed decoding of these payloads lives in each SDK's helper layer.
    """
    if isinstance(node, dict):
        for key in ("anyOf", "oneOf"):
            members = node.get(key)
            if isinstance(members, list) and any(m == FREEFORM for m in members):
                nullable = any(m == {"type": "null"} for m in members)
                del node[key]
                if nullable:
                    node["anyOf"] = [dict(FREEFORM), {"type": "null"}]
                else:
                    node.update(FREEFORM)
        for value in node.values():
            collapse_freeform_unions(value)
    elif isinstance(node, list):
        for value in node:
            collapse_freeform_unions(value)


def friendly_schema_name(name: str) -> str:
    """Pydantic generic names -> language-friendly names.

    FinaticResponse_list_FDXBrokerOrder__ -> FDXBrokerOrderListEnvelope
    SuccessPayload_TokenResponseData_     -> TokenResponseDataPayload
    FinaticResponse_list_dict_str__Any___ -> ObjectListEnvelope
    """
    def inner(text: str) -> str:
        text = text.strip("_")
        if text.startswith("list_"):
            return inner(text[5:]) + "List"
        if text.startswith("dict_str__Any") or text.startswith("dict_str_Any"):
            return "Object"
        return text

    for prefix, suffix in (("FinaticResponse_", "Envelope"), ("SuccessPayload_", "Payload")):
        if name.startswith(prefix):
            return inner(name[len(prefix):]) + suffix
    return name


def rename_schemas(spec: dict) -> None:
    schemas = spec["components"]["schemas"]
    mapping = {n: friendly_schema_name(n) for n in schemas}
    targets = list(mapping.values())
    dupes = {t for t in targets if targets.count(t) > 1}
    if dupes:
        sys.exit(f"schema rename collision: {sorted(dupes)}")
    spec["components"]["schemas"] = {mapping[k]: v for k, v in schemas.items()}

    seen: set[int] = set()  # deepcopy keeps shared sub-objects; rename each once

    def walk(node):
        if id(node) in seen:
            return
        seen.add(id(node))
        if isinstance(node, dict):
            ref = node.get("$ref")
            if isinstance(ref, str) and ref.startswith("#/components/schemas/"):
                node["$ref"] = "#/components/schemas/" + mapping[ref.rsplit("/", 1)[1]]
            for v in node.values():
                walk(v)
        elif isinstance(node, list):
            for v in node:
                walk(v)

    walk(spec)


def downgrade_to_oas30(spec: dict) -> dict:
    """OpenAPI 3.1 -> 3.0.3 for generators whose 3.1 support is beta.

    anyOf/oneOf [X, null] -> X + nullable (refs wrapped in allOf), const -> enum,
    examples -> example. Used by dart-dio, which crashes on the 3.1 form.
    """
    out = copy.deepcopy(spec)
    out["openapi"] = "3.0.3"
    seen: set[int] = set()

    def walk(node):
        if id(node) in seen:
            return
        seen.add(id(node))
        if isinstance(node, dict):
            for key in ("anyOf", "oneOf"):
                members = node.get(key)
                if isinstance(members, list) and any(m == {"type": "null"} for m in members):
                    rest = [m for m in members if m != {"type": "null"}]
                    del node[key]
                    node["nullable"] = True
                    if len(rest) == 1:
                        only = rest[0]
                        if "$ref" in only:
                            node["allOf"] = [only]
                        else:
                            for k, v in only.items():
                                node.setdefault(k, v)
                    elif rest:
                        node[key] = rest
            if "const" in node:
                node["enum"] = [node.pop("const")]
            if isinstance(node.get("examples"), list) and "schema" not in node:
                examples = node.pop("examples")
                if examples:
                    node.setdefault("example", examples[0])
            for value in list(node.values()):
                walk(value)
        elif isinstance(node, list):
            for value in node:
                walk(value)

    walk(out)
    return out


# Per-generator quirks, applied to a language-specific copy of the 3.0 spec.
# dart-dio (built_value) emits `result.x = value` instead of a builder replace
# for typed models that also allow additionalProperties; as a plain map the
# provider-specific order fields still round-trip.
LANGUAGE_FREEFORM = {"dart": ("client", ["AccountOrderPayload"])}


def language_variant(spec30: dict, names: list[str]) -> dict:
    out = copy.deepcopy(spec30)
    for name in names:
        schema = out["components"]["schemas"][name]
        out["components"]["schemas"][name] = {
            "type": "object",
            "additionalProperties": True,
            "description": schema.get("description", ""),
        }
    return out


def assert_no_mcp(spec: dict, profile: str) -> None:
    blob = json.dumps(spec).encode()
    surface = re.sub(rb"[^a-z0-9]", b"", blob.lower())
    bad = [m.decode() for m in FORBIDDEN_MARKERS if m in surface]
    bad += [p for p in spec["paths"] if p.startswith(FORBIDDEN_PATH_PREFIX)]
    if bad:
        sys.exit(f"{profile}: forbidden MCP surface survived curation: {bad}")
    if profile == "client" and ("x-api-key" in blob.decode().lower() or "FinaticCompanyApiKey" in blob.decode()):
        sys.exit("client: company API key surface survived curation")


# Product rule: companies / API clients are never offered anything that accepts a
# user's broker login. Curation fails if such a route or model survives.
FORBIDDEN_SCHEMA = re.compile(r"Credential|BrokerConnectionRequest|HostedMt(ConnectOffer|OwnerTerminal|Status|OptOut)")
FORBIDDEN_PROPERTIES = {"password", "credentials", "login", "username", "broker_password", "passphrase"}


def assert_no_broker_credentials(spec: dict, profile: str) -> None:
    bad = [n for n in spec["components"]["schemas"] if FORBIDDEN_SCHEMA.search(n)]
    for name, schema in spec["components"]["schemas"].items():
        bad += [f"{name}.{p}" for p in (schema.get("properties") or {}) if p.lower() in FORBIDDEN_PROPERTIES]
    bad += [p for p in spec["paths"] if "/owner-portal" in p or "/hosted-mt" in p]
    if bad:
        sys.exit(f"{profile}: broker-credential surface survived curation: {sorted(set(bad))}")


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--check", action="store_true", help="fail if spec/curated is stale")
    parser.add_argument("--profile", choices=("server", "client"), action="append",
                        help="profile(s) to write (default: both)")
    args = parser.parse_args()
    verify_provenance()
    spec = json.loads(ARTIFACT.read_text())
    OUT.mkdir(parents=True, exist_ok=True)
    stale = False
    for profile in args.profile or ("server", "client"):
        curated = curate(spec, profile)
        rename_schemas(curated)
        assert_no_mcp(curated, profile)
        assert_no_broker_credentials(curated, profile)
        text = json.dumps(curated, indent=2, sort_keys=True) + "\n"
        target = OUT / f"{profile}.json"
        target30 = OUT / f"{profile}.oas30.json"
        text30 = json.dumps(downgrade_to_oas30(curated), indent=2, sort_keys=True) + "\n"
        variants = {}
        for lang, (lang_profile, names) in LANGUAGE_FREEFORM.items():
            if lang_profile == profile:
                variant = language_variant(json.loads(text30), names)
                variants[OUT / f"{profile}.{lang}.oas30.json"] = json.dumps(variant, indent=2, sort_keys=True) + "\n"
        if args.check:
            for path, content in {target: text, target30: text30, **variants}.items():
                stale |= not path.exists() or path.read_text() != content
            continue
        target.write_text(text)
        target30.write_text(text30)
        for path, content in variants.items():
            path.write_text(content)
        ops = sum(len(v) for v in curated["paths"].values())
        print(f"{profile}: {ops} operations, {len(curated['components']['schemas'])} schemas -> {target.relative_to(ROOT)}")
    if stale:
        print("curated specs are stale; run scripts/generate.sh", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
