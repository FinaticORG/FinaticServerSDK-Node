# FinaticServerSDK-Node Docs

Codebase-specific deep dives for Node server SDK behavior.

## What this package owns

- API-key based server initialization/session management.
- One-time token generation for client-side handoffs.
- The generated, typed client for every public API operation, plus a thin helper layer.

## Runtime entrypoints

- Package source: `src`
- Public package docs: `README.md`

## Related platform docs

- API docs: `/workspaces/Finatic/codebases/Backend/finaticAPI/docs/README.md`
- SDK API inventory: `/workspaces/Finatic/docs/sdk-public-api-inventory.md`

## Deep Dive

- [Architecture and runtime](architecture-and-runtime.md)
- [Migrating from 1.x](../MIGRATION.md)
