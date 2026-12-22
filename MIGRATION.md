# Migrating from 2.x to 3.0

3.0 makes the generated calls read the way every Finatic SDK reads. The rename map is one file
(`method-map.json` in FinaticORG/.github `sdk-conformance`); the Python server and JS client SDKs use
the same groups and methods (each in its language's casing), and a conformance test in each SDK fails
if a group or method is missing or named differently. Nothing here is hand-written wrapper code: the
names come from the OpenAPI spec the SDK is generated from.

## What changed in shape

| 2.x                                                                                                                                                                                        | 3.0                                                                                                                                                                                                                                                           |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `finatic.accountsApi.listOrders({ accountId })`                                                                                                                                            | `finatic.orders.list(accountId)`: one property per resource group (`accounts`, `accountGrants`, `balances`, `orders`, `fills`, `positions`, `transactions`, `holdings`, `analytics`, `portfolio`, `integrations`, `session`, `sessions`, `users`, `webhooks`) |
| resolves to the axios response; `successData(response)` gives `success.data`                                                                                                               | resolves to **the data itself**: `const orders = await finatic.orders.list(accountId)`                                                                                                                                                                        |
| `successMeta(response)`                                                                                                                                                                    | `pageMeta(result)` (`has_more`, `next_page_token`, `next_offset`, `limit`); a list result is an array that also carries a non-enumerable `meta`                                                                                                               |
| `successData`, `successMeta`, `readEnvelope`, `envelopeError`, `envelopeTraceId`, `envelopeWarnings`                                                                                       | removed. `pageMeta` and `resultWarnings` (the API's non-fatal `warning`, `[]` when none) are exported. A response with neither `success` nor `error` rejects with `FinaticApiError`; a 2xx error envelope reports status 200                                  |
| `webhooksApi.createWebhookSubscription({ fDXWebhookSubscriptionCreate })`                                                                                                                  | `webhooks.create(body)`: request bodies are always called `body`                                                                                                                                                                                              |
| `sessionApi.startSession({ oneTimeToken, sessionStartRequest })`                                                                                                                           | `session.start(oneTimeToken, { body })`                                                                                                                                                                                                                       |
| `finatic.realtimeApi`                                                                                                                                                                      | not public; `finatic.realtime()` is the realtime helper                                                                                                                                                                                                       |
| `finatic.userLifecycleApi`                                                                                                                                                                 | `finatic.users`                                                                                                                                                                                                                                               |
| `getAccountRiskStatus`, `createAccountOrder`, `modifyAccountOrder`, `cancelAccountOrder`, `iterate*`, `paginate`, `startSession`, `getPortalUrl`, `getSessionUser`, `getToken`, `realtime` | unchanged (hand-written helpers keep their names)                                                                                                                                                                                                             |

Errors are unchanged: a non-2xx answer or an `error` envelope rejects with `FinaticApiError`.
`paginate(fetchPage)` now takes the list call's result (its rows) instead of an envelope:
`paginate((c) => finatic.orders.list(accountId, { ...c }))`.

## Types

The `*Envelope`, `*Payload` and `PageMeta` models are no longer generated (the wire envelope is not
part of the SDK surface). The package now ships self-contained type bundles (`index.d.mts`,
`index.d.cts`) and its `exports` map lists `types` first, so types resolve under TypeScript
`moduleResolution: NodeNext`, `Bundler` and `Node10`. In 2.0.0 they fell back to `any` under
`NodeNext` because the ESM declarations imported siblings without file extensions.

## Method table

Every server operation. Arguments move to the positional shape: required path ids and other required
parameters first, then a required body, then one options object (`{ limit, pageToken, idempotencyKey, request }`;
`request` overrides the axios request). `idempotencyKey` is a required option on the order, grant-batch,
position and user-offboarding writes.

| 2.x                                              | 3.0                               |
| ------------------------------------------------ | --------------------------------- |
| `accountGrantsApi.batchRevokeAccountGrants`      | `accountGrants.batchRevoke`       |
| `accountGrantsApi.getAccountGrant`               | `accountGrants.get`               |
| `accountGrantsApi.listAccountGrants`             | `accountGrants.list`              |
| `accountGrantsApi.revokeAccountGrant`            | `accountGrants.revoke`            |
| `accountGrantsApi.updateAccountGrant`            | `accountGrants.update`            |
| `accountsApi.getAccount`                         | `accounts.get`                    |
| `accountsApi.listAccounts`                       | `accounts.list`                   |
| `accountsApi.getRiskStatus`                      | `accounts.riskStatus`             |
| `accountsApi.getAccountAllocation`               | `analytics.allocation`            |
| `accountsApi.getAccountBehaviorAnalytics`        | `analytics.behavior`              |
| `accountsApi.getAccountConcentrationAnalytics`   | `analytics.concentration`         |
| `accountsApi.getAccountRealizedPnl`              | `analytics.realizedPnl`           |
| `accountsApi.getAccountRiskAdjustedAnalytics`    | `analytics.riskAdjusted`          |
| `accountsApi.getAccountValueHistory`             | `analytics.valueHistory`          |
| `accountsApi.listBalances`                       | `balances.list`                   |
| `accountsApi.listFills`                          | `fills.list`                      |
| `accountsApi.listAccountHoldingsChanges`         | `holdings.changes`                |
| `accountsApi.listAccountHoldings`                | `holdings.list`                   |
| `integrationsApi.listIntegrations`               | `integrations.list`               |
| `integrationsApi.getPublicOrderSchema`           | `integrations.orderSchema`        |
| `accountsApi.cancelOrder`                        | `orders.cancel`                   |
| `accountsApi.listOrderEvents`                    | `orders.events`                   |
| `accountsApi.listOrderFills`                     | `orders.fills`                    |
| `accountsApi.getOrder`                           | `orders.get`                      |
| `accountsApi.listOrders`                         | `orders.list`                     |
| `accountsApi.modifyOrder`                        | `orders.modify`                   |
| `accountsApi.placeOrder`                         | `orders.place`                    |
| `accountsApi.getOrderSchemas`                    | `orders.schemas`                  |
| `accountsApi.getAllocation`                      | `portfolio.allocation`            |
| `accountsApi.getBehaviorAnalytics`               | `portfolio.behavior`              |
| `accountsApi.getConcentrationAnalytics`          | `portfolio.concentration`         |
| `accountsApi.getRealizedPnl`                     | `portfolio.realizedPnl`           |
| `accountsApi.getRiskAdjustedAnalytics`           | `portfolio.riskAdjusted`          |
| `accountsApi.getValueHistory`                    | `portfolio.valueHistory`          |
| `accountsApi.doNotExercisePosition`              | `positions.doNotExercise`         |
| `accountsApi.exercisePosition`                   | `positions.exercise`              |
| `accountsApi.listPositions`                      | `positions.list`                  |
| `realtimeApi.createRealtimeTicket`               | `realtime.createTicket`           |
| `sessionApi.initSession`                         | `session.init`                    |
| `sessionApi.getPortalUrl`                        | `session.portalUrl`               |
| `sessionApi.startSession`                        | `session.start`                   |
| `sessionApi.getSessionUser`                      | `session.user`                    |
| `sessionsApi.createConnectLink`                  | `sessions.connectLink`            |
| `sessionsApi.createSession`                      | `sessions.create`                 |
| `sessionsApi.getSession`                         | `sessions.get`                    |
| `sessionsApi.createPortalLink`                   | `sessions.portalLink`             |
| `sessionsApi.getSessionSyncStatus`               | `sessions.syncStatus`             |
| `sessionsApi.getSessionUserForCompany`           | `sessions.user`                   |
| `accountsApi.listTransactions`                   | `transactions.list`               |
| `userLifecycleApi.offboardUser`                  | `users.offboard`                  |
| `userLifecycleApi.offboardUserBrokerConnections` | `users.offboardBrokerConnections` |
| `webhooksApi.getWebhookCatalog`                  | `webhooks.catalog`                |
| `webhooksApi.createWebhookSubscription`          | `webhooks.create`                 |
| `webhooksApi.getWebhookRedelivery`               | `webhooks.getRedelivery`          |
| `webhooksApi.listWebhookSubscriptions`           | `webhooks.list`                   |
| `webhooksApi.listWebhookRedeliveries`            | `webhooks.listRedeliveries`       |
| `webhooksApi.getWebhookPayloadSchema`            | `webhooks.payloadSchema`          |
| `webhooksApi.createWebhookRedelivery`            | `webhooks.redeliver`              |
| `webhooksApi.resumeWebhookSubscription`          | `webhooks.resume`                 |
| `webhooksApi.revokeWebhookSubscription`          | `webhooks.revoke`                 |
| `webhooksApi.rotateWebhookSecret`                | `webhooks.rotateSecret`           |
| `webhooksApi.updateWebhookSubscription`          | `webhooks.update`                 |
