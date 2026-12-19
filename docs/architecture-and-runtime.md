# FinaticServerSDK-Node Architecture and Runtime

## Package role

`@finatic/server-node` is the server-side Node SDK: company API key, session start, Connect
redirect URL, account reads, order commands, webhooks and realtime. It is the generated client
plus a thin helper layer, the same design as the Go, Java, .NET, PHP, Ruby and Python server SDKs.

## Internal structure

| Path | What it is | Hand-edited |
|------|------------|-------------|
| `src/openapi/` | Generated client (`typescript-axios`) from `spec/curated/server.json`. One `*Api` class per API tag. | No (`scripts/generate.sh`; the typed webhook / grouped-sync models listed in the script are kept by hand) |
| `src/FinaticServer.ts` | Entry point: builds the shared transport, exposes the generated readers (`accountsApi`, `accountGrantsApi`, `sessionApi`, `sessionsApi`, `webhooksApi`, `userLifecycleApi`, `integrationsApi`, `realtimeApi`) and the session / portal / order / pagination / realtime helpers | Yes |
| `src/helpers/transport.ts` | The one axios instance every reader shares: SDK / environment / API-key / session / request-id headers, retry loop, non-2xx → `FinaticApiError` | Yes |
| `src/helpers/retry.ts` | Retry policy (429/502/503/504, idempotent requests only, full-jitter backoff, `Retry-After`) | Yes |
| `src/helpers/errors.ts` | `FinaticApiError`, `FeatureNotSupportedError`, error normalization and categories, `extractErrorField` | Yes |
| `src/helpers/envelope.ts` | `successData`, `successMeta`, `envelopeError`: read the generated `{ success, error, trace_id }` envelope | Yes |
| `src/helpers/pagination.ts` | `paginate` (token and offset modes) | Yes |
| `src/helpers/portal.ts` | Connect URL query appenders and `buildPortalUrl` | Yes |
| `src/helpers/session.ts` | `SessionStartResult` and session-start parsing | Yes |
| `src/helpers/orders.ts` | Order body types, asset-type wire contract, Event Contract validation, idempotency-key rule | Yes |
| `src/helpers/idempotency.ts` | `newIdempotencyKey()` | Yes |
| `src/realtime/` | WebSocket realtime client | Yes |
| `src/webhooks.ts` | Webhook signature verification and the grouped-sync decoder | Yes |
| `src/config.ts`, `src/version.ts`, `src/utils/` | Config / environment resolution, SDK identity header, logger and small utilities | Yes |

Each helper module is importable on its own (`src/helpers/*`), so each can be tested in isolation.

## Runtime flow

1. `new FinaticServer(apiKey, config)` resolves the environment (option, `FINATIC_API_ENVIRONMENT`,
   key prefix, `live`) and builds the transport.
2. `getToken()` / `startSession()` call `sessionApi`; the started session id is then sent on every
   request as `x-session-id`.
3. Generated operations run through the transport: headers, retries, typed errors.
4. Helpers add what the spec cannot express: Connect URL options, order-body rules, pagination,
   realtime ticketing.

## Regenerating

`scripts/pull_spec.sh` pins `spec/finaticapi-v1.json`, `scripts/generate.sh` curates it and
regenerates `src/openapi/`. CI checks for drift. Never edit generated files.

## Operational boundaries

- Browser portal UX ownership is in `FinaticClientSDK` and the hosted Connect flow in FinaticWeb (`/connect`).
- Backend service authority remains in the FinaticAPI repository.
