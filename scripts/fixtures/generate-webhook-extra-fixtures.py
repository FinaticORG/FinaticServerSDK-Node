"""Generate tests/fixtures/webhook-extra-fixtures.json with the sender's own code.

Runs inside a FinaticBackground checkout (its venv pins finatic-core), not here:

    cd FinaticBackground && .venv/bin/python /path/to/this/script <secret> \
        > webhook-extra-fixtures.json

``<secret>`` is the test-only value stored under ``secret`` in
tests/fixtures/webhook-signature-fixtures.json. Bodies are real
FinaticWebhookOutboundPayload instances serialized and signed with
``src.outbound.webhooks.outbound_service._webhook_wire_json`` and
``sign_webhook_body_json`` (the exact bytes ``deliver_to_target`` sends).

Fixtures: a grouped transactions summary carrying completionEvidence, an
``order.fill.created`` event, and ``account.risk.updated`` (emitted by the
sender but not in the public catalog: exercises unknown-event forward compat).
"""
import contextlib, datetime, io, json, sys
from uuid import UUID

with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
    import logging
    logging.disable(logging.CRITICAL)
    from finatic_core.core.standard_models.outbound_webhook_models import (
        FinaticWebhookOutboundPayload,
    )
    from src.outbound.webhooks.outbound_service import (
        _webhook_wire_json,
        sign_webhook_body_json,
    )

SECRET = sys.argv[1]
CREATED = datetime.datetime(2026, 12, 12, 15, 4, 5, 123456, tzinfo=datetime.UTC)
COMPANY = "9b2d1c4e-7f60-4a1b-8c3d-2e5f6a7b8c9d"
ACCOUNT = "acct_7c1d2e3f"
GRANT = "grant_4a5b6c7d"


def envelope(event_id, event_type, resource_type, resource_id, data):
    return FinaticWebhookOutboundPayload(
        event_id=event_id,
        event_type=event_type,
        created_at=CREATED,
        environment="live",
        company_account_id=COMPANY,
        account_id=ACCOUNT,
        grant_id=GRANT,
        resource={
            "resource_type": resource_type,
            "resource_id": resource_id,
            "account_id": ACCOUNT,
            "grant_id": GRANT,
        },
        data=data,
    )


payloads = {
    "transactions_sync_summary_with_evidence": envelope(
        "evt_a1b2c3d4-0000-4000-8000-000000000001",
        "account.transactions.updated",
        "transactions",
        ACCOUNT,
        {
            "batchId": UUID("2d3e4f50-6a7b-4c8d-9e0f-a1b2c3d4e5f6"),
            "origin": "initialSync",
            "completedAt": CREATED,
            "changeCounts": {"created": 4, "updated": 0, "deleted": 0, "unchanged": 0},
            "result": {
                "resourceUrl": f"/api/v1/accounts/{ACCOUNT}/transactions?syncBatchId=2d3e4f50-6a7b-4c8d-9e0f-a1b2c3d4e5f6",
                "cursor": "c_0002",
            },
            "completionEvidence": {
                "historyCoverage": {
                    "boundaryMode": "fixed_date",
                    "initialRequest": True,
                    "requestedLowerBound": datetime.date(2026, 11, 12),
                    "observedEarliestAt": datetime.datetime(2026, 11, 13, 9, 30, tzinfo=datetime.UTC),
                    "status": "complete",
                    "exhaustionEvidence": "range_exhausted",
                },
                "persistenceAudit": {
                    "status": "succeeded",
                    "savedCount": 4,
                    "persistedTerminalCount": 4,
                    "persistedLifecycleCount": 4,
                    "persistedFillCount": 0,
                    "durableFillCount": 0,
                },
            },
        },
    ),
    "order_fill_created": envelope(
        "evt_a1b2c3d4-0000-4000-8000-000000000002",
        "order.fill.created",
        "orderFill",
        "fill_123",
        {"orderId": "ord_123", "quantity": "5", "price": "187.25"},
    ),
    "account_risk_updated": envelope(
        "evt_a1b2c3d4-0000-4000-8000-000000000003",
        "account.risk.updated",
        "accountRisk",
        ACCOUNT,
        {"status": "restricted", "tradingAllowed": False, "restrictions": ["PDT"]},
    ),
}

out = {
    "generator": "scripts/fixtures/generate-webhook-extra-fixtures.py run in FinaticBackground "
    "(sign_webhook_body_json + _webhook_wire_json, finatic-core 41c604b5)",
    "fixtures": [],
}
for name, body in payloads.items():
    body_json = _webhook_wire_json(body)
    signature = sign_webhook_body_json(body_json, SECRET)
    timestamp = body.created_at.isoformat()
    out["fixtures"].append(
        {
            "name": name,
            "body": body_json,
            "headers": {
                "Content-Type": "application/json",
                "Finatic-Event-Id": body.event_id,
                "Finatic-Timestamp": timestamp,
                "X-Finatic-Event": body.event_type,
                "Finatic-Signature": f"sha256={signature}",
                "X-Finatic-Signature": f"sha256={signature}",
            },
            "createdAt": json.loads(body_json)["createdAt"],
        }
    )
json.dump(out, sys.stdout, indent=2, ensure_ascii=False)
sys.stdout.write("\n")
