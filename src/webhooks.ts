/** Webhook signature verification (v2 send-time timestamp, v1 fallback). */
import { parseJsonLossless } from './core/decimal';
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { FDXWebhookPayload } from './openapi/models/fdxwebhook-payload';

/** Webhook event types in the published v1 catalog. */
export type FDXWebhookEventType = FDXWebhookPayload['eventType'];

/**
 * A verified delivery. `eventType` is a catalog name, or any other string for event
 * types added after this SDK version (handle them as unknown rather than failing).
 */
export type FDXVerifiedWebhookEvent = Omit<FDXWebhookPayload, 'eventType'> & {
  eventType: FDXWebhookEventType | (string & {});
};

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
const SIGNATURE_V2_HEADERS = ['finatic-signature-v2', 'x-finatic-signature-v2'] as const;
const SIGNATURE_TIMESTAMP_HEADERS = [
  'finatic-signature-timestamp',
  'x-finatic-signature-timestamp',
] as const;
const SIGNATURE_V1_PATTERN = /^sha256=([0-9a-fA-F]{64})$/;
const SIGNATURE_V2_PATTERN = /^v2=([0-9a-fA-F]{64})$/;
const TIMESTAMP_PATTERN = /^[0-9]{1,12}$/;

function readAny(headers: WebhookHeaders, names: readonly string[]): string | undefined {
  for (const name of names) {
    const value = readHeader(headers, name);
    if (value !== undefined) {
      return value;
    }
  }
  return undefined;
}

/** Parse a comma-separated signature list; every entry must match `pattern`. */
function parseSignatureList(header: string, pattern: RegExp): Buffer[] | undefined {
  const entries = header
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
  if (entries.length === 0) {
    return undefined;
  }
  const out: Buffer[] = [];
  for (const entry of entries) {
    const match = pattern.exec(entry);
    if (!match || match[1] === undefined) {
      return undefined;
    }
    out.push(Buffer.from(match[1], 'hex'));
  }
  return out;
}

/** True when any secret's MAC over `signed` equals any received signature (all compared). */
function anyMatch(
  secrets: readonly string[],
  signed: Buffer,
  received: readonly Buffer[]
): boolean {
  let matched = false;
  for (const secret of secrets) {
    const expected = createHmac('sha256', Buffer.from(secret, 'utf8')).update(signed).digest();
    for (const candidate of received) {
      if (candidate.length === expected.length && timingSafeEqual(candidate, expected)) {
        matched = true;
      }
    }
  }
  return matched;
}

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
 * v2 (current): `Finatic-Signature-Timestamp` is the Unix-seconds send time of this
 * attempt and `Finatic-Signature-V2` is `v2=<hex>`, an HMAC-SHA256 of
 * `<timestamp>.<raw body>` keyed with the endpoint secret's UTF-8 bytes (use the secret
 * string as shown in the portal; do not hex-decode it). The comparison is constant-time.
 * The replay window is measured on that signed send time, never on the event's
 * `createdAt`, so late deliveries (retries, backlog after an outage) still verify.
 * Pass `0` or `null` to skip the window; always dedupe on `eventId`.
 *
 * v1 fallback (deliveries without the v2 headers): `Finatic-Signature` is
 * `sha256=<hex>`, an HMAC over the raw body. v1 carries no signed send time, so no
 * freshness check applies; dedupe on `eventId`.
 *
 * Secret rotation: pass an array of secrets (old + new). The delivery is authentic if any
 * secret matches any signature entry.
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
  secret: string | readonly string[],
  toleranceSeconds: number | null = DEFAULT_WEBHOOK_TOLERANCE_SECONDS,
  options: VerifyWebhookOptions = {}
): FDXVerifiedWebhookEvent {
  const body = rawBodyBytes(payload);
  const secrets = typeof secret === 'string' ? [secret] : [...(secret ?? [])];
  if (
    secrets.length === 0 ||
    secrets.some((entry) => typeof entry !== 'string' || entry.length === 0)
  ) {
    throw new TypeError('verifyWebhook needs the webhook endpoint secret');
  }

  const v1Header = readAny(headers, SIGNATURE_HEADERS);
  const v2Header = readAny(headers, SIGNATURE_V2_HEADERS);
  const stampHeader = readAny(headers, SIGNATURE_TIMESTAMP_HEADERS);

  if (v1Header === undefined && v2Header === undefined && stampHeader === undefined) {
    throw new WebhookVerificationError('missing_signature', 'Missing Finatic-Signature header');
  }

  if (v2Header !== undefined || stampHeader !== undefined) {
    if (v2Header === undefined || stampHeader === undefined) {
      throw new WebhookVerificationError(
        'invalid_signature_format',
        'Finatic-Signature-V2 and Finatic-Signature-Timestamp must be sent together'
      );
    }
    const stamp = stampHeader.trim();
    if (!TIMESTAMP_PATTERN.test(stamp)) {
      throw new WebhookVerificationError(
        'invalid_signature_format',
        'Finatic-Signature-Timestamp must be Unix seconds'
      );
    }
    const received = parseSignatureList(v2Header, SIGNATURE_V2_PATTERN);
    if (!received) {
      throw new WebhookVerificationError(
        'invalid_signature_format',
        'Finatic-Signature-V2 must be v2=<64 hex characters>[,v2=...]'
      );
    }
    const signed = Buffer.concat([Buffer.from(`${stamp}.`, 'utf8'), body]);
    if (!anyMatch(secrets, signed, received)) {
      throw new WebhookVerificationError('signature_mismatch', 'Webhook signature does not match');
    }
    if (toleranceSeconds !== null && toleranceSeconds > 0) {
      const nowMs =
        options.now instanceof Date ? options.now.getTime() : (options.now ?? Date.now());
      if (Math.abs(nowMs - Number(stamp) * 1000) > toleranceSeconds * 1000) {
        throw new WebhookVerificationError(
          'timestamp_outside_tolerance',
          `Webhook send time is more than ${toleranceSeconds}s from now`
        );
      }
    }
  } else {
    const received = parseSignatureList(v1Header as string, SIGNATURE_V1_PATTERN);
    if (!received) {
      throw new WebhookVerificationError(
        'invalid_signature_format',
        'Finatic-Signature must be sha256=<64 hex characters>'
      );
    }
    if (!anyMatch(secrets, body, received)) {
      throw new WebhookVerificationError('signature_mismatch', 'Webhook signature does not match');
    }
  }

  let event: unknown;
  try {
    event = parseJsonLossless(body.toString('utf8'));
  } catch {
    throw new WebhookVerificationError('invalid_payload', 'Webhook body is not valid JSON');
  }
  if (!event || typeof event !== 'object' || Array.isArray(event)) {
    throw new WebhookVerificationError('invalid_payload', 'Webhook body is not a JSON object');
  }
  return event as FDXVerifiedWebhookEvent;
}
