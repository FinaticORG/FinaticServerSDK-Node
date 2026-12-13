/** Curated from the pinned OpenAPI artifact; see docs/grouped-sync-openapi-provenance.json. */

/** Privacy-safe proof of the order-history boundary that was exhausted. */
export interface FDXHistoryCoverageReceipt {
  boundaryMode:
    'provider_unbounded' | 'fixed_date' | 'account_opened_at' | 'provider_retention' | 'unknown';
  exhaustionEvidence?:
    'pagination_exhausted' | 'range_exhausted' | 'provider_boundary' | 'empty_exhausted' | null;
  failureCategory?: string | null;
  initialRequest: boolean;
  observedEarliestAt?: string | null;
  requestedLowerBound?: string | null;
  retryable?: boolean | null;
  status: 'complete' | 'incomplete' | 'coverage_unknown';
  version?: 1;
}
