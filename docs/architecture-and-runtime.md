# FinaticServerSDK-Node: architecture overview

Last verified against `develop` on 2026-12-20.

## Role in Finatic

Finatic is a multi-service broker aggregation platform (FinaticWeb on Vercel, FinaticAPI on ECS, FinaticBackground workers, FinaticCore library, Database on Supabase). This SDK is a language binding for the public `/v1` API. `@finatic/server-node` is the server-side Node/TypeScript SDK: company API key, session start, Connect URL, account-first reads (accounts, balances, positions, orders, fills, transactions, analytics), order commands (place, modify, cancel), webhook endpoint management and verification, and realtime. It is a generated client plus a thin hand-written helper layer.

Shared by all SDKs and documented once: generation from the OpenAPI contract, auth, webhook signature scheme and release/publish flow. See the [FinaticORG/.github architecture doc](https://github.com/FinaticORG/.github/blob/develop/docs/ARCHITECTURE.md#shared-sdk-facts-single-home-sdk-repos-link-here).

## Generated vs handwritten

| Path | What it is | Hand-written |
|---|---|---|
| `src/openapi/` | Generated `typescript-axios` client: one `*Api` class per tag, models | No, except `base.ts`, `common.ts`, `configuration.ts`, `index.ts` and four typed models kept by `scripts/generate.sh` (`fdxwebhook-payload*`, `fdxbroker-position-lot*`) |
| `src/FinaticServer.ts` | Entry point; exposes the generated readers and session, portal, order, pagination and realtime helpers | Yes |
| `src/helpers/` | `transport` (one shared axios instance: headers, retries, typed errors), `retry`, `errors`, `envelope`, `pagination`, `portal`, `session`, `orders`, `idempotency` | Yes |
| `src/webhooks.ts` | Signature verification and grouped-sync decoder | Yes |
| `src/realtime/`, `src/core/` | WebSocket realtime client; decimal, enum-coercion, validation helpers (shared with the JS client via `sdk-core-ts`) | Yes |
| `spec/` | Pinned API artifact, provenance and curated spec | Generated/pinned |

Generator: `typescript-axios` and keeps the hand-tuned files listed above.

## Modules and behavior

`FinaticServer` is the only class most callers touch. Retries cover 429/502/503/504 on idempotent requests with full-jitter backoff and `Retry-After`. Non-2xx answers become `FinaticApiError`. Order bodies are validated client-side (asset-type wire contract, event contracts), and every order command takes a fresh idempotency key (`newIdempotencyKey()`). Decimal fields are strings and parsed losslessly. Env names: `FINATIC_API_KEY`, `FINATIC_API_URL`, `FINATIC_API_ENVIRONMENT`, `FINATIC_TIMEOUT`, `FINATIC_MAX_RETRIES`, `FINATIC_LOG_LEVEL`.

Webhook verification: `verifyWebhook(rawBody, headers, secret | secrets[], options?)`. Scheme and headers: see the shared doc.

## Testing

`npm test` (jest), `npm run lint`, `npm run type:check`, `npm run format:check`, `npm run quality:check`; `npm run test:imports` checks CJS/ESM entry points and `npm run test:consumer-compatibility` builds and installs the tarball. Live-API tests are opt-in: `npm run test:integration` (`FINATIC_INTEGRATION=1`). Contract fixtures: `tests/conformance`, `tests/contract`.

Coverage: `npm run test:coverage` is the CI gate (jest `coverageThreshold` in `jest.config.cjs`: statements/lines 89, branches 80, functions 80, about 1-2 points under actual (measured 90.8/91.3/82.4/82.6)). It measures the hand-written runtime (`FinaticServer`, `helpers`, `utils`, `config`, `webhooks`, `core`, `realtime`) and excludes generated `src/openapi/**`. When coverage rises, raise the gate to stay within 1-2 points.

## Release

Registry: npm via OIDC trusted publishing (bound to the file name `release.yml`, no token). Version source: package.json (mirrors: `package-lock.json`, `src/version.ts`). Flow: shared doc.

## Links

- [README](../README.md), [CHANGELOG](../CHANGELOG.md)
- [FinaticORG/.github architecture doc](https://github.com/FinaticORG/.github/blob/develop/docs/ARCHITECTURE.md)
- Public docs: https://finatic.dev/docs
