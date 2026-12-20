/**
 * Main SDK entry point.
 *
 * Hand-authored exports compose ``src/openapi/`` (OpenAPI Generator output) with the helper layer in ``src/helpers/``.
 *
 * Regenerate: ``make openapi-generate`` from the Finatic workspace root, then run ``npm run quality:check`` here.
 */

// Hand-written entry point and helper layer (src/helpers/*), composed over the generated client.
export { FinaticServer } from './FinaticServer';
export type {
  AccountFillsIterateParams,
  AccountIterateParams,
  AccountOrderCommandParams,
  AccountOrderFillsIterateParams,
  CreateAccountOrderCommandParams,
  FinaticServerInternals,
} from './FinaticServer';
export * from './utils';
export * from './config';
export {
  FeatureNotSupportedError,
  FinaticApiError,
  extractErrorField,
  errorFromResponse,
  normalizeError,
  normalizeErrors,
} from './helpers/errors';
export type { FinaticV1Error, FinaticV1ErrorCategory, FinaticV1ErrorCode } from './helpers/errors';
export {
  envelopeError,
  envelopeTraceId,
  envelopeWarnings,
  readEnvelope,
  successData,
  successMeta,
} from './helpers/envelope';
export type {
  ApiEnvelope,
  EnvelopeData,
  EnvelopeInput,
  FinaticV1PageMeta,
} from './helpers/envelope';
export { paginate } from './helpers/pagination';
export type { PageCursor, PaginateOptions } from './helpers/pagination';
export { newIdempotencyKey } from './helpers/idempotency';
export {
  appendAssetTypesToURL,
  appendBrokerFilterToURL,
  appendCapabilitiesToURL,
  appendKindToURL,
  appendStageToURL,
  appendThemeToURL,
  buildPortalUrl,
} from './helpers/portal';
export type { PortalUrlParams } from './helpers/portal';
export {
  DEFAULT_MAX_RETRIES,
  DEFAULT_RETRY_OPTIONS,
  RETRYABLE_STATUS_CODES,
  backoffDelay,
  isRetryableRequest,
  parseRetryAfter,
  retryDelay,
} from './helpers/retry';
export type { RetryOptions } from './helpers/retry';
export { createTransport } from './helpers/transport';
export type { TransportOptions } from './helpers/transport';
export type { SessionStartResult, SessionStartStatus } from './helpers/session';
export type {
  AccountOrderCommandBody,
  AccountOrderCommandRequest,
  AccountOrderPayload,
  FDXBrokerOrder,
  FDXBrokerOrderCommandResult,
  FDXOrderLeg,
  FDXOrderPositionIntent,
  LegacyAccountOrderCommandBody,
  OrderAssetType,
} from './helpers/orders';
export * from './realtime';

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
} from './helpers/orders';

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

// Lossless decimals (COV15-04)
export {
  parseJsonLossless,
  stringifyJsonLossless,
  canonicalDecimal,
  isDecimalField,
  decimalFromNumber,
  decimalInput,
  type DecimalString,
} from './core/decimal';
