# Finatic Server SDK (Node)

Node.js SDK for embedding Finatic in **your backend**. Keep the company API key on the server. Mint a 90-second one-time token for `@finatic/client`, or start a session and redirect to Connect.

## Install

```bash
npm install @finatic/server-node
```

## Create a client

```ts
import { FinaticServer } from '@finatic/server-node';

const finatic = new FinaticServer(process.env['FINATIC_API_KEY']!, {
  maxRetries: 3, // optional; 0 disables retries
  timeout: 30_000, // optional, milliseconds
});
console.log(finatic.environment()); // 'live' or 'sandbox', as detected
```

## Quick start

```ts
import { FinaticServer } from '@finatic/server-node';

const finatic = new FinaticServer(process.env['FINATIC_API_KEY']!, {
  apiEnvironment: 'sandbox',
});

// Client iframe: 90-second token. Never send the API key to the browser.
const oneTimeToken = await finatic.getToken();

// Redirect flow: start a session first (getPortalUrl requires it).
const redirectSession = await finatic.startSession();
if (!redirectSession.session_id) {
  const message = redirectSession.error ? redirectSession.error : 'Session start failed';
  throw new Error(message);
}
const portalUrl = await finatic.getPortalUrl({ mode: 'dark' });

// After account.grant.created, start a session for that portal user, then read.
const portalUserId = 'user-from-connect-onSuccess';
const authenticatedSession = await finatic.startSession({ userId: portalUserId });
if (!authenticatedSession.authenticated) {
  const message = authenticatedSession.error
    ? authenticatedSession.error
    : `Session is ${authenticatedSession.status ?? 'not active'}`;
  throw new Error(message);
}

const accounts = (await finatic.accounts.list()) ?? [];
const accountId = accounts[0]?.['accountId'] as string | undefined;
if (!accountId) {
  throw new Error('No granted accounts yet');
}
const orders = await finatic.orders.list(accountId);
```

Runnable, compile-checked versions: [`examples/quickstart.ts`](examples/quickstart.ts) and
[`examples/webhook-handler.ts`](examples/webhook-handler.ts) and [`examples/orders.ts`](examples/orders.ts).

### How the client is built

Every API operation is the **generated client** (from `spec/curated/server.json`), exposed as one
group per resource on `FinaticServer`, with the same call shape in every Finatic SDK:

```ts
await finatic.accounts.list();
await finatic.orders.list(accountId);
await finatic.orders.place(accountId, {/* order */}, { idempotencyKey });
await finatic.orders.fills(accountId, orderId);
await finatic.positions.list(accountId);
await finatic.analytics.realizedPnl(accountId);
await finatic.webhooks.create({/* subscription */});
await finatic.users.offboard(userId, { idempotencyKey });
```

Groups: `accounts`, `accountGrants`, `balances`, `orders`, `fills`, `positions`, `transactions`,
`holdings`, `analytics` (one account), `portfolio` (all accounts), `integrations`, `session`,
`sessions`, `users`, `webhooks`. Arguments follow one rule in every Finatic SDK: required ids and a required request body positionally
(path order, then the body), then one options object for query parameters, paging and `idempotencyKey`
(`finatic.orders.list(accountId, { limit, pageToken })`). The group and method names come from one rename map shared by the
Node, Python and client SDKs, and a conformance test fails CI if this SDK drifts from it.

All groups share one transport that sends the company API key, the session id once a session has
started, `X-Finatic-SDK`, `X-Finatic-Environment` and a request id, retries as described below, and
unwraps the response envelope: **a call resolves to the data itself** and rejects with
`FinaticApiError` on any error. A list result is an array that also carries its paging metadata
(`has_more`, `next_page_token`, `next_offset`); read it with `pageMeta(result)`, or let
`paginate` / `iterate*` walk the pages.

The hand-written layer on top is deliberately thin: session start (`getToken`, `startSession`,
`getSessionUser`), `getPortalUrl`, order commands (`createAccountOrder`, `modifyAccountOrder`,
`cancelAccountOrder`), `getAccountRiskStatus`, pagination (`paginate`, `iterate*`), `realtime()`,
and webhook verification. Upgrading from 1.x? See [MIGRATION.md](MIGRATION.md).

### SDK identification

Every request sends `X-Finatic-SDK: @finatic/server-node/<version>` alongside the existing headers,
so Finatic can tell which SDK versions are calling the API. It carries no user or account data.

`FinaticServer.init(apiKey, userId?)` is a shortcut that calls `startSession`. Use the constructor + `getToken()` when you only need to hand a token to the browser.

## Sandbox vs live

The environment is inferred from the API key: `fntc_sandbox_` keys use sandbox and
every other key uses live, so switching only needs a different key. An explicit
`apiEnvironment` option (or `FINATIC_API_ENVIRONMENT`) overrides the inference.

```ts
const sandbox = new FinaticServer('fntc_sandbox_...'); // sandbox, detected from the key
console.log(sandbox.environment()); // 'sandbox'
```

Precedence: explicit `apiEnvironment` option, then `FINATIC_API_ENVIRONMENT`, then the key prefix,
then `live`. The resolved value is sent as `X-Finatic-Environment`.

## Errors and retries

Every failed call rejects with `FinaticApiError`, whether it comes from a generated reader, a
helper, pagination or the realtime ticket route. It carries `status`, `code`, `category`,
`message`, `field` (the request field the error points at, or `null`), `traceId`, `details` and
`retryAfter` (seconds, from `Retry-After`, or `null`). Network failures after the retry budget
reject with the underlying axios error.

```ts
import { FinaticApiError } from '@finatic/server-node';

try {
  await finatic.accounts.get('acct_123');
} catch (error) {
  if (error instanceof FinaticApiError) {
    console.log(error.status, error.code, error.category, error.field, error.traceId);
  }
  throw error;
}
```

`getAccountRiskStatus` additionally throws `FeatureNotSupportedError` when the integration does not
provide risk status (API answer `422 FEATURE_NOT_SUPPORTED`).

Each error exposes two identifiers:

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
8s cap); a `Retry-After` header is honored, and a `Retry-After` longer than 60s rejects with the error
instead of waiting. Set `maxRetries` (default 3, env `FINATIC_MAX_RETRIES`) in the SDK config; `0`
turns retries off.

```ts
const finatic = new FinaticServer(apiKey, { maxRetries: 5 });
```

## Place an order (idempotency key)

Placing, modifying and cancelling an order requires an `idempotencyKey`. An empty key is rejected
locally before any request is sent. The key is sent as `Idempotency-Key`, and it is what lets the
SDK retry these writes safely after a 429/502/503/504 or a network error. Reuse the same key when you
retry a command yourself; `newIdempotencyKey()` generates one.

```ts
import { newIdempotencyKey } from '@finatic/server-node';

const idempotencyKey = newIdempotencyKey();
const placed = await finatic.createAccountOrder({
  accountId,
  idempotencyKey,
  // Shape depends on the account: GET /api/v1/accounts/{id}/order-schemas (orders.schemas)
  body: {
    order: {
      symbol: 'AAPL',
      assetType: 'equity',
      orderType: 'market',
      action: 'buy',
      orderQty: 1,
      timeInForce: 'day',
    },
  },
});
await finatic.cancelAccountOrder({ accountId, orderId, idempotencyKey: newIdempotencyKey() });
```

## Paginate

List endpoints page with `meta.has_more` and `meta.next_page_token` (pass it back as
`pageToken`). The iterators follow pages for you and throw if a page returns an API error:

```ts
for await (const order of finatic.iterateOrders({ accountId, limit: 200 })) {
  console.log(order.orderId);
}
// Also: iteratePositions, iterateBalances, iterateTransactions, iterateAccountFills,
// iterateAccountResource(resource, ...)
// Order fills are offset-paged; iterateOrderFills follows meta.next_offset.
for await (const fill of finatic.iterateOrderFills({ accountId, orderId })) {
  console.log(fill);
}
```

### Generic `paginate`

`paginate(fetchPage)` turns any generated paged list call (it accepts the axios response or the envelope) into a lazy async iterator. `fetchPage` receives
`{ pageToken?, offset? }`; use `{ mode: 'offset' }` for offset-paged endpoints. An API error on any
page throws `FinaticApiError`, and so does `has_more` with no usable cursor (missing, empty or repeated token, or an offset that does not advance): code `PAGINATION_STALLED`, thrown after the rows already read, so a truncated listing never looks complete.

```ts
import { paginate } from '@finatic/server-node';

for await (const position of paginate((cursor) =>
  finatic.positions.list(accountId, { ...cursor })
)) {
  console.log(position);
}
```

## Verify a webhook

`verifyWebhook(rawBody, headers, secret | secrets[], toleranceSeconds = 300)` checks the HMAC-SHA256
signature and the signed send time and returns the typed event, or throws `WebhookVerificationError`.
Pass the raw body, never a parsed object. Details are under "Verifying webhook deliveries" below.

## Realtime (beta)

Live events over WebSocket. Realtime is rolling out and may not be enabled on every environment
yet; keep webhooks for durable delivery and REST for the first load. It needs a started session
(the ticket route is session-scoped) and the global `WebSocket` (Node 22+), or pass the `WebSocket`
constructor from the `ws` package. A fresh one-time ticket is fetched on every (re)connect.

```ts
await finatic.startSession({ userId });
const realtime = finatic.realtime(); // or realtime({ WebSocket: (await import('ws')).WebSocket })
realtime.onError((error) => console.error(error.code, error.message));
realtime.onResumeGap(() => {
  // Missed events could not be replayed: reload accounts, positions and orders over REST.
});
const subscription = realtime.subscribe(
  { events: ['account.orders.updated'], accounts: [accountId] },
  ({ sequence, event }) => console.log(sequence, event.eventId)
);
// later
subscription.unsubscribe(); // the socket closes with the last subscription
realtime.close();
```

The client pings every 30 seconds, reconnects with jittered backoff (and after two missed pongs),
resumes from the last sequence, and drops duplicate events. `realtime.status` is one of `idle`,
`connecting`, `open`, `reconnecting`, `closed` or `error`; observe it with `onStatusChange`.

## Exact instrument descriptors

Order legs, fills, events, and positions use generated descriptor types by default. Exact futures
remain distinct from product-root-only identities, and the SDK does not infer missing contract,
expiry, venue, provenance, or identity-quality fields.

```ts
const orders = await finatic.orders.list('acct_123');
const instrument = (orders?.[0] as FDXBrokerOrder | undefined)?.legs?.[0]?.instrument;

if (instrument?.future?.identityQuality === 'EXACT') {
  console.log(instrument.future.contractCode); // e.g. MGCZ6
}

await finatic.createAccountOrder({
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
and `EventContractCapabilityResponse`. `orders.schemas()` returns the capability axes
separately: provider offering, implementation evidence, public enablement, account entitlement and
closing-only state. One does not imply another.

```ts
import { FDXAssetType } from '@finatic/server-node';

const schema = await finatic.orders.schemas(accountId, 'place');
const ec = schema?.eventContract;

if (ec?.publicEnabled && ec.accountEntitled === true && ec.closingOnly === false) {
  await finatic.createAccountOrder({
    accountId,
    idempotencyKey: crypto.randomUUID(),
    body: {
      order: {
        assetType: FDXAssetType.EventContract, // sent as the canonical `event_contract`
        orderType: 'limit',
        action: 'buy',
        positionEffect: 'open', // required: `open` (buy) or `close` (sell)
        symbol: 'EVENT-CONTRACT-SYMBOL',
        orderQty: '1', // money, price and quantity are decimal strings: exact digits, never a float
        price: '0.42',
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

### Decimals

Money, price, quantity, balance, fee and rate fields are decimal **strings** (`"0.1000000000000000055511"`),
never `number`: a double rounds anything past about 15 significant digits. Responses and webhook /
realtime events keep the exact digits (`verifyWebhook` and `RealtimeClient` do this for you); if you
parse a webhook yourself, use `parseJsonLossless` from the package, not `JSON.parse`. Order bodies take
decimal strings (`price: '187.25'`) and send their exact digits as a JSON number. A native `number` is still accepted
for compatibility and is sent as its shortest round-trip digits (`0.1` is sent as `0.1`); `NaN`/`Infinity` throw.
Do arithmetic with a
decimal library (`decimal.js`, `big.js`), not `Number`.

## Embed Connect

1. `finatic.getToken()` → pass the token to `FinaticConnect.init(token)` in the browser (token TTL is 90 seconds).
2. Or `finatic.startSession()` then `finatic.getPortalUrl(...)` → redirect. Treat the full URL as secret.

Wait for webhook `account.grant.created` before treating access as durable.

`startSession().success` means the request completed. Check `authenticated` before account or
trading calls; `status`, `user_id`, `provided_user_id_rejected`, and
`portal_connection_management_pending` explain non-active session states.

## Hand-written vs generated files

| Kind                                                                                                | Files                                                                                                                                                                                                          |
| --------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Hand-written (edit these)                                                                           | `src/FinaticServer.ts`, `src/config.ts`, `src/webhooks.ts`, `src/version.ts`, `src/index.ts`, `src/helpers/`, `src/utils/`, `src/realtime/`, `src/core/` (shared with the client TS SDK, kept in sync by hand) |
| Generated from the FinaticAPI OpenAPI contract (do not edit; regenerate with `scripts/generate.sh`) | `src/openapi/**` (never edit)                                                                                                                                                                                  |
| Pinned spec                                                                                         | `spec/` (artifact, provenance, curated server spec)                                                                                                                                                            |

`.gitattributes` marks the generated paths `linguist-generated`, so GitHub collapses them in diffs and leaves them out of language statistics. Keep it in step with this table when generated paths change.

## Common commands

| Task       | Command              |
| ---------- | -------------------- |
| Build      | `npm run build`      |
| Test       | `npm test`           |
| Lint       | `npm run lint`       |
| Type check | `npm run type:check` |

## Supported brokers

Which integrations can read data, place orders, and for which asset classes. Generated from the live Finatic catalog
by [`broker_matrix.py`](https://github.com/FinaticORG/finatic-skills/blob/main/scripts/broker_matrix.py); a scheduled
workflow opens a pull request when it changes.

<!-- broker-matrix:start -->
<!-- Generated by scripts/broker_matrix.py from the live Finatic catalog. Do not edit by hand. -->

122 integrations, generated from the public catalog at [`https://api.finatic.dev/api/v1/integrations`](https://api.finatic.dev/api/v1/integrations). Each name links to its page on [finatic.dev/integrations](https://finatic.dev/integrations).

**Read**: account data (accounts, balances, positions, orders, transactions; exact resources vary by integration). **Trade**: placing orders through Finatic. In the asset columns, _Trade_ means orders can be placed for that asset class and _Read_ means holdings and orders sync but cannot be placed through Finatic. **Status**: Stable, Beta, or Alpha release stage.

| Broker                                                                           | Type            | Read | Trade   | Stocks | Options | Futures | Forex/CFD | Crypto | Auth        | Status |
| -------------------------------------------------------------------------------- | --------------- | ---- | ------- | ------ | ------- | ------- | --------- | ------ | ----------- | ------ |
| [Alpaca](https://finatic.dev/integrations/alpaca)                                | Broker          | Yes  | Yes     | Trade  | Trade   | —       | —         | Trade  | OAuth       | Stable |
| [eToro](https://finatic.dev/integrations/etoro)                                  | Broker          | Yes  | Yes     | Trade  | —       | —       | Trade     | Trade  | OAuth       | Stable |
| [Interactive Brokers](https://finatic.dev/integrations/interactive_brokers)      | Broker          | Yes  | —       | Read   | Read    | —       | Read      | —      | API key     | Stable |
| [MetaTrader 4](https://finatic.dev/integrations/mt4)                             | Broker          | Yes  | Yes     | —      | —       | —       | Trade     | —      | Terminal EA | Stable |
| [MetaTrader 5](https://finatic.dev/integrations/mt5)                             | Broker          | Yes  | Yes     | Trade  | —       | Trade   | Trade     | Trade  | Terminal EA | Stable |
| [NinjaTrader](https://finatic.dev/integrations/ninja_trader)                     | Broker          | Yes  | Yes     | —      | Read    | Trade   | Trade     | —      | OAuth       | Stable |
| [Public](https://finatic.dev/integrations/public)                                | Broker          | Yes  | Yes     | Trade  | Trade   | —       | —         | Trade  | OAuth       | Stable |
| [Rithmic](https://finatic.dev/integrations/rithmic)                              | Broker          | Yes  | Yes     | —      | —       | Trade   | —         | —      | Login       | Stable |
| [Robinhood](https://finatic.dev/integrations/robinhood)                          | Broker          | Yes  | Yes     | Trade  | Trade   | —       | —         | Trade  | Login       | Stable |
| [tastytrade](https://finatic.dev/integrations/tasty_trade)                       | Broker          | Yes  | Yes     | Trade  | Trade   | Trade   | —         | Read   | OAuth       | Stable |
| [TradeLocker](https://finatic.dev/integrations/tradelocker)                      | Broker          | Yes  | Yes     | —      | —       | —       | Trade     | —      | Login       | Stable |
| [TradeStation](https://finatic.dev/integrations/tradestation)                    | Broker          | Yes  | Yes     | Trade  | Trade   | Trade   | —         | —      | OAuth       | Stable |
| [Trading 212](https://finatic.dev/integrations/trading212)                       | Broker          | Yes  | Yes     | Trade  | —       | —       | —         | —      | API key     | Stable |
| [Webull](https://finatic.dev/integrations/webull)                                | Broker          | Yes  | Yes     | Trade  | Trade   | —       | —         | —      | OAuth       | Stable |
| [Aark Digital](https://finatic.dev/integrations/aark_digital)                    | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Beta   |
| [Aries](https://finatic.dev/integrations/aries)                                  | Broker          | Yes  | Yes     | Trade  | Trade   | —       | —         | —      | OAuth       | Beta   |
| [Capital.com](https://finatic.dev/integrations/capital_com)                      | Broker          | Yes  | Yes     | —      | —       | —       | Trade     | —      | API key     | Beta   |
| [cTrader](https://finatic.dev/integrations/ctrader)                              | Broker          | Yes  | Partial | —      | —       | —       | Trade     | —      | OAuth       | Beta   |
| [Gains Network gTrade](https://finatic.dev/integrations/gains_network_gtrade)    | Crypto exchange | Yes  | Yes     | —      | —       | —       | —         | Trade  | API key     | Beta   |
| [GMX](https://finatic.dev/integrations/gmx_synthetics)                           | Crypto exchange | Yes  | Yes     | —      | —       | —       | —         | Trade  | API key     | Beta   |
| [Hyperliquid](https://finatic.dev/integrations/hyperliquid)                      | Crypto exchange | Yes  | Yes     | —      | —       | —       | —         | Trade  | API key     | Beta   |
| [OANDA](https://finatic.dev/integrations/oanda)                                  | Broker          | Yes  | Yes     | —      | —       | —       | Trade     | —      | API key     | Beta   |
| [Storm Trade](https://finatic.dev/integrations/storm_trade)                      | Crypto exchange | Yes  | Yes     | —      | —       | —       | —         | Trade  | API key     | Beta   |
| [Veranta (formerly Avantis)](https://finatic.dev/integrations/avantis)           | Crypto exchange | Yes  | Yes     | —      | —       | —       | —         | Trade  | API key     | Beta   |
| [Alp](https://finatic.dev/integrations/alp)                                      | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [ApeX Omni](https://finatic.dev/integrations/apex_omni)                          | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Arkham](https://finatic.dev/integrations/arkham)                                | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Ascendex](https://finatic.dev/integrations/ascendex)                            | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Aster (Perpetuals DEX)](https://finatic.dev/integrations/aster)                 | Crypto exchange | Yes  | Yes     | —      | —       | —       | —         | Trade  | API key     | Alpha  |
| [B2TRADER](https://finatic.dev/integrations/b2trader)                            | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Backpack](https://finatic.dev/integrations/backpack)                            | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Bequant](https://finatic.dev/integrations/bequant)                              | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Bigone](https://finatic.dev/integrations/bigone)                                | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Binance COIN-M Futures](https://finatic.dev/integrations/binancecoinm)          | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Binance Spot](https://finatic.dev/integrations/binance)                         | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Binance USD-M Futures](https://finatic.dev/integrations/binanceusdm)            | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Binance.US](https://finatic.dev/integrations/binanceus)                         | Crypto exchange | Yes  | Yes     | —      | —       | —       | —         | Trade  | API key     | Alpha  |
| [Bingx](https://finatic.dev/integrations/bingx)                                  | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Bit2Me](https://finatic.dev/integrations/bit2me)                                | Crypto exchange | Yes  | Yes     | —      | —       | —       | —         | Trade  | API key     | Alpha  |
| [Bitbns](https://finatic.dev/integrations/bitbns)                                | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Bitfinex](https://finatic.dev/integrations/bitfinex)                            | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Bitflyer](https://finatic.dev/integrations/bitflyer)                            | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Bitget](https://finatic.dev/integrations/bitget)                                | Crypto exchange | Yes  | Yes     | —      | —       | —       | —         | Trade  | API key     | Alpha  |
| [BitMEX](https://finatic.dev/integrations/bitmex)                                | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Bitopro](https://finatic.dev/integrations/bitopro)                              | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Bitrue](https://finatic.dev/integrations/bitrue)                                | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Bitso](https://finatic.dev/integrations/bitso)                                  | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Bitstamp](https://finatic.dev/integrations/bitstamp)                            | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Bitteam](https://finatic.dev/integrations/bitteam)                              | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Bittrade](https://finatic.dev/integrations/bittrade)                            | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Bitvavo](https://finatic.dev/integrations/bitvavo)                              | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Blockchaincom](https://finatic.dev/integrations/blockchaincom)                  | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Blofin](https://finatic.dev/integrations/blofin)                                | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Brex](https://finatic.dev/integrations/brex)                                    | Bank            | Yes  | —       | —      | —       | —       | —         | —      | API key     | Alpha  |
| [BTC Markets](https://finatic.dev/integrations/btcmarkets)                       | Crypto exchange | Yes  | Yes     | —      | —       | —       | —         | Trade  | API key     | Alpha  |
| [Bydfi](https://finatic.dev/integrations/bydfi)                                  | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [CEX.IO](https://finatic.dev/integrations/cex)                                   | Crypto exchange | Yes  | Yes     | —      | —       | —       | —         | Trade  | API key     | Alpha  |
| [Charles Schwab](https://finatic.dev/integrations/schwab)                        | Broker          | Yes  | Yes     | Trade  | Trade   | —       | —         | —      | OAuth       | Alpha  |
| [Coinbase](https://finatic.dev/integrations/coinbase_ccxt)                       | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Coinbase Exchange (Pro API)](https://finatic.dev/integrations/coinbaseexchange) | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Coinbase International](https://finatic.dev/integrations/coinbaseinternational) | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Coincatch](https://finatic.dev/integrations/coincatch)                          | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Coincheck](https://finatic.dev/integrations/coincheck)                          | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Coinmate](https://finatic.dev/integrations/coinmate)                            | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Coinsph](https://finatic.dev/integrations/coinsph)                              | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Crypto.com Exchange](https://finatic.dev/integrations/cryptocom)                | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Currencycloud](https://finatic.dev/integrations/currencycloud)                  | Bank            | Yes  | —       | —      | —       | —       | —         | —      | API key     | Alpha  |
| [Deepcoin](https://finatic.dev/integrations/deepcoin)                            | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Defx (Perps DEX)](https://finatic.dev/integrations/defx)                        | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [DEGIRO](https://finatic.dev/integrations/degiro)                                | Broker          | Yes  | Yes     | Trade  | —       | —       | —         | —      | Login       | Alpha  |
| [Delta Exchange](https://finatic.dev/integrations/delta)                         | Crypto exchange | Yes  | Yes     | —      | —       | —       | —         | Trade  | API key     | Alpha  |
| [Deribit](https://finatic.dev/integrations/deribit)                              | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Derive (Options & Perps)](https://finatic.dev/integrations/derive)              | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [DigiFinex](https://finatic.dev/integrations/digifinex)                          | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Dukascopy](https://finatic.dev/integrations/dukascopy_jforex)                   | Broker          | Yes  | Yes     | —      | —       | —       | Trade     | —      | Login       | Alpha  |
| [dYdX](https://finatic.dev/integrations/dydx)                                    | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Exmo](https://finatic.dev/integrations/exmo)                                    | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Fmfwio](https://finatic.dev/integrations/fmfwio)                                | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Foxbit](https://finatic.dev/integrations/foxbit)                                | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [FXCM](https://finatic.dev/integrations/fxcm)                                    | Broker          | Yes  | Yes     | —      | —       | —       | Trade     | —      | Login       | Alpha  |
| [Gate](https://finatic.dev/integrations/gate)                                    | Crypto exchange | Yes  | Yes     | —      | —       | —       | —         | Trade  | API key     | Alpha  |
| [Gemini](https://finatic.dev/integrations/gemini_ccxt)                           | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Hargreaves Lansdown](https://finatic.dev/integrations/hargreaves_lansdown)      | Broker          | Yes  | —       | —      | —       | —       | —         | —      | Login       | Alpha  |
| [HashKey Global](https://finatic.dev/integrations/hashkey)                       | Crypto exchange | Yes  | Yes     | —      | —       | —       | —         | Trade  | API key     | Alpha  |
| [Hibachi](https://finatic.dev/integrations/hibachi)                              | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Hitbtc](https://finatic.dev/integrations/hitbtc)                                | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Hollaex](https://finatic.dev/integrations/hollaex)                              | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [HTX (Huobi)](https://finatic.dev/integrations/htx)                              | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [IG Group](https://finatic.dev/integrations/ig_group)                            | Broker          | Yes  | Yes     | —      | —       | —       | Trade     | —      | API key     | Alpha  |
| [Increase](https://finatic.dev/integrations/increase_api)                        | Bank            | Yes  | —       | —      | —       | —       | —         | —      | API key     | Alpha  |
| [INDODAX](https://finatic.dev/integrations/indodax)                              | Crypto exchange | Yes  | Yes     | —      | —       | —       | —         | Trade  | API key     | Alpha  |
| [Korbit](https://finatic.dev/integrations/korbit)                                | Crypto exchange | Yes  | Yes     | —      | —       | —       | —         | Trade  | API key     | Alpha  |
| [Kraken](https://finatic.dev/integrations/kraken_ccxt)                           | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [KuCoin](https://finatic.dev/integrations/kucoin)                                | Crypto exchange | Yes  | Yes     | —      | —       | —       | —         | Trade  | API key     | Alpha  |
| [Kucoinfutures](https://finatic.dev/integrations/kucoinfutures)                  | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Latoken](https://finatic.dev/integrations/latoken)                              | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Luno](https://finatic.dev/integrations/luno)                                    | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Mexc](https://finatic.dev/integrations/mexc)                                    | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Mode Trade (L2 Perps)](https://finatic.dev/integrations/modetrade)              | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [moomoo](https://finatic.dev/integrations/moomoo)                                | Broker          | Yes  | Yes     | Trade  | Trade   | —       | —         | —      | OAuth       | Alpha  |
| [Myokx](https://finatic.dev/integrations/myokx)                                  | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [NDAX](https://finatic.dev/integrations/ndax)                                    | Crypto exchange | Yes  | Yes     | —      | —       | —       | —         | Trade  | API key     | Alpha  |
| [Novadax](https://finatic.dev/integrations/novadax)                              | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [OKX](https://finatic.dev/integrations/okx)                                      | Crypto exchange | Yes  | Yes     | —      | —       | —       | —         | Trade  | API key     | Alpha  |
| [Okxus](https://finatic.dev/integrations/okxus)                                  | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Oxfun](https://finatic.dev/integrations/oxfun)                                  | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Paradex](https://finatic.dev/integrations/paradex)                              | Crypto exchange | Yes  | Yes     | —      | —       | —       | —         | Trade  | API key     | Alpha  |
| [PayPal](https://finatic.dev/integrations/paypal_rest_api)                       | Bank            | Yes  | —       | —      | —       | —       | —         | —      | API key     | Alpha  |
| [Phemex](https://finatic.dev/integrations/phemex)                                | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Poloniex](https://finatic.dev/integrations/poloniex)                            | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [RixTrade](https://finatic.dev/integrations/rixtrade)                            | Broker          | Yes  | Yes     | —      | Trade   | —       | —         | —      | API key     | Alpha  |
| [Timex](https://finatic.dev/integrations/timex)                                  | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Tokocrypto](https://finatic.dev/integrations/tokocrypto)                        | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Toobit](https://finatic.dev/integrations/toobit)                                | Crypto exchange | Yes  | Yes     | —      | —       | —       | —         | Trade  | API key     | Alpha  |
| [Trade Republic](https://finatic.dev/integrations/trade_republic)                | Broker          | Yes  | Yes     | Trade  | —       | —       | —         | —      | Login       | Alpha  |
| [Upbit](https://finatic.dev/integrations/upbit)                                  | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Wealthsimple](https://finatic.dev/integrations/wealthsimple)                    | Broker          | Yes  | Yes     | Trade  | —       | —       | —         | —      | Login       | Alpha  |
| [Whitebit](https://finatic.dev/integrations/whitebit)                            | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [WOO X](https://finatic.dev/integrations/woo)                                    | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [WOO X Pro](https://finatic.dev/integrations/woofipro)                           | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [XT.com](https://finatic.dev/integrations/xt)                                    | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |
| [Zonda](https://finatic.dev/integrations/zonda)                                  | Crypto exchange | Yes  | —       | —      | —       | —       | —         | Read   | API key     | Alpha  |

Plus 432 broker-branded entries that reuse a connector listed above, such as MetaTrader brokers. They are listed on [finatic.dev/integrations](https://finatic.dev/integrations).
<!-- broker-matrix:end -->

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

## Verifying webhook deliveries

Every delivery is signed with your endpoint's signing secret as shown in the portal (use the string
as-is; do not hex-decode it).

- **v2 (current):** `Finatic-Signature-Timestamp` is the Unix-seconds **send time** of this attempt
  and `Finatic-Signature-V2` is `v2=<hex>`, an HMAC-SHA256 of `<timestamp>.<raw body>`. Each retry
  or redelivery is signed again with a fresh send time. (All headers are also sent as `X-Finatic-*`.)
- **v1 (compatibility):** `Finatic-Signature: sha256=<hex>`, an HMAC-SHA256 of the raw body.

`verifyWebhook` uses v2 when both v2 headers are present (and then never falls back to v1), otherwise
v1. It compares in constant time and returns the typed event (`FDXVerifiedWebhookEvent`). Its
`eventType` is one of the catalog names (`FDXWebhookEventType`) or, for event types added after your
SDK version, any other string, so handle unknown types by ignoring or logging them.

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
reproduce the signed bytes, so `verifyWebhook` throws a `TypeError` for objects. Failure reasons:
`missing_signature`, `invalid_signature_format`, `signature_mismatch`, `invalid_payload`,
`timestamp_outside_tolerance`.

**Secret rotation.** Pass every active secret: `verifyWebhook(body, headers, [newSecret, oldSecret])`.
A delivery verifies if any secret matches any signature on it (during a rotation overlap Finatic
sends one signature per active secret).

**Replay window and duplicates.**

- The window (`toleranceSeconds`, default 300) is measured on the **signed send time**, never on the
  event's `createdAt`. A retry or backlog delivery of an old event, sent just now, verifies.
  Pass `null` (or `0`) to skip the window.
- **Dedupe on `eventId`.** Delivery is at-least-once; retries resend the same body and `eventId`.
- v1-only deliveries (no v2 headers) have no signed send time, so no window applies to them; rely on
  `eventId` dedupe.

## Event catalog

The catalog has 18 events, generated from the Finatic Core catalog. The former summary events
`account.orders.updated` and `account.transactions.updated` are removed: use the per-item events
(`order.*`, `account.transaction.created`) and the counts on `account.sync.succeeded`.
`account.risk.updated` is a public event.

## License

Licensed under the [Apache License, Version 2.0](LICENSE). See [NOTICE](NOTICE).
The license covers this SDK only; use of the Finatic API and service is subject
to Finatic's terms of service.
