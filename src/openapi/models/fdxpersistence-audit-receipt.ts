/** Curated from the pinned OpenAPI artifact; see docs/grouped-sync-openapi-provenance.json. */

/** Aggregate-only proof that fetched orders reached durable storage. */
export interface FDXPersistenceAuditReceipt {
  durableFillCount: number;
  persistedFillCount: number;
  persistedLifecycleCount: number;
  persistedTerminalCount: number;
  savedCount: number;
  status: 'succeeded' | 'not_attempted' | 'failed';
  version?: 1;
}
