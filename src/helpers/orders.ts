/**
 * Order-command helpers: body types, the order-asset-type wire contract, Event Contract
 * validation. Pure functions; `FinaticServer.createAccountOrder` & co. apply them before calling
 * the generated `accountsApi.placeOrder` / `modifyOrder` / `cancelOrder`.
 */

import type { FDXBrokerOrder as GeneratedFDXBrokerOrder } from '../openapi/models/fdxbroker-order';
import type { FDXBrokerOrderCommandResult as GeneratedFDXBrokerOrderCommandResult } from '../openapi/models/fdxbroker-order-command-result';
import type { FDXOrderLeg as GeneratedFDXOrderLeg } from '../openapi/models/fdxorder-leg';

/** Order lifecycle direction published by the v1 account-order contract. */
export type FDXOrderPositionIntent =
  'BUY_TO_OPEN' | 'BUY_TO_CLOSE' | 'SELL_TO_OPEN' | 'SELL_TO_CLOSE';

/**
 * Stable account-order payload facade.
 *
 * The generator currently emits empty interfaces for OpenAPI primitive unions,
 * so this hand-written boundary preserves provider extension fields while
 * enforcing the published identifier and position-intent types.
 */
export interface AccountOrderPayload {
  [key: string]: unknown;
  /** Decimal amounts: pass the exact digits as a string (`'187.25'`); written to the wire without a float. */
  orderQty?: string | number | null;
  quantity?: string | number | null;
  price?: string | number | null;
  limitPrice?: string | number | null;
  stopPrice?: string | number | null;
  finaticInstrumentId?: string | null;
  instrumentId?: string | number | null;
  positionIntent?: FDXOrderPositionIntent | null;
}

export interface AccountOrderCommandRequest {
  broker?: string | null;
  order: AccountOrderPayload;
  paperTradeConfirmed?: boolean;
}

/** Existing SDK callers may still send the provider's legacy flat order body. */
export type LegacyAccountOrderCommandBody = Record<string, unknown> & { order?: never };

export type AccountOrderCommandBody = AccountOrderCommandRequest | LegacyAccountOrderCommandBody;

/** Stable generated-order facade with the published position-intent union restored. */
export type FDXOrderLeg = Omit<GeneratedFDXOrderLeg, 'positionIntent'> & {
  positionIntent?: FDXOrderPositionIntent | null;
};

export type FDXBrokerOrder = Omit<GeneratedFDXBrokerOrder, 'legs'> & {
  legs?: FDXOrderLeg[];
};

export type FDXBrokerOrderCommandResult = Omit<GeneratedFDXBrokerOrderCommandResult, 'order'> & {
  order: FDXBrokerOrder;
};

/** Canonical write-side asset value for Event Contracts (public read enum: `EVENT_CONTRACT`). */
export const EVENT_CONTRACT_ORDER_ASSET_TYPE = 'event_contract';

/** Canonical lowercase asset types the order API accepts. This is the wire contract. */
export const ORDER_ASSET_TYPES = [
  'equity',
  'equity_option',
  'crypto',
  'future',
  'future_option',
  'forex',
  'bond',
  'cfd',
  'event_contract',
] as const;

export type OrderAssetType = (typeof ORDER_ASSET_TYPES)[number];

/**
 * Deprecated uppercase public names (`FDXAssetType` values) mapped to the canonical wire values.
 * `OPTION` maps to `equity_option`. Still accepted on input; never sent on the wire.
 */
export const ORDER_ASSET_TYPE_ALIASES: Readonly<Record<string, OrderAssetType>> = {
  EQUITY: 'equity',
  OPTION: 'equity_option',
  CRYPTO: 'crypto',
  FOREX: 'forex',
  FUTURE: 'future',
  FUTURE_OPTION: 'future_option',
  BOND: 'bond',
  CFD: 'cfd',
  EVENT_CONTRACT: 'event_contract',
};

/** Map an uppercase alias or canonical value to the canonical wire value, or `undefined`. */
export function toOrderAssetTypeWire(value: unknown): OrderAssetType | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }
  const trimmed = value.trim();
  const alias = ORDER_ASSET_TYPE_ALIASES[trimmed.toUpperCase()];
  if (alias) {
    return alias;
  }
  const lower = trimmed.toLowerCase();
  return (ORDER_ASSET_TYPES as readonly string[]).includes(lower)
    ? (lower as OrderAssetType)
    : undefined;
}

function normalizeOrderAssetTypeFields(order: Record<string, unknown>): Record<string, unknown> {
  let next: Record<string, unknown> | undefined;
  for (const key of ['assetType', 'asset_type']) {
    const wire = toOrderAssetTypeWire(order[key]);
    if (wire !== undefined && wire !== order[key]) {
      next = { ...(next ?? order), [key]: wire };
    }
  }
  return next ?? order;
}

/**
 * Rewrite a known `assetType` / `asset_type` (canonical or deprecated uppercase alias) to the
 * canonical lowercase wire value. Unrecognized values pass through unchanged; the API stays the
 * authority. Never mutates the caller's body.
 */
export function normalizeOrderAssetTypeBody(
  body: AccountOrderCommandBody
): AccountOrderCommandBody {
  const wrapped = (body as AccountOrderCommandRequest).order;
  if (wrapped && typeof wrapped === 'object') {
    const order = normalizeOrderAssetTypeFields(wrapped as Record<string, unknown>);
    return order === wrapped ? body : { ...(body as AccountOrderCommandRequest), order };
  }
  return normalizeOrderAssetTypeFields(body as Record<string, unknown>) as AccountOrderCommandBody;
}

/** Thrown before any request is sent when an Event Contract order lacks required intent. */
export class EventContractOrderValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EventContractOrderValidationError';
  }
}

function isEventContractAssetValue(value: unknown): boolean {
  return (
    typeof value === 'string' && value.trim().toLowerCase() === EVENT_CONTRACT_ORDER_ASSET_TYPE
  );
}

function prepareEventContractOrderFields(order: Record<string, unknown>): Record<string, unknown> {
  const assetKey = 'assetType' in order ? 'assetType' : 'asset_type';
  if (!isEventContractAssetValue(order[assetKey])) {
    return order;
  }
  const effectKey = 'positionEffect' in order ? 'positionEffect' : 'position_effect';
  const effect = order[effectKey];
  const normalizedEffect = typeof effect === 'string' ? effect.trim().toLowerCase() : '';
  if (normalizedEffect !== 'open' && normalizedEffect !== 'close') {
    throw new EventContractOrderValidationError(
      'Event Contract orders require positionEffect "open" or "close"; no request was sent.'
    );
  }
  return {
    ...order,
    [assetKey]: EVENT_CONTRACT_ORDER_ASSET_TYPE,
    [effectKey]: normalizedEffect,
  };
}

/**
 * Serialize Event Contract orders exactly and fail locally when lifecycle intent is missing.
 *
 * `FDXAssetType.EventContract` (`EVENT_CONTRACT`) is the public read value; the order command
 * path takes the canonical `event_contract`. Other asset types pass through unchanged, and the
 * API remains the authority for entitlement, closing-only state and provider enablement.
 */
export function prepareEventContractOrderBody(
  body: AccountOrderCommandBody
): AccountOrderCommandBody {
  const wrapped = (body as AccountOrderCommandRequest).order;
  if (wrapped && typeof wrapped === 'object') {
    const order = prepareEventContractOrderFields(wrapped as Record<string, unknown>);
    return order === wrapped ? body : { ...(body as AccountOrderCommandRequest), order };
  }
  const flat = prepareEventContractOrderFields(body as Record<string, unknown>);
  return flat as AccountOrderCommandBody;
}

/** The Idempotency-Key every order command needs; also what makes the call safe to retry. */
export function requireIdempotencyKey(value: string): string {
  if (!value || value.trim().length === 0) {
    throw new Error('idempotencyKey is required for account order commands');
  }
  return value;
}
