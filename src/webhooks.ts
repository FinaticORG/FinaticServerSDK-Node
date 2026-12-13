/** Account-first webhook signature verification and grouped-sync decoding. */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import type { FDXWebhookPayload } from './openapi/models/fdxwebhook-payload';
import type { FDXSyncSummaryData } from './openapi/models/fdxsync-summary-data';
import type { FDXOrdersSyncSummaryChangeCounts } from './openapi/models/fdxorders-sync-summary-change-counts';

export const FDXGroupedSyncEventType = {
  AccountOrdersUpdated: 'account.orders.updated',
  AccountTransactionsUpdated: 'account.transactions.updated',
} as const;

export type FDXGroupedSyncEventType =
  (typeof FDXGroupedSyncEventType)[keyof typeof FDXGroupedSyncEventType];

type SummaryEnvelope = Omit<FDXWebhookPayload, 'eventType' | 'data'>;
type SummaryData = FDXSyncSummaryData & {
  contractVersion: 'account.resource.sync-summary.v1';
};

/** Grouped order events include fills; narrowing eventType narrows the data contract. */
export type FDXGroupedSyncWebhookPayload =
  | (SummaryEnvelope & {
      eventType: 'account.orders.updated';
      data: SummaryData & { changeCounts: FDXOrdersSyncSummaryChangeCounts };
    })
  | (SummaryEnvelope & {
      eventType: 'account.transactions.updated';
      data: SummaryData;
    });

const count = z.number().int().nonnegative();
const changeCounts = z.strictObject({
  created: count,
  updated: count,
  deleted: count,
  unchanged: count,
});
const ordersChangeCounts = changeCounts.extend({ fillsCreated: count });
const summary = z.strictObject({
  contractVersion: z
    .literal('account.resource.sync-summary.v1')
    .default('account.resource.sync-summary.v1'),
  batchId: z.uuid(),
  origin: z.enum(['initialSync', 'poll']),
  completedAt: z.iso.datetime({ offset: true }),
  changeCounts: z.union([ordersChangeCounts, changeCounts]),
  result: z.strictObject({ resourceUrl: z.string().min(1), cursor: z.string().min(1) }),
});
const envelope = {
  schemaVersion: z.literal('v1').default('v1'),
  eventId: z.string(),
  createdAt: z.iso.datetime({ offset: true }),
  environment: z.enum(['live', 'sandbox']),
  companyAccountId: z.string(),
  accountId: z.string().nullable().default(null),
  grantId: z.string().nullable().default(null),
  resource: z.strictObject({
    resourceType: z.string(),
    resourceId: z.string(),
    accountId: z.string().nullable().default(null),
    grantId: z.string().nullable().default(null),
  }),
};
const groupedSummary = z.discriminatedUnion('eventType', [
  z.strictObject({
    ...envelope,
    eventType: z.literal(FDXGroupedSyncEventType.AccountOrdersUpdated),
    data: summary.extend({ changeCounts: ordersChangeCounts }),
  }),
  z.strictObject({
    ...envelope,
    eventType: z.literal(FDXGroupedSyncEventType.AccountTransactionsUpdated),
    data: summary,
  }),
]);

/**
 * Decode a JSON string or parsed unknown value. Throws for malformed or non-grouped payloads.
 * Applies the OpenAPI defaults; validates shape, not authenticity. Verify delivery signatures first.
 * Orders require fillsCreated; transactions retain the artifact's change-count union.
 */
export function decodeGroupedSyncWebhook(payload: unknown): FDXGroupedSyncWebhookPayload {
  return groupedSummary.parse(typeof payload === 'string' ? JSON.parse(payload) : payload);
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
): FDXWebhookPayload {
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

  return record as unknown as FDXWebhookPayload;
}
