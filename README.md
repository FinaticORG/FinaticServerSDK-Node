# Finatic Server SDK (Node)

Node.js SDK for embedding Finatic in **your backend**. Keep the company API key on the server. Mint a 90-second one-time token for `@finatic/client`, or start a session and redirect to Connect.

## Install

```bash
npm install @finatic/server-node
```

## Quick start

```ts
import { FinaticServer } from '@finatic/server-node';

const finatic = new FinaticServer(process.env['FINATIC_API_KEY']!, {
  apiEnvironment: 'sandbox',
});

// Client iframe: 90-second token. Never send the API key to the browser.
const oneTimeToken = await finatic.v1.getToken();

// Redirect flow: start a session first (getPortalUrl requires it).
const redirectSession = await finatic.v1.startSession();
if (!redirectSession.session_id) {
  const message =
    'error' in redirectSession && redirectSession.error
      ? redirectSession.error
      : 'Session start failed';
  throw new Error(message);
}
const portalUrl = await finatic.v1.getPortalUrl({ mode: 'dark' });

// After account.grant.created, start a session for that portal user, then read.
const portalUserId = 'user-from-connect-onSuccess';
const authenticatedSession = await finatic.v1.startSession({ userId: portalUserId });
if (!authenticatedSession.authenticated) {
  const message = authenticatedSession.error
    ? authenticatedSession.error
    : `Session is ${authenticatedSession.status ?? 'not active'}`;
  throw new Error(message);
}

interface AccountSummary {
  accountId: string;
}

const accounts = await finatic.v1.listAccounts<AccountSummary[]>({
  includeSyncStatus: true,
});
const accountId = accounts.data?.[0]?.accountId;
if (!accountId) {
  throw new Error(accounts.errors[0]?.message ?? 'No granted accounts yet');
}
const orders = await finatic.v1.listOrders({ accountId });
```

Server `v1` data methods return `{ traceId, data, warnings, errors }`. Check `errors` before using `data`.

### Error handling

Each normalized v1 error exposes two identifiers:

- `category` is one of the stable generic categories, such as `CONFLICT`, `VALIDATION`, or
  `RATE_LIMITED`. Branch on this field for broad handling and retry policy.
- `code` preserves the specific API-provided string, such as `IDEMPOTENCY_KEY_REUSED`. Codes are
  open-ended so SDK consumers can handle current and future API errors without losing identity.

When an API response has no usable `code`, the SDK falls back to the derived `category`. Existing
`FinaticV1ErrorCode` imports remain valid as the public type for the open string code, while
`FinaticV1ErrorCategory` represents the closed generic taxonomy.

`fntc_sandbox_` keys use Finatic synthetic data. Broker paper/sim accounts stay `live`.

### Retries

Idempotent requests are retried on HTTP 429, 502, 503 and 504 and on network errors or timeouts:
GET requests, and writes that carry an `Idempotency-Key` (the order commands require one). Writes
without an idempotency key are never retried. Backoff is exponential with full jitter (0.5s base,
8s cap); a `Retry-After` header is honored, and a `Retry-After` longer than 60s returns the error
instead of waiting. Set `maxRetries` (default 3, env `FINATIC_MAX_RETRIES`) in the SDK config; `0`
turns retries off.

```ts
const finatic = new FinaticServer(apiKey, { maxRetries: 5 });
```

### Pagination

Account list endpoints page with `meta.has_more` and `meta.next_page_token` (pass it back as
`pageToken`). The iterators follow pages for you and throw if a page returns an API error:

```ts
for await (const order of finatic.v1.iterateOrders({ accountId, limit: 200 })) {
  console.log(order.orderId);
}
// Also: iteratePositions, iterateBalances, iterateTransactions, iterateAccountResource(resource, ...)
// Order fills are offset-paged; iterateOrderFills follows meta.next_offset.
for await (const fill of finatic.v1.iterateOrderFills({ accountId, orderId })) {
  console.log(fill);
}
```

### SDK identification

Every request sends `X-Finatic-SDK: @finatic/server-node/<version>` alongside the existing headers,
so Finatic can tell which SDK versions are calling the API. It carries no user or account data.

`FinaticServer.init(apiKey, userId?)` is a shortcut that calls `startSession`. Use the constructor + `getToken()` when you only need to hand a token to the browser.

## Exact instrument descriptors

Order legs, fills, events, and positions use generated descriptor types by default. Exact futures
remain distinct from product-root-only identities, and the SDK does not infer missing contract,
expiry, venue, provenance, or identity-quality fields.

```ts
const orders = await finatic.v1.listOrders({ accountId: 'acct_123' });
const instrument = orders.data?.[0]?.legs?.[0]?.instrument;

if (instrument?.future?.identityQuality === 'EXACT') {
  console.log(instrument.future.contractCode); // e.g. MGCZ6
}

await finatic.v1.createAccountOrder({
  accountId: 'acct_123',
  idempotencyKey: crypto.randomUUID(),
  body: {
    order: {
      finaticInstrumentId: 'finatic:future:MGCZ6',
      instrumentId: 418, // provider-native identifiers remain additive
    },
  },
});
```

## Order asset types

The API's lowercase canonical values are the wire contract: `equity`, `equity_option`, `crypto`,
`future`, `future_option`, `forex`, `bond`, `cfd`, `event_contract`. `assetType` / `asset_type` on
`createAccountOrder` and `modifyAccountOrder` accepts the canonical value or the uppercase
`FDXAssetType` names (deprecated aliases, e.g. `OPTION` maps to `equity_option`), and the SDK always
sends the canonical lowercase value. Unrecognized values pass through for the API to reject.
Exports: `OrderAssetType`, `ORDER_ASSET_TYPES`, `ORDER_ASSET_TYPE_ALIASES`, `toOrderAssetTypeWire`.

## Event Contracts (prediction markets)

The package root exports `FDXAssetType` (including `EVENT_CONTRACT`), `AccountOrderSchemaResponse`
and `EventContractCapabilityResponse`. `getAccountOrderSchema()` returns the capability axes
separately: provider offering, implementation evidence, public enablement, account entitlement and
closing-only state. One does not imply another.

```ts
import { FDXAssetType } from '@finatic/server-node';

const schema = await finatic.v1.getAccountOrderSchema({ accountId, action: 'place' });
const ec = schema.data?.eventContract;

if (ec?.publicEnabled && ec.accountEntitled === true && ec.closingOnly === false) {
  await finatic.v1.createAccountOrder({
    accountId,
    idempotencyKey: crypto.randomUUID(),
    body: {
      order: {
        assetType: FDXAssetType.EventContract, // sent as the canonical `event_contract`
        orderType: 'limit',
        action: 'buy',
        positionEffect: 'open', // required: `open` (buy) or `close` (sell)
        symbol: 'EVENT-CONTRACT-SYMBOL',
        orderQty: 1,
        price: 0.42,
      },
    },
  });
}
```

The SDK rejects an Event Contract order without `positionEffect` before sending it
(`EventContractOrderValidationError`). The API enforces the rest and returns typed errors:
entitlement (`ACCOUNT_ASSET_NOT_ENTITLED`), closing-only (`ACCOUNT_ASSET_CLOSING_ONLY`), provider
enablement and unsupported shapes (`UNSUPPORTED_CALLER_INPUT`). Tastytrade supports single-leg limit
buy-to-open and sell-to-close plus cancel. Modify is not supported: cancel and place a new order.

## Embed Connect

1. `v1.getToken()` → pass the token to `FinaticConnect.init(token)` in the browser (token TTL is 90 seconds).
2. Or `v1.startSession()` then `v1.getPortalUrl(...)` → redirect. Treat the full URL as secret.

Wait for webhook `account.grant.created` before treating access as durable.

`startSession().success` means the request completed. Check `authenticated` before account or
trading calls; `status`, `user_id`, `provided_user_id_rejected`, and
`portal_connection_management_pending` explain non-active session states.

## Common commands

| Task       | Command              |
| ---------- | -------------------- |
| Build      | `npm run build`      |
| Test       | `npm test`           |
| Lint       | `npm run lint`       |
| Type check | `npm run type:check` |

## Documentation

This README is the Node SDK contract. Fetch the rest before writing a full integration:

- Quick start: [https://finatic.dev/docs/quick-start/quick-start](https://finatic.dev/docs/quick-start/quick-start)
- Client SDK README: [https://github.com/FinaticORG/FinaticClientSDK/blob/develop/README.md](https://github.com/FinaticORG/FinaticClientSDK/blob/develop/README.md)
- Python SDK README: [https://github.com/FinaticORG/FinaticServerSDK-Python/blob/develop/README.md](https://github.com/FinaticORG/FinaticServerSDK-Python/blob/develop/README.md)
- Embed Connect: [https://finatic.dev/docs/quick-start/portal-configuration](https://finatic.dev/docs/quick-start/portal-configuration)
- Demo apps: [https://github.com/FinaticORG/FinaticDemoApps/blob/develop/README.md](https://github.com/FinaticORG/FinaticDemoApps/blob/develop/README.md)
- API reference: [https://finatic.dev/docs/api-reference](https://finatic.dev/docs/api-reference)
- OpenAPI: [https://finatic.dev/openapi.json](https://finatic.dev/openapi.json)
- Agent index: [https://finatic.dev/llms.txt](https://finatic.dev/llms.txt)
- Agent notes: [https://finatic.dev/AGENTS.md](https://finatic.dev/AGENTS.md)

## Grouped sync webhooks

Subscribe to account-level order and transaction summaries with the public enums:

```ts
import {
  decodeGroupedSyncWebhook,
  verifyWebhook,
  FDXWebhookSubscriptionCreateEventTypesEnum as WebhookEvent,
  type FDXWebhookSubscriptionCreate,
} from '@finatic/server-node';

const subscription: FDXWebhookSubscriptionCreate = {
  url: 'https://example.com/webhooks',
  eventTypes: [WebhookEvent.AccountOrdersUpdated, WebhookEvent.AccountTransactionsUpdated],
};
await finatic.v1.createWebhookSubscription(subscription);

// Verify the delivery with verifyWebhook (see "Verifying webhook deliveries"), then decode it.
const verified = verifyWebhook(rawBody, headers, process.env.FINATIC_WEBHOOK_SECRET!);
const event = decodeGroupedSyncWebhook(verified);
console.log(event.data.contractVersion); // account.resource.sync-summary.v1
console.log(event.data.batchId, event.data.origin, event.data.completedAt);
console.log(event.data.result.resourceUrl, event.data.result.cursor);
if (event.eventType === 'account.orders.updated') {
  console.log(event.data.changeCounts.fillsCreated);
}
```

The decoder throws for malformed or non-grouped events; it does not authenticate deliveries,
fetch result URLs, or decode legacy per-resource events. Counts are non-negative integers.
OpenAPI defaults are applied when version fields are omitted. The raw `FDXWebhookPayload`,
`FDXSyncSummaryData`, result/count types, and create/update subscription types are also exported.
Existing FDX v1 methods and event names remain unchanged.

### Verifying webhook deliveries

Every delivery carries `Finatic-Signature: sha256=<hex>` (also sent as `X-Finatic-Signature`): an
HMAC-SHA256 of the exact raw request body, keyed with your endpoint's signing secret as shown in the
portal (use the string as-is; do not hex-decode it). `verifyWebhook` checks it in constant time,
rejects deliveries whose signed `createdAt` is more than `toleranceSeconds` (default 300) from now,
and returns the typed `FDXWebhookPayload`.

```ts
import express from 'express';
import { verifyWebhook, WebhookVerificationError } from '@finatic/server-node';

app.post('/webhooks/finatic', express.raw({ type: 'application/json' }), (req, res) => {
  try {
    const event = verifyWebhook(req.body, req.headers, process.env.FINATIC_WEBHOOK_SECRET!);
    // Deliveries can repeat: dedupe on event.eventId.
    console.log(event.eventType, event.eventId);
    res.sendStatus(204);
  } catch (error) {
    if (error instanceof WebhookVerificationError) {
      res.status(400).send(error.reason);
      return;
    }
    throw error;
  }
});
```

Pass the raw body (string, `Buffer` or `Uint8Array`), never a parsed object: `JSON.stringify` does not
reproduce the signed bytes, so `verifyWebhook` throws a `TypeError` for objects. The
`Finatic-Timestamp` header is not signed, which is why the window uses the body's `createdAt`. Pass
`0` or `null` as `toleranceSeconds` to skip the window, for example when reprocessing a manual
redelivery. Failure reasons: `missing_signature`, `invalid_signature_format`, `signature_mismatch`,
`invalid_payload`, `missing_timestamp`, `timestamp_outside_tolerance`.

Contract provenance and the curated source schemas are committed in
[`docs/grouped-sync-openapi-provenance.json`](docs/grouped-sync-openapi-provenance.json).
