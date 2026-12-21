# Migrating from 1.x to 2.0

2.0 moves this SDK onto the design the other server SDKs (Go, Java, .NET, PHP, Ruby, Python) use:
**the generated client** (from `spec/curated/server.json`) plus a **thin hand-written helper
layer**. The hand-written `V1Wrapper` (`src/wrappers/v1.ts`, reachable as `finatic.v1`) is gone, so
the SDK can no longer drift from the API: every operation, including the analytics and holdings
routes that 1.x never wrapped, is generated and typed.

## What changed in shape

| 1.x | 2.0 |
|-----|-----|
| `finatic.v1.<method>(...)` | `finatic.<helper>(...)` for session / portal / order / pagination / realtime helpers; `finatic.<tag>Api.<operation>({ ... })` for every other operation |
| resolves to `{ traceId, data, meta, warnings, errors }`; you check `errors` | resolves to the axios response whose `data` is the generated envelope `{ success: { data, meta }, error, trace_id, warning }`. `successData(response)` gives `success.data`, `successMeta(response)` the paging metadata |
| a non-2xx answer came back in `errors` | a non-2xx answer **rejects** with `FinaticApiError` (`status`, `code`, `category`, `field`, `traceId`, `details`, `retryAfter`) |
| `FinaticApiError.fromV1Error(error, traceId)` on a response error | the error is thrown for you; `fromV1Error` still exists for a normalized error object |
| generic `<T>` return types (`listAccounts<T = unknown>`) | the generated response types |
| positional ids (`getAccount('acct')`) | generated request objects (`getAccount({ accountId: 'acct' })`) |
| `startSession().success` / explicit-token failures could throw | `startSession()` never rejects on API failures; check `success` and `authenticated` (also for an explicit `oneTimeToken`) |
| `new V1Wrapper(...)` / `FinaticServerCore` / `__CUSTOM_CLASS__` | `new FinaticServer(apiKey, config)` only |
| `src/errors`, `src/pagination`, `src/idempotency`, `src/utils/retry`, `src/utils/url-utils` | `src/helpers/errors`, `pagination`, `idempotency`, `retry`, `portal` (all still re-exported from the package root) |
| `setSessionContext(sessionId, companyId, csrfToken)` | `setSessionContext(sessionId, companyId?)`; the `x-company-id` / `x-csrf-token` headers are not part of the API contract and are no longer sent |

## Removed operations

The four `mt-ingest-host` methods are gone because the API removed the routes (the spec pin moved
to FinaticAPI `30800c530170`, which no longer has them): `setMtIngestHost`, `removeMtIngestHost`,
`getMtIngestHostStatus`, `verifyMtIngestHost`. The generated `CompanyApi` and the `MtIngest*`
models went with them.

`listAccounts({ limit, offset, includeSyncStatus })`: the API defines no query parameters on
`GET /api/v1/accounts`, so the generated `listAccounts()` takes none; they were never part of the
contract.

## Method table

Helpers keep their name; they just moved up one level (`finatic.v1.x` → `finatic.x`).

| 1.x (`finatic.v1.…`) | 2.0 |
|---|---|
| `getToken()` | `finatic.getToken()` |
| `startSession({ oneTimeToken, userId })` | `finatic.startSession(...)` (same result object) |
| `getPortalUrl(options)` (all options, incl. `asset_types`) | `finatic.getPortalUrl(options)` |
| `getSessionUser()` | `finatic.getSessionUser()` |
| `getSessionId()` / `getCompanyId()` / `getUserId()` / `isAuthed()` / `environment()` | same names on `finatic` |
| `realtime({ WebSocket })` | `finatic.realtime({ WebSocket })` |
| `createRealtimeTicket()` | `finatic.realtimeApi.createRealtimeTicket()` |
| `createAccountOrder({ accountId, body, idempotencyKey })` | `finatic.createAccountOrder(...)` (same params) |
| `modifyAccountOrder({ accountId, orderId, body, idempotencyKey })` | `finatic.modifyAccountOrder(...)` |
| `cancelAccountOrder({ accountId, orderId, idempotencyKey })` | `finatic.cancelAccountOrder(...)` (new optional `broker`) |
| `getAccountRiskStatus({ accountId })` | `finatic.getAccountRiskStatus({ accountId })` (still throws `FeatureNotSupportedError`) |
| `iterateOrders / iteratePositions / iterateBalances / iterateTransactions({ accountId, limit, pageToken })` | same names on `finatic` |
| `iterateAccountResource(resource, params)` | `finatic.iterateAccountResource(resource, params)` |
| `iterateOrderFills({ accountId, orderId, limit, offset })` | same |
| `iterateAccountFills({ accountId, ... })` | `finatic.iterateAccountFills({ accountId, startDate, endDate, limit, pageToken })` |
| `paginate(...)` (package function) | unchanged, plus `finatic.paginate(...)`; it accepts a generated call's response or envelope |
| `initSession()` | `finatic.sessionApi.initSession()` |
| `getSessionSyncStatus(sessionId?)` | `finatic.sessionsApi.getSessionSyncStatus({ sessionId })` |
| `listAccounts()` / `getAccount(id)` | `accountsApi.listAccounts()` / `accountsApi.getAccount({ accountId })` |
| `listBalances / listPositions / listTransactions / listOrders({ accountId, limit, offset, pageToken })` | `accountsApi.listBalances / listPositions / listTransactions / listOrders({ accountId, ... })` |
| `listAccountResource(resource, params)` | `accountsApi.getAccountResource({ accountId, resource, ... })` |
| `getAccountOrder({ accountId, orderId })` | `accountsApi.getOrder({ accountId, orderId })` |
| `getAccountOrderFills({ accountId, orderId, limit, offset })` | `accountsApi.listOrderFills({ ... })` |
| `getAccountOrderEvents({ accountId, orderId })` | `accountsApi.listOrderEvents({ accountId, orderId })` |
| `getAccountOrderSchema({ accountId, action, broker })` | `accountsApi.getOrderSchemas({ accountId, action, broker })` |
| `listAccountFills({ accountId, ... })` | `accountsApi.listFills({ accountId, ... })` |
| `getAccountsAllocation({ asOf })` / `getAccountAllocation({ accountId, asOf })` | `accountsApi.getAllocation({ asOf })` / `getAccountAllocation({ accountId, asOf })` |
| `getAccountsValueHistory(...)` / `getAccountValueHistory({ accountId, ... })` | `accountsApi.getValueHistory(...)` / `getAccountValueHistory({ accountId, ... })` |
| `getAccountsRealizedPnl(...)` / `getAccountRealizedPnl({ accountId, ... })` | `accountsApi.getRealizedPnl(...)` / `getAccountRealizedPnl({ accountId, ... })` |
| *(new in Node)* | `accountsApi.getBehaviorAnalytics / getAccountBehaviorAnalytics`, `getRiskAdjustedAnalytics / getAccountRiskAdjustedAnalytics`, `getConcentrationAnalytics / getAccountConcentrationAnalytics`, `listAccountHoldings`, `listAccountHoldingsChanges` |
| `listAccountGrants()` / `getAccountGrant(id)` / `updateAccountGrant(id, body)` / `revokeAccountGrant(id)` | `accountGrantsApi.listAccountGrants()` / `getAccountGrant({ grantId })` / `updateAccountGrant({ grantId, fDXAccountGrantUpdate })` / `revokeAccountGrant({ grantId })` |
| `batchRevokeAccountGrants({ body, idempotencyKey })` | `accountGrantsApi.batchRevokeAccountGrants({ idempotencyKey, fDXAccountGrantBatchRevoke })` |
| `offboardBrokerConnection({ userId, accountId, idempotencyKey })` | `userLifecycleApi.offboardUserBrokerConnections({ userId, idempotencyKey, brokerConnectionOffboardingRequest: { accountId } })` |
| `offboardUser(userId, idempotencyKey)` | `userLifecycleApi.offboardUser({ userId, idempotencyKey })` |
| `listIntegrations()` / `getPublicOrderSchema({ broker, action, assetType })` | `integrationsApi.listIntegrations()` / `integrationsApi.getPublicOrderSchema({ broker, action, assetType })` |
| `getWebhookCatalog()` / `getWebhookPayloadSchema(...)` | `webhooksApi.getWebhookCatalog()` / `getWebhookPayloadSchema(...)` |
| `listWebhookSubscriptions()` | `webhooksApi.listWebhookSubscriptions()` |
| `createWebhookSubscription(body)` | `webhooksApi.createWebhookSubscription({ fDXWebhookSubscriptionCreate })` |
| `updateWebhookSubscription(id, body)` | `webhooksApi.updateWebhookSubscription({ subscriptionId, fDXWebhookSubscriptionUpdate })` |
| `revokeWebhookSubscription(id)` | `webhooksApi.revokeWebhookSubscription({ subscriptionId })` |
| `setMtIngestHost / removeMtIngestHost / getMtIngestHostStatus / verifyMtIngestHost` | **removed** (API routes removed) |

## Example

```ts
// 1.x
const result = await finatic.v1.listOrders({ accountId });
if (result.errors.length) throw new Error(result.errors[0].message);
const orders = result.data;

// 2.0
import { successData } from '@finatic/server-node';
const orders = successData(await finatic.accountsApi.listOrders({ accountId })); // rejects with FinaticApiError
```

## Versioning

This is a breaking change: ship it as 2.0.0 (the release tooling owns the bump; this PR does not
change the version).
