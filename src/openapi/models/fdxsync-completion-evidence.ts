/** Curated from the pinned OpenAPI artifact; see docs/grouped-sync-openapi-provenance.json. */
import type { FDXHistoryCoverageReceipt } from './fdxhistory-coverage-receipt';
import type { FDXPersistenceAuditReceipt } from './fdxpersistence-audit-receipt';

/** Versioned, privacy-safe order completion evidence. */
export interface FDXSyncCompletionEvidence {
  historyCoverage: FDXHistoryCoverageReceipt;
  persistenceAudit: FDXPersistenceAuditReceipt;
}
