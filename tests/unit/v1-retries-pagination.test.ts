import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { AxiosError, AxiosHeaders, type AxiosInstance, type AxiosRequestConfig } from 'axios';

import { V1Wrapper } from '../../src/wrappers/v1';
import type { SdkConfig } from '../../src/config';
import {
  DEFAULT_RETRY_OPTIONS,
  backoffDelay,
  isRetryableRequest,
  parseRetryAfter,
  retryDelay,
} from '../../src/utils/retry';
import { SDK_IDENTIFIER, SDK_PACKAGE_NAME, SDK_VERSION } from '../../src/version';

const config: SdkConfig = {
  apiEnvironment: 'sandbox',
  baseUrl: 'https://api.test',
  timeout: 30000,
  headers: {},
  logLevel: 'error',
  structuredLogging: false,
  logRequestBody: false,
  logResponseBody: false,
  logRequestId: true,
  validationEnabled: true,
  validationStrict: false,
  sessionContextStorage: 'memory',
};

type Step = { status: number; data?: unknown; headers?: Record<string, string> } | 'network';

function scripted(steps: Step[], fallback: unknown = { data: { ok: true }, errors: [] }) {
  const requests: AxiosRequestConfig[] = [];
  const client = {
    request: jest.fn(async (request: AxiosRequestConfig) => {
      requests.push(request);
      const step = steps.shift();
      if (step === undefined) {
        return { data: fallback, status: 200 };
      }
      if (step === 'network') {
        throw new AxiosError('socket hang up', 'ECONNRESET', request as never);
      }
      if (step.status < 400) {
        return { data: step.data, status: step.status };
      }
      throw new AxiosError('failed', 'ERR_BAD_RESPONSE', request as never, undefined, {
        status: step.status,
        statusText: '',
        data: step.data ?? { errors: [{ code: 'X', message: `HTTP ${step.status}` }] },
        headers: new AxiosHeaders(step.headers ?? {}),
        config: request as never,
      });
    }),
  } as unknown as AxiosInstance;
  const sleeps: number[] = [];
  const wrapper = new V1Wrapper('key', config, client, {
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    random: () => 0.5,
  });
  return { wrapper, requests, sleeps };
}

describe('X-Finatic-SDK header', () => {
  it('matches package.json', () => {
    const pkg = JSON.parse(readFileSync(join(__dirname, '../../package.json'), 'utf8')) as {
      name: string;
      version: string;
    };
    expect(SDK_PACKAGE_NAME).toBe(pkg.name);
    expect(SDK_VERSION).toBe(pkg.version);
    expect(SDK_IDENTIFIER).toBe(`${pkg.name}/${pkg.version}`);
  });

  it('is sent on session and data requests alongside existing headers', async () => {
    const { wrapper, requests } = scripted([]);
    await wrapper.initSession();
    await wrapper.listAccounts();
    for (const request of requests) {
      const headers = request.headers as Record<string, string>;
      expect(headers['X-Finatic-SDK']).toBe(SDK_IDENTIFIER);
      expect(headers['x-api-key']).toBe('key');
      expect(headers['X-Finatic-Environment']).toBe('sandbox');
    }
  });
});

describe('retry policy helpers', () => {
  it('classifies idempotent requests', () => {
    expect(isRetryableRequest('GET', {})).toBe(true);
    expect(isRetryableRequest('head', {})).toBe(true);
    expect(isRetryableRequest('POST', {})).toBe(false);
    expect(isRetryableRequest('POST', { 'Idempotency-Key': ' ' })).toBe(false);
    expect(isRetryableRequest('DELETE', { 'idempotency-key': 'k1' })).toBe(true);
    expect(isRetryableRequest('PATCH', new AxiosHeaders({ 'Idempotency-Key': 'k1' }))).toBe(true);
  });

  it('parses Retry-After seconds and HTTP dates', () => {
    expect(parseRetryAfter({ 'retry-after': '2' })).toBe(2000);
    const now = Date.parse('2026-12-12T00:00:00Z');
    expect(parseRetryAfter({ 'Retry-After': 'Sat, 12 Dec 2026 00:00:05 GMT' }, now)).toBe(5000);
    expect(parseRetryAfter({ 'Retry-After': 'Fri, 11 Dec 2026 00:00:05 GMT' }, now)).toBe(0);
    expect(parseRetryAfter({ 'Retry-After': 'soon' })).toBeNull();
    expect(parseRetryAfter({})).toBeNull();
    expect(parseRetryAfter(undefined)).toBeNull();
  });

  it('uses capped full-jitter backoff', () => {
    const options = { ...DEFAULT_RETRY_OPTIONS, random: () => 0.999999 };
    expect(backoffDelay(0, options)).toBe(499);
    expect(backoffDelay(3, options)).toBe(3999);
    expect(backoffDelay(10, options)).toBe(7999);
    expect(backoffDelay(2, { ...options, random: () => 0 })).toBe(0);
  });

  it('stops on non-retryable statuses, exhausted budget, or long Retry-After', () => {
    const options = { ...DEFAULT_RETRY_OPTIONS, random: () => 0.5 };
    expect(retryDelay(0, 'GET', {}, 500, {}, options)).toBeNull();
    expect(retryDelay(0, 'GET', {}, 400, {}, options)).toBeNull();
    expect(retryDelay(3, 'GET', {}, 503, {}, options)).toBeNull();
    expect(retryDelay(0, 'GET', {}, 429, { 'retry-after': '61' }, options)).toBeNull();
    expect(retryDelay(0, 'GET', {}, 429, { 'retry-after': '60' }, options)).toBe(60_000);
    expect(retryDelay(0, 'GET', {}, undefined, {}, options)).toBe(250);
    expect(retryDelay(0, 'POST', {}, 503, {}, options)).toBeNull();
  });
});

describe('V1Wrapper retries', () => {
  it.each([429, 502, 503, 504])('retries GET on %s and succeeds', async (status) => {
    const { wrapper, requests, sleeps } = scripted([{ status }, { status }]);
    const result = await wrapper.listAccounts();
    expect(result.errors).toEqual([]);
    expect(requests).toHaveLength(3);
    expect(sleeps).toEqual([250, 500]);
    // The request id stays stable across attempts for tracing.
    const ids = requests.map((r) => (r.headers as Record<string, string>)['x-request-id']);
    expect(new Set(ids).size).toBe(1);
  });

  it('retries network errors on GET', async () => {
    const { wrapper, requests } = scripted(['network']);
    expect((await wrapper.listAccounts()).errors).toEqual([]);
    expect(requests).toHaveLength(2);
  });

  it('honors Retry-After', async () => {
    const { wrapper, sleeps } = scripted([{ status: 429, headers: { 'Retry-After': '3' } }]);
    await wrapper.listAccounts();
    expect(sleeps).toEqual([3000]);
  });

  it('returns the error envelope when Retry-After exceeds 60s', async () => {
    const { wrapper, requests } = scripted([{ status: 429, headers: { 'Retry-After': '120' } }]);
    const result = await wrapper.listAccounts();
    expect(requests).toHaveLength(1);
    expect(result.errors[0]?.message).toBe('HTTP 429');
  });

  it('gives up after maxRetries and returns the last error envelope', async () => {
    const { wrapper, requests, sleeps } = scripted([
      { status: 503 },
      { status: 503 },
      { status: 503 },
      { status: 503 },
      { status: 503 },
    ]);
    const result = await wrapper.listAccounts();
    expect(requests).toHaveLength(4);
    expect(sleeps).toHaveLength(3);
    expect(result.errors[0]?.message).toBe('HTTP 503');
  });

  it('does not retry a network error forever; rethrows after the budget', async () => {
    const { wrapper, requests } = scripted(['network', 'network', 'network', 'network']);
    await expect(wrapper.listAccounts()).rejects.toThrow('socket hang up');
    expect(requests).toHaveLength(4);
  });

  it('never retries writes without an Idempotency-Key', async () => {
    const { wrapper, requests } = scripted([{ status: 503 }]);
    const result = await wrapper.initSession();
    expect(requests).toHaveLength(1);
    expect(result.errors).toHaveLength(1);
    const network = scripted(['network']);
    await expect(network.wrapper.initSession()).rejects.toThrow('socket hang up');
    expect(network.requests).toHaveLength(1);
  });

  it('retries order commands that carry an Idempotency-Key', async () => {
    const { wrapper, requests } = scripted([{ status: 502 }, 'network']);
    await wrapper.cancelAccountOrder({ accountId: 'a', orderId: 'o', idempotencyKey: 'k1' });
    expect(requests).toHaveLength(3);
    for (const request of requests) {
      expect((request.headers as Record<string, string>)['Idempotency-Key']).toBe('k1');
    }
  });

  it('does not retry when maxRetries is 0', async () => {
    const requests: AxiosRequestConfig[] = [];
    const client = {
      request: jest.fn(async (request: AxiosRequestConfig) => {
        requests.push(request);
        throw new AxiosError('down', 'ECONNREFUSED', request as never);
      }),
    } as unknown as AxiosInstance;
    const wrapper = new V1Wrapper('key', { ...config, maxRetries: 0 }, client);
    await expect(wrapper.listAccounts()).rejects.toThrow('down');
    expect(requests).toHaveLength(1);
  });

  it('does not retry non-axios errors or cancellations', async () => {
    const client = {
      request: jest.fn(async () => {
        throw new Error('boom');
      }),
    } as unknown as AxiosInstance;
    const wrapper = new V1Wrapper('key', config, client);
    await expect(wrapper.listAccounts()).rejects.toThrow('boom');
    expect(client.request).toHaveBeenCalledTimes(1);
    const canceled = {
      request: jest.fn(async (request: AxiosRequestConfig) => {
        throw new AxiosError('canceled', 'ERR_CANCELED', request as never);
      }),
    } as unknown as AxiosInstance;
    await expect(new V1Wrapper('key', config, canceled).listAccounts()).rejects.toThrow('canceled');
    expect(canceled.request).toHaveBeenCalledTimes(1);
  });
});

describe('pagination iterators', () => {
  function pages(responses: unknown[]) {
    const requests: AxiosRequestConfig[] = [];
    const client = {
      request: jest.fn(async (request: AxiosRequestConfig) => {
        requests.push(request);
        return { data: responses.shift(), status: 200 };
      }),
    } as unknown as AxiosInstance;
    return { wrapper: new V1Wrapper('key', config, client), requests };
  }

  async function collect<T>(iterable: AsyncIterable<T>): Promise<T[]> {
    const rows: T[] = [];
    for await (const row of iterable) {
      rows.push(row);
    }
    return rows;
  }

  it.each([
    ['iterateOrders', 'orders'],
    ['iteratePositions', 'positions'],
    ['iterateBalances', 'balances'],
    ['iterateTransactions', 'transactions'],
  ] as const)('%s follows next_page_token', async (method, resource) => {
    const { wrapper, requests } = pages([
      { data: [1, 2], meta: { has_more: true, next_page_token: 't1' }, errors: [] },
      { data: [3], meta: { has_more: false, next_page_token: null }, errors: [] },
    ]);
    const rows = await collect(wrapper[method]({ accountId: 'acct', limit: 2 }));
    expect(rows).toEqual([1, 2, 3]);
    expect(requests.map((r) => r.url)).toEqual([
      `/api/v1/accounts/acct/${resource}`,
      `/api/v1/accounts/acct/${resource}`,
    ]);
    expect(requests[0]?.params).toEqual({ limit: 2 });
    expect(requests[1]?.params).toEqual({ limit: 2, pageToken: 't1' });
  });

  it('iterateOrderFills follows next_offset', async () => {
    const { wrapper, requests } = pages([
      { data: ['a', 'b'], meta: { has_more: true, next_offset: 2 }, errors: [] },
      { data: ['c'], meta: { has_more: false, next_offset: null }, errors: [] },
    ]);
    const rows = await collect(
      wrapper.iterateOrderFills({ accountId: 'a', orderId: 'o', limit: 2 })
    );
    expect(rows).toEqual(['a', 'b', 'c']);
    expect(requests[0]?.url).toBe('/api/v1/accounts/a/orders/o/fills');
    expect(requests[0]?.params).toEqual({ limit: 2 });
    expect(requests[1]?.params).toEqual({ limit: 2, offset: 2 });
  });

  it('iterateOrderFills stops on a non-advancing offset', async () => {
    const { wrapper, requests } = pages([
      { data: ['a'], meta: { has_more: true, next_offset: 5 }, errors: [] },
      { data: ['b'], meta: { has_more: true, next_offset: 5 }, errors: [] },
    ]);
    expect(await collect(wrapper.iterateOrderFills({ accountId: 'a', orderId: 'o' }))).toEqual([
      'a',
      'b',
    ]);
    expect(requests).toHaveLength(2);
  });

  it('iterateOrderFills throws on an API error envelope', async () => {
    const { wrapper } = pages([
      { data: null, errors: [{ code: 'NOT_FOUND', message: 'missing' }] },
    ]);
    await expect(
      collect(wrapper.iterateOrderFills({ accountId: 'a', orderId: 'o' }))
    ).rejects.toMatchObject({
      name: 'FinaticApiError',
      code: 'NOT_FOUND',
      message: 'Listing order fills failed: NOT_FOUND: missing',
    });
  });
});
