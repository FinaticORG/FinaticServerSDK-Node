/**
 * The one HTTP transport every generated operation shares.
 *
 * `createTransport` returns an axios instance with, in one place, what the generated layer does
 * not: the SDK version header, company API key, session id, environment and request id on every
 * call; the retry policy (see `./retry`); and error normalization (every non-2xx answer rejects
 * with {@link FinaticApiError}).
 */

import axios, { type AxiosInstance, type InternalAxiosRequestConfig } from 'axios';
import { SDK_IDENTIFIER } from '../version';
import { generateRequestId } from '../core/request-id';
import { parseJsonLossless } from '../core/decimal';
import type { FinaticApiEnvironment } from '../config';
import { errorFromResponse } from './errors';
import { unwrapEnvelope } from './envelope';
import { retryDelay, type RetryOptions } from './retry';

export interface TransportOptions {
  baseUrl: string;
  timeout: number;
  headers?: Record<string, string>;
  apiKey: string;
  environment: FinaticApiEnvironment;
  retry: RetryOptions;
  /** Current session id (sent as `x-session-id`), when a session has been started. */
  getSessionId: () => string | undefined;
}

type RetryState = InternalAxiosRequestConfig & { __finaticRetries?: number };

export function createTransport(
  options: TransportOptions,
  instance?: AxiosInstance
): AxiosInstance {
  const client =
    instance ??
    axios.create({
      baseURL: options.baseUrl,
      timeout: options.timeout,
      headers: options.headers ?? {},
    });

  // Money, price and quantity stay exact decimal strings: the default JSON.parse would round them
  // through a double (COV15-04). Same contract as axios: a body that is not JSON is returned as is.
  client.defaults.transformResponse = [
    (data: unknown) => {
      if (typeof data !== 'string') return data;
      try {
        return parseJsonLossless(data);
      } catch {
        return data;
      }
    },
  ];

  client.interceptors.request.use((config) => {
    config.headers.set('X-Finatic-SDK', SDK_IDENTIFIER);
    config.headers.set('x-api-key', options.apiKey);
    if (!config.headers.has('x-request-id')) {
      config.headers.set('x-request-id', generateRequestId());
    }
    if (!config.headers.has('X-Finatic-Environment')) {
      config.headers.set('X-Finatic-Environment', options.environment);
    }
    const sessionId = options.getSessionId();
    if (sessionId && !config.headers.has('x-session-id')) {
      config.headers.set('x-session-id', sessionId);
    }
    return config;
  });

  // Every call resolves to the envelope's `success.data` and rejects when the envelope carries an
  // error. The generated operations are typed `Promise<Data>` (scripts/templates).
  client.interceptors.response.use(
    (response) => unwrapEnvelope(response.data, response.status) as typeof response,
    async (error: unknown) => {
      if (!axios.isAxiosError(error) || error.code === 'ERR_CANCELED' || !error.config) {
        throw error;
      }
      const config = error.config as RetryState;
      const attempt = config.__finaticRetries ?? 0;
      const delay = retryDelay(
        attempt,
        config.method ?? 'GET',
        config.headers,
        error.response?.status,
        error.response?.headers,
        options.retry
      );
      if (delay !== null) {
        await options.retry.sleep(delay);
        config.__finaticRetries = attempt + 1;
        return client.request(config);
      }
      if (error.response) {
        throw errorFromResponse(error.response.data, error.response.status, error.response.headers);
      }
      throw error;
    }
  );

  return client;
}
