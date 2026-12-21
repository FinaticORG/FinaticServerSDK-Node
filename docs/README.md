# FinaticServerSDK-Node Docs

Codebase-specific deep dives for Node server SDK behavior.

## What this package owns

- API-key based server initialization/session management.
- One-time token generation for client-side handoffs.
- The generated, typed client for every public API operation, plus a thin helper layer.

## Runtime entrypoints

- Package source: `src`
- Public package docs: `README.md`

## Related docs

- [Shared SDK facts (FinaticORG/.github)](https://github.com/FinaticORG/.github/blob/develop/docs/ARCHITECTURE.md)
- Public docs: https://finatic.dev/docs

## Deep Dive

- [Architecture and runtime](architecture-and-runtime.md) (overview, layout, testing, release)
- [Migrating from 1.x](../MIGRATION.md)

## How we work here

- **Where docs live:** `README.md` is for SDK consumers; `docs/architecture-and-runtime.md` is this overview; `CHANGELOG.md` is written from conventional commits at release; shared SDK facts (generation, auth, webhooks, release) live once in the [FinaticORG/.github architecture doc](https://github.com/FinaticORG/.github/blob/develop/docs/ARCHITECTURE.md).
- **Who owns what:** the API contract belongs to FinaticAPI (OpenAPI), so generated code is never hand-edited, shared tooling to FinaticORG/.github `sdk-tooling/`, shared test vectors to `sdk-conformance/`. Cross-repo truths (service ownership, credentials, flags) are in the cross-repo sources-of-truth map (workspace file `knowledgebase/arch-review/SOURCES_OF_TRUTH.md`, not in this repo).
- **Reuse before writing new:** `src/helpers/transport.ts` (headers, retries, errors), `retry.ts`, `pagination.ts`, `orders.ts`, `idempotency.ts`, `src/core/` (decimal, enum coercion, validation), `src/webhooks.ts`. Do not add a second retry, pagination, decimal or error layer.
- **Docs rule:** a PR that changes behavior, config or flags, endpoints, schemas or service-to-service auth updates the matching doc in the same PR (PR template line: "Docs updated, or not needed because").
