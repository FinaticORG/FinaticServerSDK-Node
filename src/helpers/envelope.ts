/**
 * The Finatic v1 wire envelope is `{ success: { data, meta }, error, trace_id, warning }`.
 *
 * Every SDK call resolves to `success.data` (the transport unwraps it, see `./transport`) and
 * rejects with {@link FinaticApiError} when the envelope carries an error, so callers never see
 * the envelope. Paging metadata stays reachable: a list result is an array that also carries a
 * non-enumerable `meta` property (`has_more`, `next_page_token`, `next_offset`); read it with
 * {@link pageMeta}. Non-fatal API warnings travel the same way ({@link resultWarnings}).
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

function isEnvelope(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    ('success' in value || ('error' in value && typeof value['error'] === 'object'))
  );
}

function traceIdOf(envelope: Record<string, unknown>): string | null {
  const id = envelope['trace_id'];
  return typeof id === 'string' && id ? id : null;
}

/** The first error the envelope carries, normalized; null for a success envelope. */
function envelopeError(envelope: Record<string, unknown>): FinaticV1Error | null {
  const raw = envelope['error'] ?? envelope['errors'];
  return normalizeErrors(raw, undefined, envelope, traceIdOf(envelope))[0] ?? null;
}

function attach(target: unknown, name: string, value: unknown): void {
  if (target !== null && typeof target === 'object') {
    Object.defineProperty(target, name, { value, enumerable: false, configurable: true });
  }
}

/**
 * Envelope -> `success.data` (list results carry `meta`). Throws {@link FinaticApiError} when the
 * envelope carries an error (or neither a success nor an error), reporting the HTTP `status`
 * (200 for a 2xx error envelope). Anything that is not an envelope
 * is returned as is.
 */
export function unwrapEnvelope(body: unknown, status = 200): unknown {
  if (!isEnvelope(body)) {
    return body;
  }
  const failure = envelopeError(body);
  if (failure) {
    throw FinaticApiError.fromV1Error(
      { ...failure, status: failure.status ?? status },
      traceIdOf(body)
    );
  }
  const success = body['success'] as { data?: unknown; meta?: unknown } | null | undefined;
  if (success === undefined || success === null) {
    throw new FinaticApiError('Response carried neither success nor error', {
      status,
      traceId: traceIdOf(body),
    });
  }
  const data = success.data;
  if (Array.isArray(data) && success.meta && typeof success.meta === 'object') {
    attach(data, 'meta', success.meta);
  }
  if (Array.isArray(body['warning']) && body['warning'].length > 0) {
    attach(data, 'warnings', body['warning']);
  }
  return data;
}

/** Paging metadata of a list result; `{}` when it has none. */
export function pageMeta(result: unknown): FinaticV1PageMeta {
  const meta = (result as { meta?: unknown } | null | undefined)?.meta;
  return meta && typeof meta === 'object' && !Array.isArray(meta)
    ? (meta as FinaticV1PageMeta)
    : {};
}

/** Non-fatal warnings the API attached to a result; `[]` when none. */
export function resultWarnings(result: unknown): unknown[] {
  const warnings = (result as { warnings?: unknown } | null | undefined)?.warnings;
  return Array.isArray(warnings) ? warnings : [];
}
