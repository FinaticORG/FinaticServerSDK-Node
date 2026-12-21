import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { AxiosHeaders } from 'axios';

import { FinaticServer } from '../../src';
import {
  DEFAULT_RETRY_OPTIONS,
  backoffDelay,
  isRetryableRequest,
  parseRetryAfter,
  retryDelay,
} from '../../src/helpers/retry';
import { SDK_IDENTIFIER, SDK_PACKAGE_NAME, SDK_VERSION } from '../../src/version';
import { fakeAxios, fail, ok, testConfig, type Script } from '../helpers/fake-http';

function client(script: Script[], config = {}) {
  const fake = fakeAxios(script);
  const sleeps: number[] = [];
  const finatic = new FinaticServer('key', testConfig(config), {
    axios: fake.axios,
    retry: {
      sleep: async (ms) => {
        sleeps.push(ms);
      },
      random: () => 0.5,
    },
  });
  return { finatic, requests: fake.requests, sleeps };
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

  it('is sent on session and data requests alongside the API key and environment', async () => {
    const { finatic, requests } = client([{}, {}]);
    await finatic.sessionApi.initSession();
    await finatic.accountsApi.listAccounts();
    expect(requests).toHaveLength(2);
    for (const request of requests) {
      expect(request.headers['x-finatic-sdk']).toBe(SDK_IDENTIFIER);
      expect(request.headers['x-api-key']).toBe('key');
      expect(request.headers['x-finatic-environment']).toBe('sandbox');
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

describe('transport retries', () => {
  it.each([429, 502, 503, 504])('retries GET on %s and succeeds', async (status) => {
    const { finatic, requests, sleeps } = client([{ status }, { status }, { data: ok([]) }]);
    await finatic.accountsApi.listAccounts();
    expect(requests).toHaveLength(3);
    expect(sleeps).toEqual([250, 500]);
    // The request id stays stable across attempts for tracing.
    expect(new Set(requests.map((r) => r.headers['x-request-id'])).size).toBe(1);
  });

  it('retries network errors on GET', async () => {
    const { finatic, requests } = client([{ networkError: true }, { data: ok([]) }]);
    await finatic.accountsApi.listAccounts();
    expect(requests).toHaveLength(2);
  });

  it('honors Retry-After', async () => {
    const { finatic, sleeps } = client([{ status: 429, headers: { 'Retry-After': '3' } }, {}]);
    await finatic.accountsApi.listAccounts();
    expect(sleeps).toEqual([3000]);
  });

  it('rejects with the typed error when Retry-After exceeds 60s', async () => {
    const { finatic, requests } = client([
      { status: 429, headers: { 'Retry-After': '120' }, data: fail('RATE_LIMITED', 'slow down') },
    ]);
    await expect(finatic.accountsApi.listAccounts()).rejects.toMatchObject({
      name: 'FinaticApiError',
      status: 429,
      code: 'RATE_LIMITED',
      category: 'RATE_LIMITED',
      retryAfter: 120,
    });
    expect(requests).toHaveLength(1);
  });

  it('gives up after maxRetries and rejects with the last error', async () => {
    const { finatic, requests, sleeps } = client(Array.from({ length: 5 }, () => ({ status: 503 })));
    await expect(finatic.accountsApi.listAccounts()).rejects.toMatchObject({
      name: 'FinaticApiError',
      status: 503,
      message: 'HTTP 503',
    });
    expect(requests).toHaveLength(4);
    expect(sleeps).toHaveLength(3);
  });

  it('does not retry a network error forever; rethrows after the budget', async () => {
    const { finatic, requests } = client(Array.from({ length: 4 }, () => ({ networkError: true })));
    await expect(finatic.accountsApi.listAccounts()).rejects.toThrow('socket hang up');
    expect(requests).toHaveLength(4);
  });

  it('never retries writes without an Idempotency-Key', async () => {
    const { finatic, requests } = client([{ status: 503 }]);
    await expect(finatic.sessionApi.initSession()).rejects.toMatchObject({ status: 503 });
    expect(requests).toHaveLength(1);
    const network = client([{ networkError: true }]);
    await expect(network.finatic.sessionApi.initSession()).rejects.toThrow('socket hang up');
    expect(network.requests).toHaveLength(1);
  });

  it('retries order commands that carry an Idempotency-Key', async () => {
    const { finatic, requests } = client([{ status: 502 }, { networkError: true }, {}]);
    await finatic.cancelAccountOrder({ accountId: 'a', orderId: 'o', idempotencyKey: 'k1' });
    expect(requests).toHaveLength(3);
    for (const request of requests) {
      expect(request.headers['idempotency-key']).toBe('k1');
    }
  });

  it('does not retry when maxRetries is 0', async () => {
    const { finatic, requests } = client([{ networkError: true }], { maxRetries: 0 });
    await expect(finatic.accountsApi.listAccounts()).rejects.toThrow('socket hang up');
    expect(requests).toHaveLength(1);
  });

  it('does not retry non-axios errors', async () => {
    const fake = fakeAxios([]);
    let calls = 0;
    fake.axios.defaults.adapter = async () => {
      calls += 1;
      throw new Error('boom');
    };
    const finatic = new FinaticServer('key', testConfig(), { axios: fake.axios });
    await expect(finatic.accountsApi.listAccounts()).rejects.toThrow('boom');
    expect(calls).toBe(1);
  });
});
