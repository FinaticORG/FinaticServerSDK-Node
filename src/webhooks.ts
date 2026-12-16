/** Account-first webhook signature verification and grouped-sync decoding. */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import type { FDXWebhookPayload } from './openapi/models/fdxwebhook-payload';
import type { FDXSyncSummaryData } from './openapi/models/fdxsync-summary-data';
import type { FDXOrdersSyncSummaryChangeCounts } from './openapi/models/fdxorders-sync-summary-change-counts';

export const FDXGroupedSyncEventType = {
  /**
   * @deprecated No longer sent. Use the `order.*` events and the counts on
   * `account.sync.succeeded` (`SyncSucceededCounts`). Kept so stored events still decode.
   */
  AccountOrdersUpdated: 'account.orders.updated',
  AccountTransactionsUpdated: 'account.transactions.updated',
} as const;

export type FDXGroupedSyncEventType =
  (typeof FDXGroupedSyncEventType)[keyof typeof FDXGroupedSyncEventType];

/** Webhook event types in the published v1 catalog. */
export type FDXWebhookEventType = FDXWebhookPayload['eventType'];

/**
 * A verified delivery. `eventType` is a catalog name, or any other string for event
 * types added after this SDK version (handle them as unknown rather than failing).
 */
export type FDXVerifiedWebhookEvent = Omit<FDXWebhookPayload, 'eventType'> & {
  eventType: FDXWebhookEventType | (string & {});
};

type SummaryEnvelope = Omit<FDXWebhookPayload, 'eventType' | 'data'>;
type SummaryData = FDXSyncSummaryData & {
  contractVersion: 'account.resource.sync-summary.v1';
};

/**
 * Counts for one resource on `account.sync.succeeded`. `records` is what this sync covered
 * (rows received from the broker for the account), not the account total; `0` means the
 * broker returned none and a missing field means unknown, never zero. The other counts appear
 * only where they are exact.
 */
export interface SyncResourceCounts {
  records?: number;
  created?: number;
  updated?: number;
  deleted?: number;
  unchanged?: number;
  fillsCreated?: number;
}

/** Additive fields in `data` of `account.sync.succeeded`. */
export interface SyncSucceededCounts {
  /** `orderRefresh` reads only recent or touched orders, so its `records` are a small window. */
  syncType?: 'initial' | 'poll' | 'reconcile' | 'orderRefresh';
  changeCounts?: Partial<
    Record<'orders' | 'positions' | 'balances' | 'transactions', SyncResourceCounts>
  >;
  historyCoverage?: Record<string, unknown>;
}

/**
 * Grouped order events include fills; narrowing eventType narrows the data contract.
 * The `account.orders.updated` member is deprecated: it is no longer sent.
 */
export type FDXGroupedSyncWebhookPayload =
  | (SummaryEnvelope & {
      eventType: 'account.orders.updated';
      data: SummaryData & { changeCounts: FDXOrdersSyncSummaryChangeCounts };
    })
  | (SummaryEnvelope & {
      eventType: 'account.transactions.updated';
      data: SummaryData;
    });

// Loose objects: required fields are validated, unknown additive fields from newer
// senders are kept instead of failing the whole delivery.
const count = z.number().int().nonnegative();
const changeCounts = z.looseObject({
  created: count,
  updated: count,
  deleted: count,
  unchanged: count,
});
const ordersChangeCounts = changeCounts.extend({ fillsCreated: count });
const historyCoverage = z.looseObject({
  version: z.literal(1).default(1),
  boundaryMode: z.enum([
    'provider_unbounded',
    'fixed_date',
    'account_opened_at',
    'provider_retention',
    'unknown',
  ]),
  initialRequest: z.boolean(),
  requestedLowerBound: z.iso.date().nullable().optional(),
  observedEarliestAt: z.iso.datetime({ offset: true }).nullable().optional(),
  status: z.enum(['complete', 'incomplete', 'coverage_unknown']),
  exhaustionEvidence: z
    .enum(['pagination_exhausted', 'range_exhausted', 'provider_boundary', 'empty_exhausted'])
    .nullable()
    .optional(),
  failureCategory: z
    .string()
    .regex(/^[A-Z][A-Z0-9_]*$/)
    .nullable()
    .optional(),
  retryable: z.boolean().nullable().optional(),
});
const persistenceAudit = z.looseObject({
  version: z.literal(1).default(1),
  status: z.enum(['succeeded', 'not_attempted', 'failed']),
  savedCount: count,
  persistedTerminalCount: count,
  persistedLifecycleCount: count,
  persistedFillCount: count,
  durableFillCount: count,
});
const completionEvidence = z.looseObject({ historyCoverage, persistenceAudit });
const summary = z.looseObject({
  contractVersion: z
    .literal('account.resource.sync-summary.v1')
    .default('account.resource.sync-summary.v1'),
  batchId: z.uuid(),
  origin: z.enum(['initialSync', 'poll']),
  completedAt: z.iso.datetime({ offset: true }),
  changeCounts: z.union([ordersChangeCounts, changeCounts]),
  result: z.looseObject({ resourceUrl: z.string().min(1), cursor: z.string().min(1) }),
  completionEvidence: completionEvidence.nullable().optional(),
});
const envelope = {
  schemaVersion: z.literal('v1').default('v1'),
  eventId: z.string(),
  createdAt: z.iso.datetime({ offset: true }),
  environment: z.enum(['live', 'sandbox']),
  companyAccountId: z.string(),
  accountId: z.string().nullable().default(null),
  grantId: z.string().nullable().default(null),
  resource: z.looseObject({
    resourceType: z.string(),
    resourceId: z.string(),
    accountId: z.string().nullable().default(null),
    grantId: z.string().nullable().default(null),
  }),
};
const groupedSummary = z.discriminatedUnion('eventType', [
  z.looseObject({
    ...envelope,
    eventType: z.literal(FDXGroupedSyncEventType.AccountOrdersUpdated),
    data: summary.extend({ changeCounts: ordersChangeCounts }),
  }),
  z.looseObject({
    ...envelope,
    eventType: z.literal(FDXGroupedSyncEventType.AccountTransactionsUpdated),
    data: summary,
  }),
]);

/**
 * Decode a JSON string or parsed unknown value. Throws for malformed or non-grouped payloads.
 * Applies the OpenAPI defaults; validates shape, not authenticity. Verify delivery signatures first.
 * Orders require fillsCreated; transactions retain the artifact's change-count union.
 * `data.completionEvidence` is optional and nullable; unknown additive fields are kept.
 */
export function decodeGroupedSyncWebhook(payload: unknown): FDXGroupedSyncWebhookPayload {
  return groupedSummary.parse(
    typeof payload === 'string' ? JSON.parse(payload) : payload
  ) as FDXGroupedSyncWebhookPayload;
}

/** Why {@link verifyWebhook} rejected a delivery. */
export type WebhookVerificationFailureReason =
  | 'missing_signature'
  | 'invalid_signature_format'
  | 'signature_mismatch'
  | 'invalid_payload'
  | 'missing_timestamp'
  | 'timestamp_outside_tolerance';

/** Thrown by {@link verifyWebhook}; respond 400/401 and do not process the event. */
export class WebhookVerificationError extends Error {
  readonly reason: WebhookVerificationFailureReason;

  constructor(reason: WebhookVerificationFailureReason, message: string) {
    super(message);
    this.name = 'WebhookVerificationError';
    this.reason = reason;
  }
}

/** Header shapes accepted by {@link verifyWebhook}. */
export type WebhookHeaders =
  { get(name: string): string | null } | Record<string, string | string[] | undefined>;

export interface VerifyWebhookOptions {
  /** Clock override for tests (Date or epoch milliseconds). */
  now?: Date | number;
}

/** Default replay window, in seconds. */
export const DEFAULT_WEBHOOK_TOLERANCE_SECONDS = 300;

const SIGNATURE_HEADERS = ['finatic-signature', 'x-finatic-signature'] as const;
const SIGNATURE_PATTERN = /^sha256=([0-9a-fA-F]{64})$/;

function readHeader(headers: WebhookHeaders, name: string): string | undefined {
  const getter = (headers as { get?: unknown }).get;
  if (typeof getter === 'function') {
    const value = (getter as (key: string) => unknown).call(headers, name);
    return typeof value === 'string' && value.length > 0 ? value : undefined;
  }
  for (const [key, value] of Object.entries(headers as Record<string, unknown>)) {
    if (key.toLowerCase() !== name) {
      continue;
    }
    const first = Array.isArray(value) ? value[0] : value;
    if (typeof first === 'string' && first.length > 0) {
      return first;
    }
  }
  return undefined;
}

function rawBodyBytes(payload: unknown): Buffer {
  if (typeof payload === 'string') {
    return Buffer.from(payload, 'utf8');
  }
  if (payload instanceof Uint8Array) {
    return Buffer.from(payload.buffer, payload.byteOffset, payload.byteLength);
  }
  throw new TypeError(
    'verifyWebhook needs the raw request body (string, Buffer or Uint8Array). ' +
      'A parsed object cannot be re-serialized to the signed bytes; use express.raw() or req.rawBody.'
  );
}

/**
 * Verify a Finatic webhook delivery and return the typed event.
 *
 * Scheme: `Finatic-Signature` (or `X-Finatic-Signature`) is `sha256=<hex>`, an
 * HMAC-SHA256 of the exact raw request body keyed with the endpoint secret's
 * UTF-8 bytes (use the secret string as shown in the portal; do not hex-decode it).
 * The comparison is constant-time.
 *
 * Replay window: the `Finatic-Timestamp` header is not signed, so the window is
 * checked against the signed body's `createdAt`. Deliveries more than
 * `toleranceSeconds` away from now are rejected. Pass `0` or `null` to skip the
 * check (for example when processing a manual redelivery); always dedupe on `eventId`.
 * Delivery is at-least-once: retries and redeliveries reuse `eventId` and `createdAt`.
 *
 * Unknown event types are returned, not rejected: a signature-valid delivery of an
 * event type added after this SDK version still verifies (`eventType` is widened to string).
 *
 * @throws {TypeError} when `payload` is not the raw body
 * @throws {WebhookVerificationError} when the delivery is not authentic or is stale
 *
 * @example
 * ```typescript-server
 * app.post('/webhooks/finatic', express.raw({ type: 'application/json' }), (req, res) => {
 *   const event = verifyWebhook(req.body, req.headers, process.env.FINATIC_WEBHOOK_SECRET!);
 *   console.log(event.eventType, event.eventId);
 *   res.sendStatus(204);
 * });
 * ```
 */
export function verifyWebhook(
  payload: string | Buffer | Uint8Array,
  headers: WebhookHeaders,
  secret: string,
  toleranceSeconds: number | null = DEFAULT_WEBHOOK_TOLERANCE_SECONDS,
  options: VerifyWebhookOptions = {}
): FDXVerifiedWebhookEvent {
  const body = rawBodyBytes(payload);
  if (typeof secret !== 'string' || secret.length === 0) {
    throw new TypeError('verifyWebhook needs the webhook endpoint secret');
  }

  let header: string | undefined;
  for (const name of SIGNATURE_HEADERS) {
    header = readHeader(headers, name);
    if (header !== undefined) {
      break;
    }
  }
  if (header === undefined) {
    throw new WebhookVerificationError('missing_signature', 'Missing Finatic-Signature header');
  }
  const match = SIGNATURE_PATTERN.exec(header.trim());
  if (!match || match[1] === undefined) {
    throw new WebhookVerificationError(
      'invalid_signature_format',
      'Finatic-Signature must be sha256=<64 hex characters>'
    );
  }

  const expected = createHmac('sha256', Buffer.from(secret, 'utf8')).update(body).digest();
  const received = Buffer.from(match[1], 'hex');
  if (received.length !== expected.length || !timingSafeEqual(received, expected)) {
    throw new WebhookVerificationError('signature_mismatch', 'Webhook signature does not match');
  }

  let event: unknown;
  try {
    event = JSON.parse(body.toString('utf8'));
  } catch {
    throw new WebhookVerificationError('invalid_payload', 'Webhook body is not valid JSON');
  }
  if (!event || typeof event !== 'object' || Array.isArray(event)) {
    throw new WebhookVerificationError('invalid_payload', 'Webhook body is not a JSON object');
  }
  const record = event as Record<string, unknown>;

  if (toleranceSeconds !== null && toleranceSeconds > 0) {
    const stamp = record['createdAt'] ?? record['occurred_at'];
    const createdMs = typeof stamp === 'string' ? Date.parse(stamp) : Number.NaN;
    if (Number.isNaN(createdMs)) {
      throw new WebhookVerificationError(
        'missing_timestamp',
        'Webhook body has no valid createdAt timestamp'
      );
    }
    const nowMs = options.now instanceof Date ? options.now.getTime() : (options.now ?? Date.now());
    if (Math.abs(nowMs - createdMs) > toleranceSeconds * 1000) {
      throw new WebhookVerificationError(
        'timestamp_outside_tolerance',
        `Webhook createdAt is more than ${toleranceSeconds}s from now`
      );
    }
  }

  return record as unknown as FDXVerifiedWebhookEvent;
}
