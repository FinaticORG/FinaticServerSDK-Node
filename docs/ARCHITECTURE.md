# Architecture overview: FinaticServerSDK-Node

Last verified against `develop` on 2026-12-20.

## Role in Finatic

Finatic is a multi-service broker aggregation platform: **FinaticWeb** (Vercel: dashboards and hosted Connect at `/connect`),
**FinaticAPI** (ECS: the public `/v1` REST API and its OpenAPI contract), **FinaticBackground** (ECS workers: polling, streams,
webhooks, MT ingest), **FinaticCore** (Python library: broker adapters and normalization) and **Database** (Supabase/Postgres).

`@finatic/server-node` is the server-side Node/TypeScript SDK: company API key, session start, Connect URL, account-first reads (accounts, balances, positions, orders, fills, transactions, analytics), order commands (place, modify, cancel), webhook endpoint management and verification, and realtime. It is a generated client plus a thin hand-written helper layer.

## Generated vs handwritten

| Path | What it is | Hand-written |
|---|---|---|
| `src/openapi/` | Generated `typescript-axios` client: one `*Api` class per tag, models | No, except `base.ts`, `common.ts`, `configuration.ts`, `index.ts` and four typed models kept by `scripts/generate.sh` (`fdxwebhook-payload*`, `fdxbroker-position-lot*`) |
| `src/FinaticServer.ts` | Entry point; exposes the generated readers and session, portal, order, pagination and realtime helpers | Yes |
| `src/helpers/` | `transport` (one shared axios instance: headers, retries, typed errors), `retry`, `errors`, `envelope`, `pagination`, `portal`, `session`, `orders`, `idempotency` | Yes |
| `src/webhooks.ts` | Signature verification and grouped-sync decoder | Yes |
| `src/realtime/`, `src/core/` | WebSocket realtime client; decimal, enum-coercion, validation helpers (shared with the JS client via `sdk-core-ts`) | Yes |
| `spec/` | Pinned API artifact, provenance and curated spec | Generated/pinned |

## Relationship to the API contract and regeneration

The contract is the FinaticAPI OpenAPI document, pinned (not fetched live) as `spec/finaticapi-v1.json` with its source commit and
SHA-256 in `spec/finaticapi-v1.provenance.json`.

1. FinaticAPI's `sdk-spec-dispatch.yml` dispatches `finatic-api-spec-updated` when the artifact changes.
2. `.github/workflows/spec-sync.yml` (thin caller of the shared `sdk-spec-sync.yml` in FinaticORG/.github) pulls the artifact,
   runs `scripts/generate.sh` and opens or updates the single `bot/spec-sync` PR into `develop` with auto-merge. Token name:
   `FINATIC_API_SPEC_TOKEN`.
3. `scripts/generate.sh` runs shared `curate_spec.py` (keeps only operations marked `x-sdk-audiences: sdk`, prunes unused schemas, and aborts
   if any credential-accepting route or model survives) into `spec/curated/server.json`, then OpenAPI Generator `7.18.0`
   (pinned Docker image, generator `typescript-axios`) and keeps the hand-tuned files listed above.
4. `checks.yml` (shared `sdk-checks.yml`) fails a PR if regenerating produces any diff, so generated code is never hand-edited.
   `spec-lag.yml` opens a `spec-lag` issue if the SDK trails the API spec by more than 24 h.
Shared plumbing is in FinaticORG/.github `sdk-tooling/`; this repo keeps only `sdk-tooling.json`, `scripts/generate.sh` and a copy of `scripts/tooling.sh`.

## Main modules and behavior

`FinaticServer` is the only class most callers touch. Retries cover 429/502/503/504 on idempotent requests with full-jitter backoff and `Retry-After`. Non-2xx answers become `FinaticApiError`. Order bodies are validated client-side (asset-type wire contract, event contracts), and every order command takes a fresh idempotency key (`newIdempotencyKey()`). Decimal fields are strings and parsed losslessly. Env names: `FINATIC_API_KEY`, `FINATIC_API_URL`, `FINATIC_API_ENVIRONMENT`, `FINATIC_TIMEOUT`, `FINATIC_MAX_RETRIES`, `FINATIC_LOG_LEVEL`.

## Auth

The company API key lives only on your backend (passed to the constructor; the Node SDK also reads env `FINATIC_API_KEY`; a `fntc_sandbox_` key selects the sandbox). Every request carries
the key plus `X-Finatic-SDK` and `X-Finatic-Environment` (`live` or `sandbox`; env `FINATIC_API_ENVIRONMENT` is honored). `getToken` mints a
short-lived one-time token for a client SDK; `startSession` creates a user session whose id is then sent as `x-session-id`.
Base URL defaults to `https://api.finatic.dev` (override it in config; staging is `https://api-staging.finatic.dev`).

## Webhook signature verification

`verifyWebhook(rawBody, headers, secret | secrets[], options?)` checks a delivery against the endpoint secret and returns a typed event. Current (v2) scheme: header
`Finatic-Signature-Timestamp` (Unix seconds of this send attempt) and `Finatic-Signature-V2: v2=<hex>`, an HMAC-SHA256 of
`<timestamp>.<raw body>` keyed with the secret's UTF-8 bytes, compared in constant time, with a 300 s default replay window
(measured on the signed send time, not the event's `createdAt`). Fallback (v1): `Finatic-Signature: sha256=<hex>` over the raw body
with no freshness check, so dedupe on `eventId`. Pass several secrets to survive secret rotation. Always verify the **raw**
bytes, before JSON parsing. Unknown event types are returned, not rejected. Event-type constants come from the generated `FDXWebhookPayload` model (event type union)
(the API's webhook catalog). The shared test vectors are `webhook-signature.json` in FinaticORG/.github `sdk-conformance/`.

## Testing

`npm test` (jest), `npm run lint`, `npm run type:check`, `npm run format:check`, `npm run quality:check`; `npm run test:imports` checks CJS/ESM entry points and `npm run test:consumer-compatibility` builds and installs the tarball. Live-API tests are opt-in: `npm run test:integration` (`FINATIC_INTEGRATION=1`). Contract fixtures: `tests/conformance`, `tests/contract`.

## Release and publishing

Releases use the one shared flow (FinaticORG/.github `sdk-tooling/README.md`): `feature/*` -> `develop` -> human promotion PR -> `main`;
run *Prepare release* (opens `chore(release): vX.Y.Z`, rewrites the version source and its mirrors together); merge it, then tag the
merge commit `vX.Y.Z`. `release.yml` (shared `sdk-release.yml`) verifies tag, version mirrors and `main`, tests, builds, creates the GitHub release from
`CHANGELOG.md`, opens a develop sync PR, then runs the `publish` job: npm via OIDC trusted publishing (bound to the file name `release.yml`, no token). Version source: package.json (mirrors: `package-lock.json`, `src/version.ts`).

## Links

- Existing deeper doc: [architecture-and-runtime.md](architecture-and-runtime.md)
- [README](../README.md), [CHANGELOG](../CHANGELOG.md)
- [FinaticORG/.github `sdk-tooling/README.md`](https://github.com/FinaticORG/.github/blob/main/sdk-tooling/README.md): shared spec, drift, version and release tooling
- [FinaticORG/.github `sdk-conformance/`](https://github.com/FinaticORG/.github/tree/main/sdk-conformance): shared cross-language test vectors
- Public docs: https://finatic.dev/docs, API reference: https://finatic.dev/docs/api-reference

## Superseded

`docs/architecture-and-runtime.md` section "Regenerating" says `scripts/pull_spec.sh` pins the spec; that script no longer exists in this repo. Spec pulling is `scripts/tooling.sh pull_spec [ref]` (shared tooling) and normally happens through the `bot/spec-sync` PR. The rest of that document is current.
