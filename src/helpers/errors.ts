/**
 * The typed API error: one class for every failed Finatic API call the SDK throws (every non-2xx
 * answer on a generated operation, pagination, realtime ticket, ...), plus the normalization that
 * turns the API's error body into it.
 *
 * Envelope: `{ "error": {type, code, message, status, details, field?, fields?}, "trace_id": ... }`.
 */

import { RETRYABLE_STATUS_CODES } from './retry';

/** Stable, generic error category for category-based handling. */
export type FinaticV1ErrorCategory =
  | 'AUTHENTICATION'
  | 'AUTHORIZATION'
  | 'VALIDATION'
  | 'RATE_LIMITED'
  | 'REAUTH_REQUIRED'
  | 'PROVIDER_ERROR'
  | 'CONFLICT'
  | 'NOT_FOUND'
  | 'INTERNAL';

/** Specific API error code. This string is intentionally open-ended. */
export type FinaticV1ErrorCode = string;

export interface FinaticV1Error {
  category: FinaticV1ErrorCategory;
  code: FinaticV1ErrorCode;
  message: string;
  status?: number;
  details?: Record<string, unknown> | null;
  /** Request field the error points at (`field`, `details.field`, `fields[0].path`, 422 `detail[].loc`). */
  field?: string | null;
  /** Trace id of the failed request. */
  traceId?: string | null;
}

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

  /** True for the statuses the transport retries (429, 502, 503, 504): trying again later may succeed. */
  get retryable(): boolean {
    return this.status !== undefined && RETRYABLE_STATUS_CODES.has(this.status);
  }

  /** Build the error from a normalized v1 response error. */
  static fromV1Error(
    error: FinaticV1Error,
    traceId?: string | null,
    retryAfter?: number | null
  ): FinaticApiError {
    return new FinaticApiError(error.message, {
      status: error.status,
      code: error.code,
      category: error.category,
      field: error.field ?? null,
      traceId: error.traceId ?? traceId ?? null,
      details: error.details ?? null,
      retryAfter: retryAfter ?? null,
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

/**
 * The integration behind this account does not provide the requested feature
 * (API answer `422 FEATURE_NOT_SUPPORTED`), e.g. account risk status on a broker
 * that does not report it. An explicit answer, never an empty or "normal" result.
 */
export class FeatureNotSupportedError extends Error {
  readonly code = 'FEATURE_NOT_SUPPORTED' as const;

  constructor(
    message: string,
    readonly info: {
      feature?: string | undefined;
      supportLevel?: string | undefined;
      notes?: string | undefined;
      accountId?: string | undefined;
      traceId?: string | null | undefined;
      error?: FinaticV1Error | undefined;
    } = {}
  ) {
    super(message);
    this.name = 'FeatureNotSupportedError';
  }
}

const ERROR_CATEGORIES: ReadonlySet<string> = new Set([
  'AUTHENTICATION',
  'AUTHORIZATION',
  'VALIDATION',
  'RATE_LIMITED',
  'REAUTH_REQUIRED',
  'PROVIDER_ERROR',
  'CONFLICT',
  'NOT_FOUND',
  'INTERNAL',
]);

function isErrorCategory(value: unknown): value is FinaticV1ErrorCategory {
  return typeof value === 'string' && ERROR_CATEGORIES.has(value);
}

const LEGACY_CODE_CATEGORY: Readonly<Record<string, FinaticV1ErrorCategory>> = {
  AUTH_ERROR: 'AUTHENTICATION',
  ACCESS_DENIED: 'AUTHORIZATION',
  VALIDATION_ERROR: 'VALIDATION',
  SESSION_NOT_FOUND: 'NOT_FOUND',
  ACCOUNT_NOT_FOUND: 'NOT_FOUND',
};

const STATUS_CATEGORY: Readonly<Record<number, FinaticV1ErrorCategory>> = {
  401: 'AUTHENTICATION',
  403: 'AUTHORIZATION',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  422: 'VALIDATION',
  429: 'RATE_LIMITED',
};

function normalizeErrorCategory(
  value: unknown,
  code: unknown,
  status?: number,
  error?: Record<string, unknown>
): FinaticV1ErrorCategory {
  if (isErrorCategory(value)) {
    return value;
  }
  const rawCode = typeof code === 'string' ? code : undefined;
  if (isErrorCategory(rawCode)) {
    return rawCode;
  }
  const legacy = rawCode ? LEGACY_CODE_CATEGORY[rawCode] : undefined;
  if (legacy) {
    return legacy;
  }
  const message = typeof error?.['message'] === 'string' ? error['message'].toLowerCase() : '';
  if (message.includes('reauth') || message.includes('re-authoriz')) {
    return 'REAUTH_REQUIRED';
  }
  if (message.includes('provider') || message.includes('broker')) {
    return 'PROVIDER_ERROR';
  }
  return (status !== undefined ? STATUS_CATEGORY[status] : undefined) ?? 'INTERNAL';
}

/** Normalize one raw API error object (any of the shapes the API has used). */
export function normalizeError(
  error: Record<string, unknown>,
  status?: number,
  envelope?: Record<string, unknown>,
  traceId?: string | null
): FinaticV1Error {
  const category = normalizeErrorCategory(error['category'], error['code'], status, error);
  const code =
    typeof error['code'] === 'string' && error['code'].trim().length > 0 ? error['code'] : category;
  const errorStatus = status ?? (typeof error['status'] === 'number' ? error['status'] : undefined);
  const field = extractErrorField(error, envelope);
  const errorTraceId =
    traceId ?? (typeof error['trace_id'] === 'string' ? error['trace_id'] : null);
  return {
    category,
    code,
    message: typeof error['message'] === 'string' ? error['message'] : code,
    ...(errorStatus !== undefined ? { status: errorStatus } : {}),
    ...(field ? { field } : {}),
    ...(errorTraceId ? { traceId: errorTraceId } : {}),
    ...(error['details'] && typeof error['details'] === 'object'
      ? { details: error['details'] as Record<string, unknown> }
      : {}),
  };
}

/** Normalize an `error` / `errors` value (single object or list) from an API body. */
export function normalizeErrors(
  value: unknown,
  status?: number,
  envelope?: Record<string, unknown>,
  traceId?: string | null
): FinaticV1Error[] {
  const rawErrors = Array.isArray(value) ? value : value ? [value] : [];
  return rawErrors
    .filter((error): error is Record<string, unknown> =>
      Boolean(error && typeof error === 'object')
    )
    .map((error) => normalizeError(error, status, envelope, traceId));
}

/** Trace id from a body (`traceId`) or the response headers. */
export function traceIdFrom(
  payload: Record<string, unknown> | null,
  headers: unknown
): string | null {
  if (payload && typeof payload['traceId'] === 'string') {
    return payload['traceId'];
  }
  if (headers && typeof headers === 'object') {
    const get = (headers as { get?: unknown }).get;
    for (const name of ['x-trace-id', 'X-Trace-ID', 'x-request-id', 'X-Request-ID']) {
      const value =
        typeof get === 'function'
          ? (get as (key: string) => unknown).call(headers, name)
          : (headers as Record<string, unknown>)[name];
      if (typeof value === 'string') {
        return value;
      }
    }
  }
  return null;
}

/**
 * Build the typed error for a non-2xx answer: first error of the body's `errors` / `error`, else
 * the body's `message` / `detail` / `title`, else `HTTP <status>`.
 */
export function errorFromResponse(
  payload: unknown,
  status: number,
  headers?: unknown
): FinaticApiError {
  let normalized: FinaticV1Error;
  let traceId: string | null;
  if (payload && typeof payload === 'object') {
    const record = payload as Record<string, unknown>;
    const errorPayload = record['errors'] ?? record['error'];
    const detail = record['detail'];
    const message =
      record['message'] ??
      (typeof detail === 'string' ? detail : undefined) ??
      record['title'] ??
      `HTTP ${status}`;
    traceId =
      traceIdFrom(record, headers) ??
      (typeof record['trace_id'] === 'string' ? record['trace_id'] : null);
    normalized =
      (errorPayload === undefined
        ? undefined
        : normalizeErrors(errorPayload, status, record, traceId)[0]) ??
      normalizeError({ message }, status, record, traceId);
  } else {
    traceId = traceIdFrom(null, headers);
    normalized = normalizeError(
      { message: String(payload || `HTTP ${status}`) },
      status,
      undefined,
      traceId
    );
  }
  return FinaticApiError.fromV1Error(normalized, traceId, retryAfterSeconds(headers));
}

function retryAfterSeconds(headers: unknown): number | null {
  if (!headers || typeof headers !== 'object') return null;
  const get = (headers as { get?: unknown }).get;
  const raw =
    typeof get === 'function'
      ? (get as (key: string) => unknown).call(headers, 'retry-after')
      : (headers as Record<string, unknown>)['retry-after'];
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  const seconds = Number(raw);
  return Number.isFinite(seconds) ? seconds : null;
}
