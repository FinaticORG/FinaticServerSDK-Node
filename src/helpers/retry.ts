/**
 * Retry policy for idempotent requests.
 *
 * Retried: GET/HEAD/OPTIONS, and POST/PUT/PATCH/DELETE that carry a non-empty
 * `Idempotency-Key`, on HTTP 429/502/503/504 or a network error/timeout (no
 * response). Non-idempotent writes without a key are never retried.
 *
 * Delay: `Retry-After` (delta-seconds or HTTP-date) when present, otherwise
 * full-jitter exponential backoff `random(0, min(maxDelayMs, baseDelayMs * 2 ** attempt))`.
 * A `Retry-After` longer than `maxRetryAfterMs` stops retrying.
 */

export const RETRYABLE_STATUS_CODES: ReadonlySet<number> = new Set([429, 502, 503, 504]);

const ALWAYS_IDEMPOTENT_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD', 'OPTIONS']);

export interface RetryOptions {
  /** Retries after the first attempt; 0 disables retries. */
  maxRetries: number;
  baseDelayMs: number;
  maxDelayMs: number;
  /** Longest `Retry-After` the SDK will wait; longer values return the response. */
  maxRetryAfterMs: number;
  sleep: (ms: number) => Promise<void>;
  random: () => number;
  now: () => number;
}

export const DEFAULT_MAX_RETRIES = 3;

export const DEFAULT_RETRY_OPTIONS: RetryOptions = {
  maxRetries: DEFAULT_MAX_RETRIES,
  baseDelayMs: 500,
  maxDelayMs: 8000,
  maxRetryAfterMs: 60_000,
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  random: Math.random,
  now: Date.now,
};

function headerValue(headers: unknown, name: string): string | undefined {
  if (!headers || typeof headers !== 'object') {
    return undefined;
  }
  const getter = (headers as { get?: unknown }).get;
  if (typeof getter === 'function') {
    const value = (getter as (key: string) => unknown).call(headers, name);
    if (value !== undefined && value !== null && value !== false) {
      return String(value);
    }
  }
  const wanted = name.toLowerCase();
  for (const [key, value] of Object.entries(headers as Record<string, unknown>)) {
    if (key.toLowerCase() === wanted && value !== undefined && value !== null) {
      return Array.isArray(value) ? String(value[0]) : String(value);
    }
  }
  return undefined;
}

/** True when the request may be safely repeated. */
export function isRetryableRequest(method: string, headers: unknown): boolean {
  const upper = method.toUpperCase();
  if (ALWAYS_IDEMPOTENT_METHODS.has(upper)) {
    return true;
  }
  const key = headerValue(headers, 'Idempotency-Key');
  return typeof key === 'string' && key.trim().length > 0;
}

/** Parse `Retry-After` into milliseconds; null when absent or malformed. */
export function parseRetryAfter(headers: unknown, nowMs: number = Date.now()): number | null {
  const raw = headerValue(headers, 'Retry-After')?.trim();
  if (!raw) {
    return null;
  }
  if (/^\d+(\.\d+)?$/.test(raw)) {
    return Math.round(Number(raw) * 1000);
  }
  const date = Date.parse(raw);
  if (Number.isNaN(date)) {
    return null;
  }
  return Math.max(0, date - nowMs);
}

/** Full-jitter exponential backoff for retry number `attempt` (0-based). */
export function backoffDelay(attempt: number, options: RetryOptions): number {
  const ceiling = Math.min(options.maxDelayMs, options.baseDelayMs * 2 ** attempt);
  return Math.floor(options.random() * ceiling);
}

/**
 * Delay before the next attempt, or null to stop.
 *
 * @param attempt retries already made (0 before the first retry)
 * @param status HTTP status, or undefined for a network error / timeout
 */
export function retryDelay(
  attempt: number,
  method: string,
  requestHeaders: unknown,
  status: number | undefined,
  responseHeaders: unknown,
  options: RetryOptions
): number | null {
  if (attempt >= options.maxRetries || !isRetryableRequest(method, requestHeaders)) {
    return null;
  }
  if (status !== undefined && !RETRYABLE_STATUS_CODES.has(status)) {
    return null;
  }
  const retryAfter = status !== undefined ? parseRetryAfter(responseHeaders, options.now()) : null;
  if (retryAfter !== null) {
    return retryAfter > options.maxRetryAfterMs ? null : retryAfter;
  }
  return backoffDelay(attempt, options);
}
