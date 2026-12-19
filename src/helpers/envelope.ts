/**
 * Read the generated response envelope: `{ success: { data, meta }, error, trace_id, warning }`.
 *
 * Generated operations resolve to an axios response whose `data` is the envelope. These
 * functions accept either the response or the envelope, so callers and {@link paginate} do not
 * care which they hold.
 */

import { FinaticApiError, normalizeErrors, type FinaticV1Error } from './errors';

/** Paging metadata returned by list endpoints. */
export interface FinaticV1PageMeta {
  has_more?: boolean;
  /** Pass as `pageToken` to fetch the next page; null on the last page. */
  next_page_token?: string | null;
  /** Offset mode only; omitted when a `pageToken` was used. */
  next_offset?: number | null;
  offset?: number;
  limit?: number;
  [key: string]: unknown;
}

/** Structural shape shared by every generated envelope model. */
export interface ApiEnvelope {
  success?: { data?: unknown; meta?: unknown } | null;
  error?: unknown;
  trace_id?: string | undefined;
  warning?: unknown;
}

/** An envelope, or the axios response carrying one. */
export type EnvelopeInput<E = ApiEnvelope> = E | { data: E; status?: number };

/** `data` type of a generated envelope. */
export type EnvelopeData<E> = E extends { success?: infer S }
  ? NonNullable<S> extends { data?: infer D }
    ? D
    : never
  : never;

function isAxiosResponse(value: object): value is { data: unknown } {
  return 'data' in value && 'status' in value && 'headers' in value;
}

/** The envelope inside an axios response, or the argument when it already is one. */
export function readEnvelope<E extends object>(input: EnvelopeInput<E>): E {
  if (input && typeof input === 'object' && isAxiosResponse(input)) {
    return input.data as E;
  }
  return input as E;
}

/** Trace id of the envelope, or null. */
export function envelopeTraceId(input: EnvelopeInput): string | null {
  const envelope = readEnvelope(input);
  return typeof envelope?.trace_id === 'string' && envelope.trace_id ? envelope.trace_id : null;
}

/** The first error the envelope carries, normalized; null for a success envelope. */
export function envelopeError(input: EnvelopeInput): FinaticV1Error | null {
  const envelope = readEnvelope(input) as Record<string, unknown> | undefined;
  if (!envelope) return null;
  const raw = envelope['error'] ?? envelope['errors'];
  return normalizeErrors(raw, undefined, envelope, envelopeTraceId(envelope))[0] ?? null;
}

/**
 * `success.data` of an envelope or response. Throws {@link FinaticApiError} when the envelope
 * carries an error (or neither a success nor an error).
 */
export function successData<E extends ApiEnvelope>(input: EnvelopeInput<E>): EnvelopeData<E> {
  const envelope = readEnvelope(input);
  const failure = envelopeError(envelope);
  if (failure) {
    throw FinaticApiError.fromV1Error(failure, envelopeTraceId(envelope));
  }
  if (!envelope || envelope.success === undefined || envelope.success === null) {
    throw new FinaticApiError('Response carried neither success nor error', {
      traceId: envelopeTraceId(envelope),
    });
  }
  return envelope.success.data as EnvelopeData<E>;
}

/** Paging metadata of a list envelope; `{}` when none. */
export function successMeta(input: EnvelopeInput): FinaticV1PageMeta {
  const meta = readEnvelope(input)?.success?.meta;
  return meta && typeof meta === 'object' && !Array.isArray(meta)
    ? (meta as FinaticV1PageMeta)
    : {};
}

/** Non-fatal warnings of an envelope. */
export function envelopeWarnings(input: EnvelopeInput): unknown[] {
  const warning = readEnvelope(input)?.warning;
  return Array.isArray(warning) ? warning : [];
}
