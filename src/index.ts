/**
 * Main SDK entry point.
 *
 * Hand-authored exports compose ``src/openapi/`` (OpenAPI Generator output) with wrappers and utilities.
 *
 * Regenerate: ``make openapi-generate`` from the Finatic workspace root, then run ``npm run quality:check`` here.
 */

// Re-export SDK wrappers and utilities
export * from './wrappers';
export * from './utils';
export * from './config';
export { FinaticApiError, extractErrorField } from './errors';
export { paginate } from './pagination';
export type { PageCursor, PaginateOptions } from './pagination';
export { newIdempotencyKey } from './idempotency';
export * from './realtime';

export { FinaticServer } from './FinaticServer';
export type {
  FinaticV1Response,
  FinaticV1Error,
  FinaticV1ErrorCategory,
  FinaticV1ErrorCode,
} from './wrappers/v1';
export type { OrderAssetType } from './wrappers/v1';

// Event Contract public contract (Finatic main@9ebd10b3, artifact SHA-256 c788d749…; FinaticServerSDK-Node#225).
export { AccountOrderSchemaResponseActionEnum } from './openapi/models/account-order-schema-response';
export type { AccountOrderSchemaResponse } from './openapi/models/account-order-schema-response';
export type { EventContractCapabilityResponse } from './openapi/models/event-contract-capability-response';
export { FDXAssetType } from './openapi/models/fdxasset-type';
export {
  EVENT_CONTRACT_ORDER_ASSET_TYPE,
  EventContractOrderValidationError,
  ORDER_ASSET_TYPES,
  ORDER_ASSET_TYPE_ALIASES,
  normalizeOrderAssetTypeBody,
  prepareEventContractOrderBody,
  toOrderAssetTypeWire,
} from './wrappers/v1';

export type { FDXBrokerOrderEvent } from './openapi/models/fdxbroker-order-event';
export type { FDXBrokerOrderFill } from './openapi/models/fdxbroker-order-fill';
export type { FDXBrokerPosition } from './openapi/models/fdxbroker-position';
export type { FDXBrokerPositionLot } from './openapi/models/fdxbroker-position-lot';
export type { FDXBrokerPositionLotFill } from './openapi/models/fdxbroker-position-lot-fill';
export type { FDXFutureInstrumentDetails } from './openapi/models/fdxfuture-instrument-details';
export { FDXFutureInstrumentDetailsIdentityQualityEnum } from './openapi/models/fdxfuture-instrument-details';
export type { FDXInstrumentDescriptor } from './openapi/models/fdxinstrument-descriptor';
export { FDXInstrumentDescriptorVersionEnum } from './openapi/models/fdxinstrument-descriptor';

export * from './openapi/models/fdxsync-summary-change-counts';
export * from './openapi/models/fdxorders-sync-summary-change-counts';
export * from './openapi/models/fdxsync-summary-result';
export * from './openapi/models/fdxsync-summary-data';
export * from './openapi/models/fdxwebhook-payload-resource';
export * from './openapi/models/fdxwebhook-payload';
export * from './openapi/models/fdxwebhook-subscription-create';
export * from './openapi/models/fdxwebhook-subscription-update';
export * from './openapi/models/fdxwebhook-subscription';
export * from './openapi/models/fdxwebhook-event-definition';
export * from './webhooks';
