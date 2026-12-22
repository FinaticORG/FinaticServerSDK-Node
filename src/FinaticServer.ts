/**
 * Finatic Server SDK entry point.
 *
 * Hand-written and thin. Every API operation is the *generated* client, exposed as one group per
 * resource (`finatic.orders.list({ accountId })`); a call resolves to the data itself and rejects
 * with `FinaticApiError`. All readers share one transport
 * (`helpers/transport`): company API key, session id, SDK header, environment, retries and typed
 * errors. This class adds only the session / portal / order / pagination / realtime helpers the
 * generated layer cannot express.
 */

import type { AxiosInstance } from 'axios';
import {
  AccountGrantsApi,
  AccountsApi,
  AnalyticsApi,
  BalancesApi,
  FillsApi,
  HoldingsApi,
  IntegrationsApi,
  OrdersApi,
  PortfolioApi,
  PositionsApi,
  RealtimeApi,
  SessionApi,
  SessionsApi,
  TransactionsApi,
  UsersApi,
  WebhooksApi,
} from './openapi/api';
import { Configuration } from './openapi/configuration';
import {
  defaultConfig,
  resolveApiEnvironment,
  type FinaticApiEnvironment,
  type SdkConfig,
} from './config';
import { getLogger, type Logger } from './utils/logger';
import { FeatureNotSupportedError, FinaticApiError } from './helpers/errors';
import { paginate, type PaginateOptions } from './helpers/pagination';
import { buildPortalUrl, type PortalUrlParams } from './helpers/portal';
import {
  normalizeOrderAssetTypeBody,
  prepareEventContractOrderBody,
  requireIdempotencyKey,
  type AccountOrderCommandBody,
  type FDXBrokerOrder,
} from './helpers/orders';
import { DEFAULT_RETRY_OPTIONS, type RetryOptions } from './helpers/retry';
import { failedSessionStart, sessionStartResult, type SessionStartResult } from './helpers/session';
import { createTransport } from './helpers/transport';
import { RealtimeClient } from './realtime/client';
import type { RealtimeSocketConstructor, RealtimeTicket } from './realtime/types';
import type { FDXBrokerOrderFill } from './openapi/models/fdxbroker-order-fill';
import type { FDXBrokerPosition } from './openapi/models/fdxbroker-position';
import type { AccountOrderCommandRequest } from './openapi/models/account-order-command-request';

/** Keyset iteration parameters for account list resources. */
export interface AccountIterateParams {
  accountId: string;
  limit?: number;
  /** Start after this token (the previous response's `meta.next_page_token`). */
  pageToken?: string;
}

/** Order fills are offset-paged (`meta.has_more` / `meta.next_offset`); limit <= 1000. */
export interface AccountOrderFillsIterateParams {
  accountId: string;
  orderId: string;
  limit?: number;
  offset?: number;
}

/** Account fills: keyset-paged; `startDate` inclusive, `endDate` exclusive (ISO-8601). */
export interface AccountFillsIterateParams extends AccountIterateParams {
  startDate?: string;
  endDate?: string;
}

export interface CreateAccountOrderCommandParams {
  accountId: string;
  body?: AccountOrderCommandBody;
  /** Required: also what makes the call safe to retry. */
  idempotencyKey: string;
}

export interface AccountOrderCommandParams {
  accountId: string;
  orderId: string;
  body?: AccountOrderCommandBody;
  idempotencyKey: string;
  /** Cancel only: broker hint for the cancel route. */
  broker?: string;
}

/** Test / advanced seams; the defaults are right for applications. */
export interface FinaticServerInternals {
  /** Axios instance to build the transport on (adapters, proxies, tests). */
  axios?: AxiosInstance;
  /** Override retry timing (`sleep`, `random`, `baseDelayMs`, ...). */
  retry?: Partial<RetryOptions>;
}

const ACCOUNT_RESOURCES = new Set(['balances', 'positions', 'transactions', 'orders']);

export class FinaticServer {
  private readonly logger: Logger;
  private readonly sdkConfig: SdkConfig;
  private sessionId?: string | undefined;
  private companyId?: string | undefined;
  private userId?: string;
  private realtimeClient?: RealtimeClient;

  /** The shared transport behind every generated reader. */
  readonly http: AxiosInstance;

  // Generated operations, one group per resource (the call shape is identical in every Finatic SDK).
  readonly accounts: AccountsApi;
  readonly accountGrants: AccountGrantsApi;
  readonly balances: BalancesApi;
  readonly orders: OrdersApi;
  readonly fills: FillsApi;
  readonly positions: PositionsApi;
  readonly transactions: TransactionsApi;
  readonly holdings: HoldingsApi;
  readonly analytics: AnalyticsApi;
  readonly portfolio: PortfolioApi;
  readonly integrations: IntegrationsApi;
  readonly session: SessionApi;
  readonly sessions: SessionsApi;
  readonly users: UsersApi;
  readonly webhooks: WebhooksApi;
  /** Generated realtime-ticket route; the public entry point is {@link realtime}. */
  private readonly realtimeTickets: RealtimeApi;

  constructor(
    apiKey: string,
    sdkConfig?: Partial<SdkConfig>,
    internals: FinaticServerInternals = {}
  ) {
    const merged: SdkConfig = {
      ...defaultConfig,
      ...sdkConfig,
      apiEnvironment: resolveApiEnvironment(apiKey, sdkConfig?.apiEnvironment),
    };
    this.sdkConfig = merged;
    this.logger = getLogger(merged);
    const maxRetries = merged.maxRetries;
    const retry: RetryOptions = {
      ...DEFAULT_RETRY_OPTIONS,
      ...(typeof maxRetries === 'number' && Number.isFinite(maxRetries)
        ? { maxRetries: Math.max(0, Math.floor(maxRetries)) }
        : {}),
      ...(internals.retry ?? {}),
    };
    this.http = createTransport(
      {
        baseUrl: merged.baseUrl,
        timeout: merged.timeout,
        headers: merged.headers,
        apiKey,
        environment: merged.apiEnvironment,
        retry,
        getSessionId: () => this.sessionId,
      },
      internals.axios
    );
    const configuration = new Configuration({ basePath: merged.baseUrl });
    const args = [configuration, merged.baseUrl, this.http] as const;
    this.accounts = new AccountsApi(...args);
    this.accountGrants = new AccountGrantsApi(...args);
    this.balances = new BalancesApi(...args);
    this.orders = new OrdersApi(...args);
    this.fills = new FillsApi(...args);
    this.positions = new PositionsApi(...args);
    this.transactions = new TransactionsApi(...args);
    this.holdings = new HoldingsApi(...args);
    this.analytics = new AnalyticsApi(...args);
    this.portfolio = new PortfolioApi(...args);
    this.integrations = new IntegrationsApi(...args);
    this.session = new SessionApi(...args);
    this.sessions = new SessionsApi(...args);
    this.users = new UsersApi(...args);
    this.webhooks = new WebhooksApi(...args);
    this.realtimeTickets = new RealtimeApi(...args);
  }

  /** Create a client and start a session (authenticated when `userId` is given). */
  static async init(
    apiKey: string,
    userId?: string,
    sdkConfig?: Partial<SdkConfig>
  ): Promise<FinaticServer> {
    const instance = new FinaticServer(apiKey, sdkConfig);
    const sessionResult = await instance.startSession(
      userId !== undefined ? { userId } : undefined
    );

    if (!sessionResult.success) {
      throw new Error(
        sessionResult.error ||
          'Session initialization failed. Check the API key and /api/v1/session/init + /start responses.'
      );
    }
    if (!instance.getSessionId()) {
      throw new Error('Session initialization failed: missing session_id.');
    }
    return instance;
  }

  /** Close the realtime socket (if opened) and release it. */
  async close(): Promise<void> {
    this.realtimeClient?.close();
    delete this.realtimeClient;
  }

  /** Environment (`live` or `sandbox`) this client sends as `X-Finatic-Environment`. */
  environment(): FinaticApiEnvironment {
    return this.sdkConfig.apiEnvironment;
  }

  // -- session / portal -------------------------------------------------------------

  getSessionId(): string | undefined {
    return this.sessionId;
  }

  getCompanyId(): string | undefined {
    return this.companyId;
  }

  getUserId(): string | undefined {
    return this.userId;
  }

  isAuthed(): boolean {
    return !!this.userId;
  }

  /** Reuse a session started elsewhere. */
  setSessionContext(sessionId: string | undefined, companyId?: string): void {
    this.sessionId = sessionId;
    this.companyId = companyId;
  }

  private requireSessionId(): string {
    if (!this.sessionId) {
      throw new Error('Session not initialized. Call startSession() first.');
    }
    return this.sessionId;
  }

  /**
   * Mint a 90-second one-time token for `FinaticConnect.init` in the browser.
   * Does not start a session. Never send the API key to a device.
   *
   * @example
   * ```typescript-server
   * const token = await finatic.getToken();
   * ```
   */
  async getToken(): Promise<string> {
    const data = await this.session.init();
    const token = data?.one_time_token;
    if (!token) {
      throw new Error('Failed to get one-time token from /api/v1/session/init');
    }
    return token;
  }

  /**
   * Start a session (mints a token first unless `oneTimeToken` is given). Pass the portal user id
   * (Connect `onSuccess` / `account.grant.created`) for an authenticated session. Never rejects on
   * API failures: check `result.success` and `result.authenticated`.
   */
  async startSession(params?: {
    oneTimeToken?: string;
    userId?: string;
  }): Promise<SessionStartResult> {
    let result: SessionStartResult;
    try {
      const oneTimeToken = params?.oneTimeToken ?? (await this.getToken());
      const data = await this.session.start({
        oneTimeToken,
        ...(params?.userId !== undefined ? { body: { user_id: params.userId } } : {}),
      });
      result = sessionStartResult(data);
    } catch (error) {
      return failedSessionStart(error instanceof Error ? error.message : String(error));
    }
    if (result.session_id && result.company_id) {
      this.setSessionContext(result.session_id, result.company_id);
    }
    if (result.authenticated && result.user_id) {
      this.userId = result.user_id;
    } else {
      delete this.userId;
    }
    return result;
  }

  /**
   * Redirect URL for Finatic Connect. Treat the full URL as secret. Does not open an iframe
   * (Client `openPortal` does). Options: see {@link PortalUrlParams}.
   *
   * @example
   * ```typescript-server
   * await finatic.startSession();
   * const portalUrl = await finatic.getPortalUrl({ mode: 'dark' });
   * ```
   */
  async getPortalUrl(params?: PortalUrlParams): Promise<string> {
    const sessionId = this.requireSessionId();
    const data = await this.session.portalUrl({ sessionId });
    return buildPortalUrl(data?.portal_url, params);
  }

  /** User of the current session; remembers the user id. */
  async getSessionUser(): Promise<{ user_id: string; company_id: string }> {
    const sessionId = this.requireSessionId();
    const data = await this.session.user({ sessionId });
    const resolvedUserId = typeof data?.user_id === 'string' ? data.user_id : '';
    if (resolvedUserId) {
      this.userId = resolvedUserId;
    }
    return { user_id: resolvedUserId, company_id: this.companyId || '' };
  }

  // -- realtime ---------------------------------------------------------------------

  /**
   * Realtime events over WebSocket (beta). Needs a started session: the one-time ticket route is
   * session-scoped. One shared client per instance; uses the global `WebSocket` (Node 22+) or the
   * `WebSocket` constructor you pass (for example from the `ws` package).
   */
  realtime(options: { WebSocket?: RealtimeSocketConstructor } = {}): RealtimeClient {
    this.requireSessionId();
    this.realtimeClient ??= new RealtimeClient({
      ...(options.WebSocket ? { WebSocket: options.WebSocket } : {}),
      getTicket: () => this.fetchRealtimeTicket(),
    });
    return this.realtimeClient;
  }

  private async fetchRealtimeTicket(): Promise<RealtimeTicket> {
    const data = await this.realtimeTickets.createTicket();
    const ticket = data?.ticket;
    const url = data?.url;
    if (!ticket || !url) {
      throw new FinaticApiError('Realtime ticket response is missing ticket or url', {
        traceId: null,
      });
    }
    return { ticket, url, expiresAt: data?.expires_at ?? '' };
  }

  // -- orders -----------------------------------------------------------------------

  /** Place an order (`POST /accounts/{id}/orders`). Event Contract and asset-type rules apply locally first. */
  createAccountOrder(params: CreateAccountOrderCommandParams) {
    const body = prepareEventContractOrderBody(normalizeOrderAssetTypeBody(params.body ?? {}));
    return this.orders.place({
      accountId: params.accountId,
      idempotencyKey: requireIdempotencyKey(params.idempotencyKey),
      body: body as AccountOrderCommandRequest,
    });
  }

  /** Modify an order (same body rules as {@link createAccountOrder}). */
  modifyAccountOrder(params: AccountOrderCommandParams) {
    return this.orders.modify({
      accountId: params.accountId,
      orderId: params.orderId,
      idempotencyKey: requireIdempotencyKey(params.idempotencyKey),
      body: normalizeOrderAssetTypeBody(params.body ?? {}) as AccountOrderCommandRequest,
    });
  }

  /** Cancel an order. */
  cancelAccountOrder(params: AccountOrderCommandParams) {
    return this.orders.cancel({
      accountId: params.accountId,
      orderId: params.orderId,
      idempotencyKey: requireIdempotencyKey(params.idempotencyKey),
      ...(params.broker !== undefined ? { broker: params.broker } : {}),
    });
  }

  /**
   * Broker-reported risk state. Throws {@link FeatureNotSupportedError} when the integration does
   * not provide it (never an empty or "normal" result); other failures reject with
   * {@link FinaticApiError}.
   */
  async getAccountRiskStatus(params: { accountId: string }) {
    try {
      return await this.accounts.riskStatus({ accountId: params.accountId });
    } catch (error) {
      if (error instanceof FinaticApiError && error.code === 'FEATURE_NOT_SUPPORTED') {
        const details = error.details ?? {};
        const text = (key: string): string | undefined =>
          typeof details[key] === 'string' ? (details[key] as string) : undefined;
        throw new FeatureNotSupportedError(error.message || 'Feature not supported', {
          feature: text('feature'),
          supportLevel: text('support_level'),
          notes: text('notes'),
          accountId: text('account_id') ?? params.accountId,
          traceId: error.traceId,
          error: {
            category: error.category ?? 'VALIDATION',
            code: error.code,
            message: error.message,
            ...(error.status !== undefined ? { status: error.status } : {}),
            details: error.details,
            traceId: error.traceId,
          },
        });
      }
      throw error;
    }
  }

  // -- pagination -------------------------------------------------------------------

  /** Lazy rows of ANY generated list call (see {@link paginate}). */
  paginate<Row = unknown>(
    fetchPage: Parameters<typeof paginate>[0],
    options?: PaginateOptions
  ): AsyncGenerator<Row, void, undefined> {
    return paginate<Row>(fetchPage, options);
  }

  /**
   * Iterate every row of `balances` / `positions` / `transactions` / `orders` (keyset
   * pagination). Throws if any page returns an API error.
   */
  iterateAccountResource<Row = unknown>(
    resource: string,
    params: AccountIterateParams
  ): AsyncGenerator<Row, void, undefined> {
    if (!ACCOUNT_RESOURCES.has(resource)) {
      throw new Error(`Unsupported account resource: ${resource}`);
    }
    // One typed list operation per resource (the generic account-resource route was removed from the API).
    const group = {
      balances: this.balances,
      positions: this.positions,
      transactions: this.transactions,
      orders: this.orders,
    }[resource as 'balances' | 'positions' | 'transactions' | 'orders'];
    const list = group.list.bind(group);
    return paginate<Row>(
      (cursor) =>
        list({
          accountId: params.accountId,
          ...(params.limit !== undefined ? { limit: params.limit } : {}),
          ...(cursor.pageToken !== undefined ? { pageToken: cursor.pageToken } : {}),
        }),
      {
        label: resource,
        ...(params.pageToken !== undefined ? { pageToken: params.pageToken } : {}),
      }
    );
  }

  /** Every order of an account (keyset pagination). */
  iterateOrders<Row = FDXBrokerOrder>(params: AccountIterateParams) {
    return this.iterateAccountResource<Row>('orders', params);
  }

  /** Every position of an account (keyset pagination). */
  iteratePositions<Row = FDXBrokerPosition>(params: AccountIterateParams) {
    return this.iterateAccountResource<Row>('positions', params);
  }

  /** Every balance row of an account (keyset pagination). */
  iterateBalances<Row = unknown>(params: AccountIterateParams) {
    return this.iterateAccountResource<Row>('balances', params);
  }

  /** Every transaction of an account (keyset pagination). */
  iterateTransactions<Row = unknown>(params: AccountIterateParams) {
    return this.iterateAccountResource<Row>('transactions', params);
  }

  /** Every fill of one order (offset pagination, `limit` <= 1000). */
  iterateOrderFills<Row = FDXBrokerOrderFill>(
    params: AccountOrderFillsIterateParams
  ): AsyncGenerator<Row, void, undefined> {
    return paginate<Row>(
      (cursor) =>
        this.orders.fills({
          accountId: params.accountId,
          orderId: params.orderId,
          ...(params.limit !== undefined ? { limit: params.limit } : {}),
          ...(cursor.offset !== undefined ? { offset: cursor.offset } : {}),
        }),
      {
        mode: 'offset',
        label: 'order fills',
        ...(params.offset !== undefined ? { offset: params.offset } : {}),
      }
    );
  }

  /** Every fill of an account in a date range (keyset pagination). */
  iterateAccountFills<Row = FDXBrokerOrderFill>(
    params: AccountFillsIterateParams
  ): AsyncGenerator<Row, void, undefined> {
    return paginate<Row>(
      (cursor) =>
        this.fills.list({
          accountId: params.accountId,
          ...(params.startDate !== undefined ? { startDate: params.startDate } : {}),
          ...(params.endDate !== undefined ? { endDate: params.endDate } : {}),
          ...(params.limit !== undefined ? { limit: params.limit } : {}),
          ...(cursor.pageToken !== undefined ? { pageToken: cursor.pageToken } : {}),
        }),
      {
        label: 'account fills',
        ...(params.pageToken !== undefined ? { pageToken: params.pageToken } : {}),
      }
    );
  }
}
