/**
 * The typed API error: one class for every failed Finatic API call that the SDK throws
 * (pagination, realtime ticket, ...). Normalized `errors[]` entries on v1 responses carry the
 * same fields (`FinaticV1Error`).
 *
 * Envelope: `{ "error": {type, code, message, status, details, field?, fields?}, "trace_id": ... }`.
 */

import type { FinaticV1Error, FinaticV1ErrorCategory } from './wrappers/v1';

export class FinaticApiError extends Error {
  readonly status: number | undefined;
  readonly code: string;
  readonly category: FinaticV1ErrorCategory | undefined;
  /** The request field the error points at; null when none. */
  readonly field: string | null;
  readonly traceId: string | null;
  /** Raw `details` map from the error envelope; null when absent. */
  readonly details: Record<string, unknown> | null;
  /** Seconds from a `Retry-After` header, when the API sent one. */
  readonly retryAfter: number | null;

  constructor(
    message: string,
    init: {
      status?: number | undefined;
      code?: string | undefined;
      category?: FinaticV1ErrorCategory | undefined;
      field?: string | null | undefined;
      traceId?: string | null | undefined;
      details?: Record<string, unknown> | null | undefined;
      retryAfter?: number | null | undefined;
    } = {}
  ) {
    super(message);
    this.name = 'FinaticApiError';
    this.status = init.status;
    this.code = init.code ?? init.category ?? 'UNKNOWN';
    this.category = init.category;
    this.field = init.field || null;
    this.traceId = init.traceId ?? null;
    this.details = init.details ?? null;
    this.retryAfter = init.retryAfter ?? null;
  }

  /** Build the error from a normalized v1 response error. */
  static fromV1Error(error: FinaticV1Error, traceId?: string | null): FinaticApiError {
    return new FinaticApiError(error.message, {
      status: error.status,
      code: error.code,
      category: error.category,
      field: error.field ?? null,
      traceId: error.traceId ?? traceId ?? null,
      details: error.details ?? null,
    });
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value : null;
}

/**
 * Field an error points at: `error.field`, else `error.details.field`, else the first
 * `error.fields[].path`, else the first `error.details.errors[0].loc`, else the first 422 `detail[].loc` (on the envelope) joined by ".".
 */
export function extractErrorField(
  error: Record<string, unknown>,
  envelope?: Record<string, unknown> | null
): string | null {
  const direct = nonEmptyString(error['field']);
  if (direct) return direct;
  if (isRecord(error['details'])) {
    const fromDetails = nonEmptyString(error['details']['field']);
    if (fromDetails) return fromDetails;
  }
  const fields = error['fields'];
  if (Array.isArray(fields)) {
    for (const entry of fields) {
      const path = isRecord(entry) ? nonEmptyString(entry['path']) : null;
      if (path) return path;
    }
  }
  if (isRecord(error['details'])) {
    const validation = error['details']['errors'];
    if (Array.isArray(validation)) {
      const first = validation[0];
      const loc = isRecord(first) ? first['loc'] : undefined;
      if (Array.isArray(loc) && loc.length > 0) return loc.map(String).join('.');
    }
  }
  const detail = envelope?.['detail'];
  if (Array.isArray(detail)) {
    for (const entry of detail) {
      const loc = isRecord(entry) ? entry['loc'] : undefined;
      if (Array.isArray(loc) && loc.length > 0) return loc.map(String).join('.');
    }
  }
  return null;
}
