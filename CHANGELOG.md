# Changelog

## 3.6.0

### Features

- **spec:** regenerate from FinaticAPI 685fb72d5c0c

### Other changes

- **deps:** bump axios from 1.21.1 to 1.22.0 (#404)

## 3.5.0

### Features

- **spec:** regenerate from FinaticAPI 6de5e3eb6fa5

### Fixes

- **spec:** accept a null order leg quantity (#421)

## 3.4.0

### Features

- **spec:** regenerate from FinaticAPI 215568a28029
- **spec:** regenerate from FinaticAPI eb5941eb6a24

## 3.3.0

### Features

- **spec:** regenerate from FinaticAPI 83e5ca10f0e2

## 3.2.0

### Features

- **spec:** regenerate from FinaticAPI d3de7052fb65 (#393)

## 3.1.0

### Other changes

- **changelog:** file shipped notes under 3.0.0; add market data (#387)
- re-pin sdk-tooling to 2fbe51f (#386)
- approve the bot PR's held runs from the broker-matrix workflow
- one-shot workflow to deprecate @finatic/server-node@2.0.0 (#384)

## 3.0.0

### Breaking changes

- clean call shape (finatic.orders.list), data-returning calls, NodeNext types (3.0) (#378)

### Other changes

- Resolve release workflow conflict
- **integration:** seed sandbox company key in account_api_keys (#2668)
- Fix npm publish tarball path and add republish dispatch (#376)

## 2.0.0

### Breaking changes

- lossless decimals for REST, webhook, realtime and order bodies (COV15-04) (#359)
- **realtime:** run the client against the shared protocol simulator; earliestSequence is nullable (SDK-F5 / SDK-CL15) (#354)
- generated client + thin helper layer; drop hand-written V1Wrapper (#349)

### Features

- **spec:** regenerate from FinaticAPI 4c04e6b51d19 (#370)
- **spec:** regenerate from FinaticAPI 236160a5eae0 (#360)
- **webhooks:** signature v2 (send-time), multi-secret verify, 18-event catalog (#346)
- **spec:** regenerate from FinaticAPI 18aca0457a39
- **spec:** generate from the sdk-curated spec (x-sdk-audiences=sdk, pruned components)
- **spec:** regenerate from FinaticAPI 8c5baeb53037
- **spec:** regenerate from FinaticAPI a48f378d79fa (#342)
- **spec:** regenerate from FinaticAPI 60f1d6f0f2dc (#341)
- **spec:** regenerate from FinaticAPI 8924fc98946d (#333)
- **spec:** regenerate from FinaticAPI 331e51abaa99 (#331)
- **spec:** regenerate from FinaticAPI ab8847b886e3 (#329)

### Fixes

- **realtime:** socket onerror, close() closes realtime, edge cases (COV20-84/85/181) (#357)
- **pagination:** throw on a page that cannot advance; track all seen tokens (COV20-87/185) (#358)
- **ci:** generate.sh falls back to /tmp when the local scratch dir is absent
- **sdk:** drop credential-accepting owner-portal brokers/connect from generated surface

### Other changes

- Sync main into develop before release (12-21) (#371)
- refresh broker matrix from the live catalog
- raise coverage gate to just under re-measured actual (COV-22) (#368)
- re-pin shared .github workflows to main d0e7a15 (#367)
- behavior tests for utils/error-handling (COV-22) (#366)
- count webhooks and core/realtime in coverage, gate just under actual (COV-22) (#365)
- structure cleanup (linguist-generated, hand-written table, workflow test out of tests/) (#364)
- **conformance:** run the shared pagination vectors (SDK-CL8) (#363)
- architecture overview, how we work, docs checklist (#362)
- coverage floor just under current actual (COV-22) (#361)
- ticket as first auth message, not in the URL (OUT-20) (#352)
- **ci:** re-pin sdk-tooling to .github 6ba4153 (realtime conformance, gitleaks test-data allowlist) (#356)
- shared TypeScript core in src/core (pure move; SDK-F6 / SDK-CL14) (#355)
- guard the FU-08 public-surface defects (error export, risk-status docs, sync-status docstring) (#353)
- check the conformance vector copy in CI (conformance_dir) (#351)
- **conformance:** shared cross-SDK vectors + fixes (portal merge/case, retryable) (#350)
- **tooling:** shared sdk-tooling, thin workflows, one release system (#348)
- the API contract is the one owner of this SDK's surface (#347)
- **spec-sync:** regenerate only when the FinaticAPI spec hash changed (#336)
- bring broker-matrix workflow fix (FIN-18385) to main
- **broker-matrix:** dispatch CI on the bot branch and enable auto-merge

### Notes

### Breaking changes (3.0)

- **clean call shape:** every operation is `finatic.<group>.<method>(...)` (`orders.list(accountId)`, `orders.place(accountId, body, { idempotencyKey })`,
  `analytics.realizedPnl`, `webhooks.create`, `users.offboard`), named from one rename map shared with the
  Python and client SDKs. A call resolves to the data itself; `pageMeta(result)` reads paging metadata.
  `successData`/`successMeta` and the `*Api` properties are removed. See MIGRATION.md.

### Bug fixes

- **types:** TypeScript consumers on `moduleResolution: NodeNext` got `any` for every SDK type (the ESM
  declarations imported siblings without extensions). The package ships bundled `.d.mts`/`.d.cts` types,
  `types` first in `exports`, and CI typechecks a packed consumer under NodeNext, Bundler and Node10.

## 2.0.0

### Breaking changes

- lossless decimals for REST, webhook, realtime and order bodies (COV15-04) (#359)
- **realtime:** run the client against the shared protocol simulator; earliestSequence is nullable (SDK-F5 / SDK-CL15) (#354)
- generated client + thin helper layer; drop hand-written V1Wrapper (#349)

### Features

- **spec:** regenerate from FinaticAPI 4c04e6b51d19 (#370)
- **spec:** regenerate from FinaticAPI 236160a5eae0 (#360)
- **webhooks:** signature v2 (send-time), multi-secret verify, 18-event catalog (#346)
- **spec:** regenerate from FinaticAPI 18aca0457a39
- **spec:** generate from the sdk-curated spec (x-sdk-audiences=sdk, pruned components)
- **spec:** regenerate from FinaticAPI 8c5baeb53037
- **spec:** regenerate from FinaticAPI a48f378d79fa (#342)
- **spec:** regenerate from FinaticAPI 60f1d6f0f2dc (#341)
- **spec:** regenerate from FinaticAPI 8924fc98946d (#333)
- **spec:** regenerate from FinaticAPI 331e51abaa99 (#331)
- **spec:** regenerate from FinaticAPI ab8847b886e3 (#329)

### Fixes

- **realtime:** socket onerror, close() closes realtime, edge cases (COV20-84/85/181) (#357)
- **pagination:** throw on a page that cannot advance; track all seen tokens (COV20-87/185) (#358)
- **ci:** generate.sh falls back to /tmp when the local scratch dir is absent
- **sdk:** drop credential-accepting owner-portal brokers/connect from generated surface

### Other changes

- Sync main into develop before release (12-21) (#371)
- refresh broker matrix from the live catalog
- raise coverage gate to just under re-measured actual (COV-22) (#368)
- re-pin shared .github workflows to main d0e7a15 (#367)
- behavior tests for utils/error-handling (COV-22) (#366)
- count webhooks and core/realtime in coverage, gate just under actual (COV-22) (#365)
- structure cleanup (linguist-generated, hand-written table, workflow test out of tests/) (#364)
- **conformance:** run the shared pagination vectors (SDK-CL8) (#363)
- architecture overview, how we work, docs checklist (#362)
- coverage floor just under current actual (COV-22) (#361)
- ticket as first auth message, not in the URL (OUT-20) (#352)
- **ci:** re-pin sdk-tooling to .github 6ba4153 (realtime conformance, gitleaks test-data allowlist) (#356)
- shared TypeScript core in src/core (pure move; SDK-F6 / SDK-CL14) (#355)
- guard the FU-08 public-surface defects (error export, risk-status docs, sync-status docstring) (#353)
- check the conformance vector copy in CI (conformance_dir) (#351)
- **conformance:** shared cross-SDK vectors + fixes (portal merge/case, retryable) (#350)
- **tooling:** shared sdk-tooling, thin workflows, one release system (#348)
- the API contract is the one owner of this SDK's surface (#347)
- **spec-sync:** regenerate only when the FinaticAPI spec hash changed (#336)
- bring broker-matrix workflow fix (FIN-18385) to main
- **broker-matrix:** dispatch CI on the bot branch and enable auto-merge

### Notes

- **Fix (pagination, SDK-CL8):** the stalled-cursor error from `paginate` (and the listing iterators) now carries the code `PAGINATION_STALLED`, shared by every Finatic SDK (it was `INVALID_PAGE`). `INVALID_PAGE` remains only for a page whose `data` is not a list. Callers that matched `INVALID_PAGE` for a stalled cursor must match `PAGINATION_STALLED`.
- **BREAKING (decimals, COV15-04):** money, price, quantity, balance, fee and rate fields never pass through a binary float. Generated model fields that were `number` for these values (for example `FDXOrderLeg.quantity`, `limitPrice`, `FDXBrokerOrder.commission`, `FDXV1Balance` amounts, analytics PnL and value fields) are now `string` holding the exact digits; the decimal field list is `DECIMAL_FIELDS` in `src/core/decimal.ts`. REST responses (transport `transformResponse`), `verifyWebhook` / `decodeGroupedSyncWebhook` and realtime frames parse the raw text (`parseJsonLossless`), so `0.1000000000000000055511` and `12345678901234567.89` arrive intact; a number a double cannot hold exactly is also returned as a string. Order bodies accept decimal strings and write their exact digits as JSON numbers (`stringifyJsonLossless`); nothing converts through `Number`. New exports: `parseJsonLossless`, `stringifyJsonLossless`, `canonicalDecimal`, `isDecimalField`, `DecimalString`. The empty union models (`Cashbalance`, `Commission`, `Units`, `Price`, `Quantity`, ... ) are gone: their fields are `string | null`. Callers that did arithmetic on these fields must parse the string with a decimal library. The next release is a breaking (major) version.
- **Feature (decimals, COV15-04):** order bodies also accept a native `number` (float) for compatibility: it is converted with its shortest round-trip digits (`0.1` -> `0.1`, `1e-7` -> `0.0000001`, `5` -> `5`) and sent as an exact JSON number, never its binary expansion; `NaN`/`Infinity` throw `TypeError`. New exports `decimalFromNumber` and `decimalInput`. Not breaking. The decimal field list is generated from the shared `decimal.json` (`.github` `sdk-tooling/decimal_fields.py`).

- **BREAKING (realtime):** the resume-gap `earliestSequence` is typed `number | null` (the server sends null when it holds no events). TypeScript code that does arithmetic on it must narrow first. The next release is a breaking (major) version for typed callers.
- **webhooks (breaking):** removed the grouped summary events `account.orders.updated` and `account.transactions.updated` and the grouped decoders (`decodeGroupedSyncWebhook`, `FDXGroupedSyncEventType`, grouped payload types). Use `order.*`, `account.transaction.created` and the counts on `account.sync.succeeded`. `account.risk.updated` is now part of the public catalog (18 events).
- **webhooks:** `verifyWebhook` supports signature v2 (`Finatic-Signature-Timestamp` + `Finatic-Signature-V2`, HMAC over `<send time>.<body>`). The replay window is checked against the signed send time, never the body `createdAt`, so late/backlog deliveries verify. v1-only deliveries still verify (no window). `secret` may be an array of secrets for rotation overlap. `missing_timestamp` is no longer raised.

- **spec:** the generated layer now follows the same rule as every other Finatic SDK: `scripts/curate_spec.py` keeps only operations whose `x-sdk-audiences` contains `sdk`, prunes components to what those operations reference, then `scripts/generate.sh` generates `src/openapi` from `spec/curated/server.json`. The hand-kept operation allowlist (`openapi-operations.txt`) and legacy models are gone; no public wrapper method changes. The generated layer no longer contains the owner-portal and portal clients or any credential-accepting model (`BrokerConnectionRequest`, hosted-MT credentials and connect offer, and similar); none were exported from the package entry point.
- Iterator errors read `Listing <resource> failed: <code>: <message>` again, as before 1.4.0; the error is still a `FinaticApiError` with `code`, `field` and `traceId`.
- Error `field` is now also read from `error.details.errors[0].loc` (validation errors), so order validation failures point at the offending field.

## 1.4.1

### Fixes

- **sdk:** backward-compatible iterator errors, validation error field, README order sample

## 1.4.0

### Features

- **sdk:** helper-layer parity (realtime, typed error field/traceId, generic paginate, environment())

## 1.3.0

### Features

- **spec:** regenerate from FinaticAPI 3c69819a995e

## 1.2.1

### Features

- **facade:** new v1 methods `getAccountsValueHistory`, `getAccountValueHistory`, `getAccountsAllocation`, `getAccountAllocation`, `getAccountsRealizedPnl`, `getAccountRealizedPnl`, `listAccountFills`, `batchRevokeAccountGrants`, `listIntegrations`, `getPublicOrderSchema`, `offboardUser`, `createRealtimeTicket`, `setMtIngestHost`, `removeMtIngestHost`, `getMtIngestHostStatus` and `verifyMtIngestHost` (#301)

### Notes

- 1.2.0 was published from `main` before these facade methods were promoted and does not contain them; use 1.2.1.

## 1.2.0

### Features

- **spec:** regenerate from FinaticAPI 6e52f604; infer environment from the API key
- SDK header, webhook verification, retries, pagination, real changelogs (#288)
- add Event Contract public contract to Node Server SDK (#225) (#269)
- **v1:** pageToken support, response meta and iterateAccountResource
- **v1:** getAccountRiskStatus with a typed FeatureNotSupportedError (#264)

### Fixes

- **ci:** carry inert dependency workflow repair to staging
- **ci:** remove unconditional dependency auto-enable (#293)
- **v1:** send canonical lowercase order asset types, keep uppercase aliases (#270) (#271)
- preserve asset filters while adding functional capability filters (#268)
- **v1:** derive traceId from wire trace_id, not _id
- **v1:** stop iterating when the next page token repeats

### Other changes

- chore: license the SDK under Apache-2.0
- docs: **changelog:** note the Apache-2.0 license
- readme: dedupe on eventId, tolerance null for redeliveries, unsigned
- docs: generated broker matrix in README (#289)
- chore: **deps-dev:** patch minimatch 11.0.12 and glob 14.0.7 advisories (#282)
- chore: **deps-dev:** bump cross-spawn from 7.0.6 to 7.1.2
- docs: replace FinaticConnect links with hosted Connect docs
- test: **integration:** link sandbox users through session link-user (#274)
- chore: **deps-dev:** bump the development-dependencies group with 10 updates (#273)
- chore: **deps:** bump axios (#272)

## 1.1.0

### Features

- **spec:** regenerate from FinaticAPI 6e52f604; infer environment from the API key
- SDK header, webhook verification, retries, pagination, real changelogs (#288)
- add Event Contract public contract to Node Server SDK (#225) (#269)
- **v1:** pageToken support, response meta and iterateAccountResource
- **v1:** getAccountRiskStatus with a typed FeatureNotSupportedError (#264)

### Fixes

- **ci:** carry inert dependency workflow repair to staging
- **ci:** remove unconditional dependency auto-enable (#293)
- **v1:** send canonical lowercase order asset types, keep uppercase aliases (#270) (#271)
- preserve asset filters while adding functional capability filters (#268)
- **v1:** derive traceId from wire trace_id, not _id
- **v1:** stop iterating when the next page token repeats

### Other changes

- chore: license the SDK under Apache-2.0
- docs: **changelog:** note the Apache-2.0 license
- readme: dedupe on eventId, tolerance null for redeliveries, unsigned
- docs: generated broker matrix in README (#289)
- chore: **deps-dev:** patch minimatch 11.0.12 and glob 14.0.7 advisories (#282)
- chore: **deps-dev:** bump cross-spawn from 7.0.6 to 7.1.2
- docs: replace FinaticConnect links with hosted Connect docs
- test: **integration:** link sandbox users through session link-user (#274)
- chore: **deps-dev:** bump the development-dependencies group with 10 updates (#273)
- chore: **deps:** bump axios (#272)

### Notes

- Licensed under the Apache License, Version 2.0 (was a proprietary license
  that forbade publishing to package registries). Adds a NOTICE file.
- Every request sends `X-Finatic-SDK: @finatic/server-node/<version>` so Finatic can see
  which SDK versions are in use. Existing headers are unchanged.
- `verifyWebhook(payload, headers, secret, toleranceSeconds = 300)` checks the
  `Finatic-Signature` HMAC-SHA256 over the raw body in constant time, enforces a replay window on
  the signed `createdAt`, and returns the typed `FDXVerifiedWebhookEvent`. Failures throw
  `WebhookVerificationError` with a `reason`. A signature-valid delivery of an event type newer than
  the SDK is returned (its `eventType` is widened to `string`), not rejected.
- **Fix:** `decodeGroupedSyncWebhook` accepted no real grouped delivery: the sender always includes
  `data.completionEvidence`, which the strict schema rejected. The schema now matches the sender
  (typed, nullable `completionEvidence`) and keeps unknown additive fields instead of failing.
  New exported types: `FDXSyncCompletionEvidence`, `FDXHistoryCoverageReceipt`,
  `FDXPersistenceAuditReceipt`, `FDXWebhookEventType`, `FDXVerifiedWebhookEvent`.
- `order.fill.created` is in the webhook payload and subscription event types
  (`FDXWebhookSubscriptionCreateEventTypesEnum.OrderFillCreated`), matching the API catalog. The
  curated webhook schemas are re-pinned to FinaticAPI develop `6508c45e`.
- README: dedupe on `eventId`, verify redeliveries with `toleranceSeconds: null`, the timestamp
  header is unsigned; a timestamp-signing v2 scheme is a planned follow-up.
- Release flow: after publishing, the workflow also opens a version sync PR to develop, so develop
  no longer lags the published version. develop is synced to 1.0.9 now.
- Idempotent requests (GET, and writes carrying an `Idempotency-Key`) retry on 429/502/503/504 and
  network errors with full-jitter exponential backoff, honoring `Retry-After` up to 60s.
  `maxRetries` (default 3, `FINATIC_MAX_RETRIES`) controls it; `0` disables. Writes without an
  idempotency key are never retried.
- New async iterators: `iterateOrders`, `iteratePositions`, `iterateBalances`,
  `iterateTransactions` (keyset `pageToken`) and `iterateOrderFills` (offset paging);
  `getAccountOrderFills` accepts `limit` / `offset`.
- Release changelog entries are now generated from conventional commits instead of
  "Release from <sha>".

## 1.0.9

### Features

- **v1:** pageToken support, response meta and iterateAccountResource
- **v1:** getAccountRiskStatus with a typed FeatureNotSupportedError (#264)
- expose typed grouped sync webhook summaries

### Fixes

- **v1:** derive traceId from wire trace_id, not _id
- **v1:** stop iterating when the next page token repeats
- repin grouped webhook provenance

### Other changes

- chore: pin patched minimatch across dev toolchain
- ci: run CI on develop/staging pushes for release-lane evidence
- chore: repin grouped sync API provenance
- chore: **deps:** bump follow-redirects from 1.16.0 to 1.16.2 (#248)
- chore: **deps-dev:** bump the development-dependencies group with 12 updates (#246)
- chore: **deps:** bump the production-dependencies group with 4 updates (#245)
- chore: **deps:** bump zod from 4.6.5 to 4.6.6 (#244)

## 1.0.8

- Release from d09d08c3cec4f40f8e19614edb8a8918a707f8dc.


## 1.0.7

- Release from dfbb0b318f46c96b1595f4235d9aea3b8a50fd3d.


## 1.0.6

- Release from 094954c572462f81ad80811459181aba521f7627.


## 1.0.5

- Release from b0adec5697d9710b91236be1add3450e82f30650.

## 1.0.4

- Release from 95bca51d1efa2746bfc8e7f82483b32392d0237e.

## 1.0.3

- Release from faea98ca23f28566aea3934c6a9a6b862ff70265.

## 1.0.2

- Release from 68be79f911d348e6234ca032078c4ef8ceeadff2.

## 1.0.1

- Release from 3cdbcb965306e931341a963c110c651ed4023bab.

## Unreleased

- Added the `account.sync.recent_ready` webhook event type.
- Added the `marketData` group for market data: availability, connection availability, bars and quotes.

## 3.0.0

- Preserved specific and future API error `code` strings separately from the stable generic
  `category`. Consumers should branch on `category` for broad handling and use `code` for specific
  reconciliation behavior; `FinaticV1ErrorCode` remains exported as an open string type.
- Added generated exact/root-only instrument descriptor, order/fill/event/position/lot, and canonical placement types to the public v1 facade. Regenerated from FinaticAPI PR #748 head `a7e80ac708d34f20cb241b8152b3c672674022b5`, OpenAPI blob `59908b0ad6d1ffb1541a0280fb14e9a0c56099a3`, SHA-256 `5c450a4e43aaad1e0f30d0bf0705183b0b882c86308ff78d9ff05cf2bde8054f`.
- Added server session status, authoritative user identity, rejection flags, and an `authenticated` result to `v1.startSession`; rejected or missing server identities no longer fall back to caller input or retain stale SDK identity.
- Removed legacy beta generated broker/company API clients, connection-first models, and position-lot generated types from the 1.0 SDK source.

## 0.9.16

- Release from c851294cba6c578b21ff0d01e76c2ceb48876971.
