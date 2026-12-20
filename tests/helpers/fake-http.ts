/**
 * Scripted HTTP layer for tests: a real axios instance (so the SDK's interceptors, generated
 * request building and error handling all run) whose adapter answers from a script instead of the
 * network.
 */

import axios, {
  AxiosError,
  AxiosHeaders,
  type AxiosInstance,
  type InternalAxiosRequestConfig,
} from 'axios';

import { FinaticServer } from '../../src';
import type { SdkConfig } from '../../src/config';

export interface Reply {
  status?: number;
  data?: unknown;
  headers?: Record<string, string>;
  /** Fail like a dropped connection (no response). */
  networkError?: boolean;
}

export interface Recorded {
  method: string;
  /** Path plus query string, relative to the base URL. */
  url: string;
  path: string;
  query: URLSearchParams;
  headers: Record<string, string>;
  body: unknown;
  /** The request body exactly as sent (text), before any parsing. */
  rawBody: unknown;
}

export type Script = Reply | ((request: Recorded) => Reply);

/** Success envelope as the API sends it. */
export const ok = (data: unknown, meta?: Record<string, unknown>, traceId = 'trace-1') => ({
  success: { data, ...(meta ? { meta } : {}) },
  trace_id: traceId,
});

/** Error envelope as the API sends it. */
export const fail = (code: string, message: string, extra: Record<string, unknown> = {}) => ({
  error: { code, message, ...extra },
  trace_id: 'trace-err',
});

function record(config: InternalAxiosRequestConfig): Recorded {
  const rel = String(config.url ?? '');
  const url = new URL(rel, 'https://placeholder.invalid');
  const headers: Record<string, string> = {};
  for (const [key, value] of Object.entries(AxiosHeaders.from(config.headers).toJSON())) {
    headers[key.toLowerCase()] = String(value);
  }
  for (const [key, value] of Object.entries((config.params ?? {}) as Record<string, unknown>)) {
    if (value !== undefined) url.searchParams.set(key, String(value));
  }
  const rawBody: unknown = config.data;
  let body: unknown = config.data;
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch {
      /* keep the raw string */
    }
  }
  return {
    method: String(config.method ?? 'get').toUpperCase(),
    url: url.pathname + url.search,
    path: url.pathname,
    query: url.searchParams,
    headers,
    body,
    rawBody,
  };
}

export function fakeAxios(script: Script[] | Script): { axios: AxiosInstance; requests: Recorded[] } {
  const queue = Array.isArray(script) ? [...script] : undefined;
  const requests: Recorded[] = [];
  const instance = axios.create({
    baseURL: 'https://api.test',
    adapter: async (config) => {
      const recorded = record(config);
      requests.push(recorded);
      const next = queue ? queue.shift() : (script as Script);
      if (next === undefined) {
        throw new Error(`Unexpected request: ${recorded.method} ${recorded.url}`);
      }
      const reply = typeof next === 'function' ? next(recorded) : next;
      if (reply.networkError) {
        throw new AxiosError('socket hang up', 'ECONNRESET', config);
      }
      const response = {
        status: reply.status ?? 200,
        statusText: '',
        data: reply.data ?? ok(null),
        headers: new AxiosHeaders(reply.headers ?? {}),
        config,
      };
      if (response.status >= 400) {
        throw new AxiosError('failed', 'ERR_BAD_RESPONSE', config, undefined, response);
      }
      return response;
    },
  });
  return { axios: instance, requests };
}

export function testConfig(overrides: Partial<SdkConfig> = {}): Partial<SdkConfig> {
  return { baseUrl: 'https://api.test', apiEnvironment: 'sandbox', ...overrides };
}

/** A client wired to the scripted HTTP layer (no real sleeping between retries). */
export function clientFor(
  script: Script[] | Script,
  config: Partial<SdkConfig> = {},
  apiKey = 'fntc_key'
) {
  const fake = fakeAxios(script);
  const finatic = new FinaticServer(apiKey, testConfig(config), {
    axios: fake.axios,
    retry: { sleep: async () => {}, random: () => 0 },
  });
  return { finatic, requests: fake.requests };
}

export async function collect<T>(iter: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const row of iter) out.push(row);
  return out;
}
