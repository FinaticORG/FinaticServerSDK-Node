/**
 * Hand-written v1 client (session, accounts, trading, grants, webhooks).
 *
 * This is NOT the raw OpenAPI generator output under ``src/openapi/``.
 * All versioned public API surface lives here under ``finatic.v1``.
 */

import axios, { type AxiosInstance, type AxiosRequestConfig, type AxiosResponse } from 'axios';
import { DEFAULT_RETRY_OPTIONS, retryDelay, type RetryOptions } from '../utils/retry';
import { SDK_IDENTIFIER } from '../version';

import type { SdkConfig, FinaticApiEnvironment } from '../config';
import type { AccountOrderSchemaResponse } from '../openapi/models/account-order-schema-response';
import type { FDXBrokerOrder as GeneratedFDXBrokerOrder } from '../openapi/models/fdxbroker-order';
import type { FDXBrokerOrderCommandResult as GeneratedFDXBrokerOrderCommandResult } from '../openapi/models/fdxbroker-order-command-result';
import type { FDXBrokerOrderEvent } from '../openapi/models/fdxbroker-order-event';
import type { FDXBrokerOrderFill } from '../openapi/models/fdxbroker-order-fill';
import type { FDXBrokerPosition } from '../openapi/models/fdxbroker-position';
import type { FDXOrderLeg as GeneratedFDXOrderLeg } from '../openapi/models/fdxorder-leg';
import type { SessionSyncAccountStatus as GeneratedSessionSyncAccountStatus } from '../openapi/models/session-sync-account-status';
import type { SessionSyncStatusResponse as GeneratedSessionSyncStatusResponse } from '../openapi/models/session-sync-status-response';
import {
  appendAssetTypesToURL,
  appendCapabilitiesToURL,
  appendBrokerFilterToURL,
  appendKindToURL,
  appendStageToURL,
  appendThemeToURL,
} from '../utils/url-utils';
import { generateRequestId } from '../utils/request-id';
import { extractErrorField, FinaticApiError } from '../errors';
import { paginate } from '../pagination';
import { RealtimeClient } from '../realtime/client';
import type { RealtimeSocketConstructor, RealtimeTicket } from '../realtime/types';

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

/** Broker-reported risk / trading-restriction state for an account. */
export interface AccountRiskStatus {
  accountId: string;
  supportLevel: 'supported' | 'partial';
  supportNotes: string;
  /** `unknown` until the broker has reported a state; never `normal` by default. */
  status: 'normal' | 'restricted' | 'close_only' | 'liquidating' | 'blocked' | 'unknown';
  tradingAllowed: boolean | null;
  restrictions: string[];
  brokerStatus: string | null;
  reason: string | null;
  effectiveAt: string | null;
  observedAt: string | null;
}

export interface FinaticV1Warning {
  code?: string;
  message?: string;
  details?: Record<string, unknown> | null;
}

/** Pagination metadata returned by account list endpoints. */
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

export interface FinaticV1Response<T = unknown> {
  traceId: string | null;
  data: T | null;
  /** Present on paginated list responses. */
  meta?: FinaticV1PageMeta;
  warnings: FinaticV1Warning[];
  errors: FinaticV1Error[];
}

export interface FinaticV1CallOptions {
  environment?: FinaticApiEnvironment;
}

/** Public session-account sync state with the generator's empty timestamp model corrected. */
export type SessionSyncAccountStatus = Omit<GeneratedSessionSyncAccountStatus, 'lastSyncedAt'> & {
  [key: string]: unknown;
  lastSyncedAt?: string | null;
};

/** Forward-compatible public payload returned by getSessionSyncStatus(). */
export type SessionSyncStatusResponse = Omit<GeneratedSessionSyncStatusResponse, 'accounts'> & {
  [key: string]: unknown;
  accounts: SessionSyncAccountStatus[];
};

export interface AccountScopedParams {
  accountId: string;
  limit?: number;
  /** Legacy offset pagination. Prefer `pageToken`; cannot be combined with it. */
  offset?: number;
  /** Keyset cursor: the previous response's `meta.next_page_token`. */
  pageToken?: string;
}

export interface AccountOrderParams {
  accountId: string;
  orderId: string;
}

/** Order fills are offset-paged (`meta.has_more` / `meta.next_offset`); limit <= 1000. */
export interface AccountOrderFillsParams extends AccountOrderParams {
  limit?: number;
  offset?: number;
}

/** Keyset iteration parameters for account list resources. */
export type AccountIterateParams = Omit<AccountScopedParams, 'offset' | 'pageToken'> & {
  pageToken?: string;
};

/** Order lifecycle direction published by the v1 account-order contract. */
export type FDXOrderPositionIntent =
  'BUY_TO_OPEN' | 'BUY_TO_CLOSE' | 'SELL_TO_OPEN' | 'SELL_TO_CLOSE';

/**
 * Stable account-order payload facade.
 *
 * The generator currently emits empty interfaces for OpenAPI primitive unions,
 * so this hand-written boundary preserves provider extension fields while
 * enforcing the published identifier and position-intent types.
 */
export interface AccountOrderPayload {
  [key: string]: unknown;
  finaticInstrumentId?: string | null;
  instrumentId?: string | number | null;
  positionIntent?: FDXOrderPositionIntent | null;
}

export interface AccountOrderCommandRequest {
  broker?: string | null;
  order: AccountOrderPayload;
  paperTradeConfirmed?: boolean;
}

/** Existing SDK callers may still send the provider's legacy flat order body. */
export type LegacyAccountOrderCommandBody = Record<string, unknown> & { order?: never };

export type AccountOrderCommandBody = AccountOrderCommandRequest | LegacyAccountOrderCommandBody;

/** Stable generated-order facade with the published position-intent union restored. */
export type FDXOrderLeg = Omit<GeneratedFDXOrderLeg, 'positionIntent'> & {
  positionIntent?: FDXOrderPositionIntent | null;
};

export type FDXBrokerOrder = Omit<GeneratedFDXBrokerOrder, 'legs'> & {
  legs?: FDXOrderLeg[];
};

export type FDXBrokerOrderCommandResult = Omit<GeneratedFDXBrokerOrderCommandResult, 'order'> & {
  order: FDXBrokerOrder;
};

/** Canonical write-side asset value for Event Contracts (public read enum: `EVENT_CONTRACT`). */
export const EVENT_CONTRACT_ORDER_ASSET_TYPE = 'event_contract';

/** Canonical lowercase asset types the order API accepts. This is the wire contract. */
export const ORDER_ASSET_TYPES = [
  'equity',
  'equity_option',
  'crypto',
  'future',
  'future_option',
  'forex',
  'bond',
  'cfd',
  'event_contract',
] as const;

export type OrderAssetType = (typeof ORDER_ASSET_TYPES)[number];

/**
 * Deprecated uppercase public names (`FDXAssetType` values) mapped to the canonical wire values.
 * `OPTION` maps to `equity_option`. Still accepted on input; never sent on the wire.
 */
export const ORDER_ASSET_TYPE_ALIASES: Readonly<Record<string, OrderAssetType>> = {
  EQUITY: 'equity',
  OPTION: 'equity_option',
  CRYPTO: 'crypto',
  FOREX: 'forex',
  FUTURE: 'future',
  FUTURE_OPTION: 'future_option',
  BOND: 'bond',
  CFD: 'cfd',
  EVENT_CONTRACT: 'event_contract',
};

/** Map an uppercase alias or canonical value to the canonical wire value, or `undefined`. */
export function toOrderAssetTypeWire(value: unknown): OrderAssetType | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }
  const trimmed = value.trim();
  const alias = ORDER_ASSET_TYPE_ALIASES[trimmed.toUpperCase()];
  if (alias) {
    return alias;
  }
  const lower = trimmed.toLowerCase();
  return (ORDER_ASSET_TYPES as readonly string[]).includes(lower)
    ? (lower as OrderAssetType)
    : undefined;
}

function normalizeOrderAssetTypeFields(order: Record<string, unknown>): Record<string, unknown> {
  let next: Record<string, unknown> | undefined;
  for (const key of ['assetType', 'asset_type']) {
    const wire = toOrderAssetTypeWire(order[key]);
    if (wire !== undefined && wire !== order[key]) {
      next = { ...(next ?? order), [key]: wire };
    }
  }
  return next ?? order;
}

/**
 * Rewrite a known `assetType` / `asset_type` (canonical or deprecated uppercase alias) to the
 * canonical lowercase wire value. Unrecognized values pass through unchanged; the API stays the
 * authority. Never mutates the caller's body.
 */
export function normalizeOrderAssetTypeBody(
  body: AccountOrderCommandBody
): AccountOrderCommandBody {
  const wrapped = (body as AccountOrderCommandRequest).order;
  if (wrapped && typeof wrapped === 'object') {
    const order = normalizeOrderAssetTypeFields(wrapped as Record<string, unknown>);
    return order === wrapped ? body : { ...(body as AccountOrderCommandRequest), order };
  }
  return normalizeOrderAssetTypeFields(body as Record<string, unknown>) as AccountOrderCommandBody;
}

/** Thrown before any request is sent when an Event Contract order lacks required intent. */
export class EventContractOrderValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EventContractOrderValidationError';
  }
}

function isEventContractAssetValue(value: unknown): boolean {
  return (
    typeof value === 'string' && value.trim().toLowerCase() === EVENT_CONTRACT_ORDER_ASSET_TYPE
  );
}

function prepareEventContractOrderFields(order: Record<string, unknown>): Record<string, unknown> {
  const assetKey = 'assetType' in order ? 'assetType' : 'asset_type';
  if (!isEventContractAssetValue(order[assetKey])) {
    return order;
  }
  const effectKey = 'positionEffect' in order ? 'positionEffect' : 'position_effect';
  const effect = order[effectKey];
  const normalizedEffect = typeof effect === 'string' ? effect.trim().toLowerCase() : '';
  if (normalizedEffect !== 'open' && normalizedEffect !== 'close') {
    throw new EventContractOrderValidationError(
      'Event Contract orders require positionEffect "open" or "close"; no request was sent.'
    );
  }
  return {
    ...order,
    [assetKey]: EVENT_CONTRACT_ORDER_ASSET_TYPE,
    [effectKey]: normalizedEffect,
  };
}

/**
 * Serialize Event Contract orders exactly and fail locally when lifecycle intent is missing.
 *
 * `FDXAssetType.EventContract` (`EVENT_CONTRACT`) is the public read value; the order command
 * path takes the canonical `event_contract`. Other asset types pass through unchanged, and the
 * API remains the authority for entitlement, closing-only state and provider enablement.
 */
export function prepareEventContractOrderBody(
  body: AccountOrderCommandBody
): AccountOrderCommandBody {
  const wrapped = (body as AccountOrderCommandRequest).order;
  if (wrapped && typeof wrapped === 'object') {
    const order = prepareEventContractOrderFields(wrapped as Record<string, unknown>);
    return order === wrapped ? body : { ...(body as AccountOrderCommandRequest), order };
  }
  const flat = prepareEventContractOrderFields(body as Record<string, unknown>);
  return flat as AccountOrderCommandBody;
}

export interface CreateAccountOrderCommandParams {
  accountId: string;
  body?: AccountOrderCommandBody;
  idempotencyKey: string;
}

export interface AccountOrderCommandParams extends AccountOrderParams {
  body?: AccountOrderCommandBody;
  idempotencyKey: string;
}

export interface AccountOrderSchemaParams {
  accountId: string;
  action: 'place' | 'modify' | 'cancel';
  broker?: string;
}

export interface BrokerConnectionOffboardingParams {
  userId: string;
  accountId: string;
  idempotencyKey: string;
}

export interface BrokerConnectionOffboardingResult {
  operationId: string;
  userId: string;
  accountId: string;
  state: 'accepted' | 'completed';
  action: 'company_grants_revoked' | 'connection_deletion_started';
  revokedGrantCount: number;
  idempotentReplay: boolean;
}

type QueryValue = string | number | boolean | undefined;
type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export type SessionStartStatus = 'pending' | 'authenticating' | 'active' | 'completed' | 'expired';

export interface SessionStartResult {
  success: boolean;
  session_id: string | null;
  company_id: string | null;
  error: string | null;
  status: SessionStartStatus | null;
  user_id: string | null;
  provided_user_id_rejected: boolean;
  portal_connection_management_pending: boolean;
  authenticated: boolean;
}

export interface PortalUrlParams {
  theme?: string | { preset?: string; custom?: Record<string, unknown> };
  brokers?: string[];
  kind?: 'broker' | 'exchange';
  /** @deprecated Alias of `asset_classes`. */
  asset_types?: string[];
  asset_classes?: string[];
  /** Functional capabilities (e.g. orders, read_only); distinct from asset classes. */
  capabilities?: string[];
  stage?: ('production' | 'beta' | 'alpha')[];
  email?: string;
  mode?: 'light' | 'dark';
}

function readSessionField(
  data: Record<string, unknown> | null | undefined,
  keys: string[]
): string {
  if (!data) {
    return '';
  }
  for (const key of keys) {
    const value = data[key];
    if (typeof value === 'string' && value) {
      return value;
    }
  }
  return '';
}

function readSessionBoolean(
  data: Record<string, unknown> | null | undefined,
  keys: string[]
): boolean {
  if (!data) {
    return false;
  }
  for (const key of keys) {
    const value = data[key];
    if (typeof value === 'boolean') {
      return value;
    }
  }
  return false;
}

function readSessionStatus(
  data: Record<string, unknown> | null | undefined
): SessionStartStatus | null {
  const status = readSessionField(data, ['status']);
  switch (status) {
    case 'pending':
    case 'authenticating':
    case 'active':
    case 'completed':
    case 'expired':
      return status;
    default:
      return null;
  }
}

function failedSessionStart(error: string): SessionStartResult {
  return {
    success: false,
    session_id: null,
    company_id: null,
    error,
    status: null,
    user_id: null,
    provided_user_id_rejected: false,
    portal_connection_management_pending: false,
    authenticated: false,
  };
}

/** Range query for account value history and realized P&L (YYYY-MM-DD, America/New_York). */
export interface AccountDateRangeParams {
  startDate?: string;
  endDate?: string;
}

export interface AccountsHistoryParams extends AccountDateRangeParams {
  /** Add one rollup per account or per end user. */
  groupBy?: 'account' | 'user';
}

export interface AccountsAllocationParams {
  /** Day to report (YYYY-MM-DD, America/New_York). */
  asOf?: string;
}

/** Account fills: keyset-paged by `pageToken`; `startDate` inclusive, `endDate` exclusive (ISO-8601). */
export interface AccountFillsParams {
  accountId: string;
  startDate?: string;
  endDate?: string;
  limit?: number;
  pageToken?: string;
}

export interface BatchRevokeAccountGrantsParams {
  body: { grantIds: string[]; declaredCount: number; confirmation: string };
  idempotencyKey: string;
}

export interface PublicOrderSchemaParams {
  broker: string;
  action?: 'place' | 'modify' | 'cancel';
  assetType?: string;
}

export class V1Wrapper {
  private readonly apiKey: string;
  private readonly sdkConfig: SdkConfig;
  private readonly client: AxiosInstance;
  private sessionId?: string;
  private companyId?: string;
  private csrfToken?: string;
  private userId?: string;
  private realtimeClient?: RealtimeClient;

  private readonly retryOptions: RetryOptions;

  constructor(
    apiKey: string,
    sdkConfig: SdkConfig,
    client?: AxiosInstance,
    retryOverrides?: Partial<RetryOptions>
  ) {
    this.apiKey = apiKey;
    this.sdkConfig = sdkConfig;
    const maxRetries = sdkConfig.maxRetries;
    this.retryOptions = {
      ...DEFAULT_RETRY_OPTIONS,
      ...(typeof maxRetries === 'number' && Number.isFinite(maxRetries)
        ? { maxRetries: Math.max(0, Math.floor(maxRetries)) }
        : {}),
      ...(retryOverrides ?? {}),
    };
    this.client =
      client ??
      axios.create({
        baseURL: sdkConfig.baseUrl,
        timeout: sdkConfig.timeout,
        headers: sdkConfig.headers,
      });
  }

  setSessionContext(sessionId: string, companyId: string, csrfToken: string): void {
    this.sessionId = sessionId;
    this.companyId = companyId;
    this.csrfToken = csrfToken;
  }

  /** The environment (`live` or `sandbox`) sent as `X-Finatic-Environment`. */
  environment(): FinaticApiEnvironment {
    return this.sdkConfig.apiEnvironment;
  }

  /**
   * Realtime events over WebSocket (beta). Needs a started session: the one-time ticket route is
   * session-scoped. One shared client per wrapper; uses the global `WebSocket` (Node 22+) or the
   * `WebSocket` constructor you pass (for example from the `ws` package).
   */
  realtime(options: { WebSocket?: RealtimeSocketConstructor } = {}): RealtimeClient {
    if (!this.sessionId) {
      throw new Error('Session not initialized. Call v1.startSession() first.');
    }
    this.realtimeClient ??= new RealtimeClient({
      ...(options.WebSocket ? { WebSocket: options.WebSocket } : {}),
      getTicket: async () => {
        const response = await this.createRealtimeTicket<Record<string, unknown>>();
        const failure = response.errors[0];
        if (failure) {
          throw FinaticApiError.fromV1Error(failure, response.traceId);
        }
        const data = response.data ?? {};
        const ticket = readSessionField(data, ['ticket']);
        const url = readSessionField(data, ['url']);
        if (!ticket || !url) {
          throw new FinaticApiError('Realtime ticket response is missing ticket or url', {
            traceId: response.traceId,
          });
        }
        const ticketData: RealtimeTicket = {
          ticket,
          url,
          expiresAt: readSessionField(data, ['expires_at', 'expiresAt']),
        };
        return ticketData;
      },
    });
    return this.realtimeClient;
  }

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

  async initSession(apiKeyOverride?: string): Promise<FinaticV1Response<Record<string, unknown>>> {
    return this.request<Record<string, unknown>>(
      'POST',
      '/api/v1/session/init',
      {},
      undefined,
      apiKeyOverride
    );
  }

  /**
   * Mint a 90-second one-time token for `FinaticConnect.init` in the browser.
   * Does not start a session. For redirect, call `startSession()` then `getPortalUrl()`.
   *
   * @example
   * ```typescript-server
   * const token = await finatic.v1.getToken();
   * ```
   */
  async getToken(apiKeyOverride?: string): Promise<string> {
    const response = await this.initSession(apiKeyOverride);
    if (response.errors.length > 0) {
      throw new Error(response.errors[0]?.message || 'Failed to initialize session');
    }
    const token = readSessionField(response.data, ['one_time_token', 'oneTimeToken']);
    if (!token) {
      throw new Error('Failed to get one-time token from /api/v1/session/init');
    }
    return token;
  }

  async startSession(params?: {
    oneTimeToken?: string;
    userId?: string;
  }): Promise<SessionStartResult> {
    const oneTimeToken = params?.oneTimeToken;
    const paramUserId = params?.userId;

    if (!oneTimeToken) {
      if (!this.apiKey) {
        return failedSessionStart('API key is required in the constructor.');
      }

      try {
        const token = await this.getToken();
        return await this.startSessionWithToken(token, paramUserId);
      } catch (error) {
        return failedSessionStart(error instanceof Error ? error.message : String(error));
      }
    }

    return this.startSessionWithToken(oneTimeToken, paramUserId);
  }

  private async startSessionWithToken(
    oneTimeToken: string,
    userId?: string
  ): Promise<SessionStartResult> {
    const body = userId !== undefined ? { user_id: userId } : {};
    const response = await this.request<Record<string, unknown>>('POST', '/api/v1/session/start', {
      data: body,
      headers: { 'One-Time-Token': oneTimeToken },
    });
    if (response.errors.length > 0) {
      throw new Error(response.errors[0]?.message || 'Failed to start session');
    }

    const sessionData = response.data ?? {};
    const sessionId = readSessionField(sessionData, ['session_id', 'sessionId']);
    const companyId = readSessionField(sessionData, ['company_id', 'companyId']);
    const csrfToken = readSessionField(sessionData, ['csrf_token', 'csrfToken']);
    const responseUserId = readSessionField(sessionData, ['user_id', 'userId']);
    const status = readSessionStatus(sessionData);
    const providedUserIdRejected = readSessionBoolean(sessionData, [
      'provided_user_id_rejected',
      'providedUserIdRejected',
    ]);
    const portalConnectionManagementPending = readSessionBoolean(sessionData, [
      'portal_connection_management_pending',
      'portalConnectionManagementPending',
    ]);
    const authenticated = status === 'active' && responseUserId !== '';

    if (sessionId && companyId) {
      this.setSessionContext(sessionId, companyId, csrfToken);
    }

    if (authenticated) {
      this.userId = responseUserId;
    } else {
      delete this.userId;
    }

    return {
      success: true,
      session_id: sessionId || null,
      company_id: companyId || null,
      error: null,
      status,
      user_id: responseUserId || null,
      provided_user_id_rejected: providedUserIdRejected,
      portal_connection_management_pending: portalConnectionManagementPending,
      authenticated,
    };
  }

  /**
   * Redirect URL for Finatic Connect. Does not open an iframe (Client `openPortal` does).
   *
   * @example
   * ```typescript-server
   * const session = await finatic.v1.startSession();
   * if (!session.session_id) throw new Error('Session start failed');
   * const portalUrl = await finatic.v1.getPortalUrl({ mode: 'dark' });
   * ```
   */
  async getPortalUrl(params?: PortalUrlParams): Promise<string> {
    if (!this.sessionId) {
      throw new Error('Session not initialized. Call v1.startSession() first.');
    }

    const response = await this.request<Record<string, unknown>>('GET', '/api/v1/session/portal');
    if (response.errors.length > 0) {
      throw new Error(response.errors[0]?.message || 'Failed to get portal URL');
    }

    let portalUrl = readSessionField(response.data, ['portal_url', 'portalUrl']);
    if (!portalUrl) {
      throw new Error('Invalid portal URL response: missing portal_url');
    }

    try {
      new URL(portalUrl);
    } catch {
      throw new Error(`Invalid portal URL received from API: ${portalUrl}`);
    }

    const { theme, brokers, kind, asset_types, asset_classes, capabilities, stage, email, mode } =
      params || {};
    if (theme) {
      portalUrl = appendThemeToURL(portalUrl, theme);
    }
    if (brokers) {
      portalUrl = appendBrokerFilterToURL(portalUrl, brokers);
    }
    if (kind) {
      portalUrl = appendKindToURL(portalUrl, kind);
    }
    portalUrl = appendAssetTypesToURL(portalUrl, [
      ...(asset_types ?? []),
      ...(asset_classes ?? []),
    ]);
    portalUrl = appendCapabilitiesToURL(portalUrl, capabilities);
    if (stage && stage.length > 0) {
      portalUrl = appendStageToURL(portalUrl, stage);
    }
    if (email) {
      const url = new URL(portalUrl);
      url.searchParams.set('email', email);
      portalUrl = url.toString();
    }
    if (mode) {
      const url = new URL(portalUrl);
      url.searchParams.set('mode', mode);
      portalUrl = url.toString();
    }

    return portalUrl;
  }

  /**
   * Read selected-account sync readiness for an explicit or stored session.
   *
   * This endpoint is intentionally available before an authenticated account is resolved.
   */
  getSessionSyncStatus(
    sessionId?: string,
    options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<SessionSyncStatusResponse>> {
    const resolvedSessionId = sessionId ?? this.sessionId;
    if (!resolvedSessionId) {
      throw new Error(
        'Session ID is required. Pass sessionId or initialize session context first.'
      );
    }

    return this.request<SessionSyncStatusResponse>(
      'GET',
      `/api/v1/sessions/${encodeURIComponent(resolvedSessionId)}/sync-status`,
      {},
      options
    );
  }

  async getSessionUser(): Promise<{ user_id: string; company_id: string }> {
    if (!this.sessionId) {
      throw new Error('Session not initialized. Call v1.startSession() first.');
    }

    const response = await this.request<Record<string, unknown>>(
      'GET',
      `/api/v1/session/${encodeURIComponent(this.sessionId)}/user`
    );
    if (response.errors.length > 0) {
      throw new Error(response.errors[0]?.message || 'Failed to get session user');
    }

    const data = response.data ?? {};
    const resolvedUserId = readSessionField(data, ['user_id', 'userId']);
    if (resolvedUserId) {
      this.userId = resolvedUserId;
    }

    return {
      user_id: resolvedUserId,
      company_id: this.companyId || '',
    };
  }

  /**
   * List granted financial accounts. Use `accountId` from this list for scoped reads.
   *
   * @example
   * ```typescript-server
   * const result = await finatic.v1.listAccounts();
   * if (result.data) {
   *   console.log(result.data, result.traceId);
   * }
   * ```
   */
  listAccounts<T = unknown>(
    params: { limit?: number; offset?: number; includeSyncStatus?: boolean } = {},
    options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<T>> {
    const query: Record<string, QueryValue> = {
      limit: params.limit,
      offset: params.offset,
      include_sync_status: params.includeSyncStatus,
    };
    return this.request<T>('GET', '/api/v1/accounts', { params: query }, options);
  }

  getAccount<T = unknown>(
    accountId: string,
    options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<T>> {
    return this.request<T>('GET', `/api/v1/accounts/${encodeURIComponent(accountId)}`, {}, options);
  }

  /**
   * GET /api/v1/accounts/{accountId}/risk-status
   *
   * Throws `FeatureNotSupportedError` when the integration does not provide risk
   * status (see the catalog's `capabilities.accountRiskStatus`); other errors use
   * the normal `errors` envelope.
   *
   * @example
   * ```typescript-server
   * try {
   *   const result = await finatic.v1.getAccountRiskStatus({ accountId: 'acct_123' });
   * } catch (error) {
   *   if (error instanceof FeatureNotSupportedError) console.log(error.info.notes);
   * }
   * ```
   */
  async getAccountRiskStatus(
    params: { accountId: string },
    options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<AccountRiskStatus>> {
    const response = await this.request<AccountRiskStatus>(
      'GET',
      `/api/v1/accounts/${encodeURIComponent(params.accountId)}/risk-status`,
      {},
      options
    );
    const unsupported = response.errors.find((error) => error.code === 'FEATURE_NOT_SUPPORTED');
    if (unsupported) {
      const details = (unsupported.details ?? {}) as Record<string, unknown>;
      throw new FeatureNotSupportedError(unsupported.message || 'Feature not supported', {
        feature: typeof details['feature'] === 'string' ? details['feature'] : undefined,
        supportLevel:
          typeof details['support_level'] === 'string' ? details['support_level'] : undefined,
        notes: typeof details['notes'] === 'string' ? details['notes'] : undefined,
        accountId:
          typeof details['account_id'] === 'string' ? details['account_id'] : params.accountId,
        traceId: response.traceId,
        error: unsupported,
      });
    }
    return response;
  }

  /** GET /api/v1/accounts/{accountId}/balances */
  listBalances<T = unknown>(
    params: AccountScopedParams,
    options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<T>> {
    return this.listAccountResource<T>('balances', params, options);
  }

  /**
   * GET /api/v1/accounts/{accountId}/positions
   *
   * @example
   * ```typescript-server
   * const result = await finatic.v1.listPositions({ accountId: 'acct_123' });
   * ```
   */
  listPositions<T = FDXBrokerPosition[]>(
    params: AccountScopedParams,
    options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<T>> {
    return this.listAccountResource<T>('positions', params, options);
  }

  /** GET /api/v1/accounts/{accountId}/transactions */
  listTransactions<T = unknown>(
    params: AccountScopedParams,
    options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<T>> {
    return this.listAccountResource<T>('transactions', params, options);
  }

  /** GET /api/v1/accounts/{accountId}/orders */
  listOrders<T = FDXBrokerOrder[]>(
    params: AccountScopedParams,
    options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<T>> {
    return this.listAccountResource<T>('orders', params, options);
  }

  listAccountResource<T = unknown>(
    resource: string,
    params: AccountScopedParams,
    options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<T>> {
    const query: Record<string, QueryValue> = {
      limit: params.limit,
      offset: params.offset,
      pageToken: params.pageToken,
    };
    return this.request<T>(
      'GET',
      `/api/v1/accounts/${encodeURIComponent(params.accountId)}/${encodeURIComponent(resource)}`,
      { params: query },
      options
    );
  }

  /**
   * Iterate every row of an account list resource using keyset pagination.
   * Throws if any page returns an API error.
   *
   * @example
   * ```typescript-server
   * for await (const order of finatic.v1.iterateAccountResource('orders', { accountId })) {
   *   console.log(order);
   * }
   * ```
   */
  iterateAccountResource<Row = unknown>(
    resource: string,
    params: AccountIterateParams,
    options?: FinaticV1CallOptions
  ): AsyncGenerator<Row, void, undefined> {
    return paginate<Row>(
      (cursor) =>
        this.listAccountResource<Row[]>(
          resource,
          {
            accountId: params.accountId,
            ...(params.limit !== undefined ? { limit: params.limit } : {}),
            ...(cursor.pageToken !== undefined ? { pageToken: cursor.pageToken } : {}),
          },
          options
        ),
      {
        label: resource,
        ...(params.pageToken !== undefined ? { pageToken: params.pageToken } : {}),
      }
    );
  }

  /** Iterate every order of an account (keyset pagination). */
  iterateOrders<Row = FDXBrokerOrder>(
    params: AccountIterateParams,
    options?: FinaticV1CallOptions
  ): AsyncGenerator<Row, void, undefined> {
    return this.iterateAccountResource<Row>('orders', params, options);
  }

  /** Iterate every position of an account (keyset pagination). */
  iteratePositions<Row = FDXBrokerPosition>(
    params: AccountIterateParams,
    options?: FinaticV1CallOptions
  ): AsyncGenerator<Row, void, undefined> {
    return this.iterateAccountResource<Row>('positions', params, options);
  }

  /** Iterate every balance row of an account (keyset pagination). */
  iterateBalances<Row = unknown>(
    params: AccountIterateParams,
    options?: FinaticV1CallOptions
  ): AsyncGenerator<Row, void, undefined> {
    return this.iterateAccountResource<Row>('balances', params, options);
  }

  /** Iterate every transaction of an account (keyset pagination). */
  iterateTransactions<Row = unknown>(
    params: AccountIterateParams,
    options?: FinaticV1CallOptions
  ): AsyncGenerator<Row, void, undefined> {
    return this.iterateAccountResource<Row>('transactions', params, options);
  }

  /**
   * Iterate every fill of one order. Fills are offset-paged: follows
   * `meta.next_offset` while `meta.has_more` is true. Throws on an API error.
   *
   * @example
   * ```typescript-server
   * for await (const fill of finatic.v1.iterateOrderFills({ accountId, orderId })) {
   *   console.log(fill);
   * }
   * ```
   */
  iterateOrderFills<Row = FDXBrokerOrderFill>(
    params: AccountOrderFillsParams,
    options?: FinaticV1CallOptions
  ): AsyncGenerator<Row, void, undefined> {
    return paginate<Row>(
      (cursor) =>
        this.getAccountOrderFills<Row[]>(
          {
            accountId: params.accountId,
            orderId: params.orderId,
            ...(params.limit !== undefined ? { limit: params.limit } : {}),
            ...(cursor.offset !== undefined ? { offset: cursor.offset } : {}),
          },
          options
        ),
      {
        mode: 'offset',
        label: 'order fills',
        ...(params.offset !== undefined ? { offset: params.offset } : {}),
      }
    );
  }

  getAccountOrder<T = FDXBrokerOrder>(
    params: AccountOrderParams,
    options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<T>> {
    return this.accountOrderResource<T>(params, '', options);
  }

  /** GET .../orders/{orderId}/fills (offset-paged; see iterateOrderFills). */
  getAccountOrderFills<T = FDXBrokerOrderFill[]>(
    params: AccountOrderFillsParams,
    options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<T>> {
    return this.accountOrderResource<T>(params, '/fills', options, {
      limit: params.limit,
      offset: params.offset,
    });
  }

  /**
   * GET /api/v1/accounts/history: value over time of every readable account, per currency.
   *
   * @example
   * ```typescript-server
   * const history = await finatic.v1.getAccountsValueHistory({ startDate: '2026-01-01' });
   * ```
   */
  getAccountsValueHistory<T = unknown>(
    params: AccountsHistoryParams = {},
    options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<T>> {
    return this.request<T>(
      'GET',
      '/api/v1/accounts/history',
      { params: { startDate: params.startDate, endDate: params.endDate, groupBy: params.groupBy } },
      options
    );
  }

  /** GET /api/v1/accounts/{accountId}/history: value over time of one account. */
  getAccountValueHistory<T = unknown>(
    params: { accountId: string } & AccountDateRangeParams,
    options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<T>> {
    return this.request<T>(
      'GET',
      `/api/v1/accounts/${encodeURIComponent(params.accountId)}/history`,
      { params: { startDate: params.startDate, endDate: params.endDate } },
      options
    );
  }

  /** GET /api/v1/accounts/allocation: allocation and concentration of every readable account. */
  getAccountsAllocation<T = unknown>(
    params: AccountsAllocationParams = {},
    options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<T>> {
    return this.request<T>(
      'GET',
      '/api/v1/accounts/allocation',
      { params: { asOf: params.asOf } },
      options
    );
  }

  /** GET /api/v1/accounts/{accountId}/allocation */
  getAccountAllocation<T = unknown>(
    params: { accountId: string } & AccountsAllocationParams,
    options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<T>> {
    return this.request<T>(
      'GET',
      `/api/v1/accounts/${encodeURIComponent(params.accountId)}/allocation`,
      { params: { asOf: params.asOf } },
      options
    );
  }

  /** GET /api/v1/accounts/realized-pnl: FIFO realized P&L and trade statistics of every readable account. */
  getAccountsRealizedPnl<T = unknown>(
    params: AccountDateRangeParams = {},
    options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<T>> {
    return this.request<T>(
      'GET',
      '/api/v1/accounts/realized-pnl',
      { params: { startDate: params.startDate, endDate: params.endDate } },
      options
    );
  }

  /** GET /api/v1/accounts/{accountId}/realized-pnl */
  getAccountRealizedPnl<T = unknown>(
    params: { accountId: string } & AccountDateRangeParams,
    options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<T>> {
    return this.request<T>(
      'GET',
      `/api/v1/accounts/${encodeURIComponent(params.accountId)}/realized-pnl`,
      { params: { startDate: params.startDate, endDate: params.endDate } },
      options
    );
  }

  /**
   * GET /api/v1/accounts/{accountId}/fills: every execution on the account, newest first
   * (see iterateAccountFills to walk all pages).
   */
  listAccountFills<T = FDXBrokerOrderFill[]>(
    params: AccountFillsParams,
    options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<T>> {
    return this.request<T>(
      'GET',
      `/api/v1/accounts/${encodeURIComponent(params.accountId)}/fills`,
      {
        params: {
          startDate: params.startDate,
          endDate: params.endDate,
          limit: params.limit,
          pageToken: params.pageToken,
        },
      },
      options
    );
  }

  /**
   * Iterate every fill of an account using keyset pagination. Throws on an API error.
   *
   * @example
   * ```typescript-server
   * for await (const fill of finatic.v1.iterateAccountFills({ accountId })) {
   *   console.log(fill);
   * }
   * ```
   */
  iterateAccountFills<Row = FDXBrokerOrderFill>(
    params: AccountFillsParams,
    options?: FinaticV1CallOptions
  ): AsyncGenerator<Row, void, undefined> {
    return paginate<Row>(
      (cursor) =>
        this.listAccountFills<Row[]>(
          { ...params, ...(cursor.pageToken !== undefined ? { pageToken: cursor.pageToken } : {}) },
          options
        ),
      {
        label: 'account fills',
        ...(params.pageToken !== undefined ? { pageToken: params.pageToken } : {}),
      }
    );
  }

  /** POST /api/v1/account-grants/batch-revoke: revoke several grants at once (confirmation required). */
  batchRevokeAccountGrants<T = unknown>(
    params: BatchRevokeAccountGrantsParams,
    options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<T>> {
    return this.request<T>(
      'POST',
      '/api/v1/account-grants/batch-revoke',
      {
        data: params.body,
        idempotencyKey: this.requireIdempotencyKey(params.idempotencyKey),
      },
      options
    );
  }

  /** GET /api/v1/integrations: public integration catalog. */
  listIntegrations<T = unknown>(
    params: { environment?: 'live' | 'sandbox' } = {},
    options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<T>> {
    return this.request<T>(
      'GET',
      '/api/v1/integrations',
      { params: { environment: params.environment } },
      options
    );
  }

  /** GET /api/v1/integrations/{broker}/order-schema: broker order schema from the public catalog. */
  getPublicOrderSchema<T = unknown>(
    params: PublicOrderSchemaParams,
    options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<T>> {
    return this.request<T>(
      'GET',
      `/api/v1/integrations/${encodeURIComponent(params.broker)}/order-schema`,
      { params: { action: params.action, assetType: params.assetType } },
      options
    );
  }

  /** POST /api/v1/users/{userId}/offboarding: remove a user's data from the company (idempotent). */
  offboardUser<T = unknown>(
    params: { userId: string; idempotencyKey: string },
    options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<T>> {
    return this.request<T>(
      'POST',
      `/api/v1/users/${encodeURIComponent(params.userId)}/offboarding`,
      { idempotencyKey: this.requireIdempotencyKey(params.idempotencyKey) },
      options
    );
  }

  /** POST /api/v1/realtime/ticket: one-time WebSocket ticket for the current session (valid 30 seconds). */
  createRealtimeTicket<T = unknown>(options?: FinaticV1CallOptions): Promise<FinaticV1Response<T>> {
    return this.request<T>('POST', '/api/v1/realtime/ticket', {}, options);
  }

  /** PUT /api/v1/company/mt-ingest-host: request a custom MetaTrader ingest hostname (enterprise; live company key). */
  setMtIngestHost<T = unknown>(
    params: { hostname: string },
    options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<T>> {
    return this.request<T>(
      'PUT',
      '/api/v1/company/mt-ingest-host',
      { data: { hostname: params.hostname } },
      options
    );
  }

  /** DELETE /api/v1/company/mt-ingest-host: fall back to the shared ingress. */
  removeMtIngestHost<T = unknown>(options?: FinaticV1CallOptions): Promise<FinaticV1Response<T>> {
    return this.request<T>('DELETE', '/api/v1/company/mt-ingest-host', {}, options);
  }

  /** GET /api/v1/company/mt-ingest-host/status: lifecycle status and the exact DNS records to create. */
  getMtIngestHostStatus<T = unknown>(
    options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<T>> {
    return this.request<T>('GET', '/api/v1/company/mt-ingest-host/status', {}, options);
  }

  /** POST /api/v1/company/mt-ingest-host/verify: schedule a DNS/TLS check now (throttled server-side). */
  verifyMtIngestHost<T = unknown>(options?: FinaticV1CallOptions): Promise<FinaticV1Response<T>> {
    return this.request<T>('POST', '/api/v1/company/mt-ingest-host/verify', {}, options);
  }

  getAccountOrderEvents<T = FDXBrokerOrderEvent[]>(
    params: AccountOrderParams,
    options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<T>> {
    return this.accountOrderResource<T>(params, '/events', options);
  }

  getAccountOrderSchema<T = AccountOrderSchemaResponse>(
    params: AccountOrderSchemaParams,
    options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<T>> {
    return this.request<T>(
      'GET',
      `/api/v1/accounts/${encodeURIComponent(params.accountId)}/order-schemas`,
      {
        params: {
          action: params.action,
          broker: params.broker,
        },
      },
      options
    );
  }

  createAccountOrder<T = FDXBrokerOrderCommandResult>(
    params: CreateAccountOrderCommandParams,
    options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<T>> {
    const data = prepareEventContractOrderBody(normalizeOrderAssetTypeBody(params.body ?? {}));
    return this.request<T>(
      'POST',
      `/api/v1/accounts/${encodeURIComponent(params.accountId)}/orders`,
      {
        data,
        idempotencyKey: this.requireIdempotencyKey(params.idempotencyKey),
      },
      options
    );
  }

  modifyAccountOrder<T = FDXBrokerOrderCommandResult>(
    params: AccountOrderCommandParams,
    options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<T>> {
    return this.request<T>(
      'PATCH',
      `/api/v1/accounts/${encodeURIComponent(params.accountId)}/orders/${encodeURIComponent(
        params.orderId
      )}`,
      {
        data: normalizeOrderAssetTypeBody(params.body ?? {}),
        idempotencyKey: this.requireIdempotencyKey(params.idempotencyKey),
      },
      options
    );
  }

  cancelAccountOrder<T = FDXBrokerOrderCommandResult>(
    params: AccountOrderCommandParams,
    options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<T>> {
    return this.request<T>(
      'DELETE',
      `/api/v1/accounts/${encodeURIComponent(params.accountId)}/orders/${encodeURIComponent(
        params.orderId
      )}`,
      { idempotencyKey: this.requireIdempotencyKey(params.idempotencyKey) },
      options
    );
  }

  listAccountGrants<T = unknown>(options?: FinaticV1CallOptions): Promise<FinaticV1Response<T>> {
    return this.request<T>('GET', '/api/v1/account-grants', {}, options);
  }

  getAccountGrant<T = unknown>(
    grantId: string,
    options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<T>> {
    return this.request<T>(
      'GET',
      `/api/v1/account-grants/${encodeURIComponent(grantId)}`,
      {},
      options
    );
  }

  updateAccountGrant<T = unknown>(
    grantId: string,
    body: unknown,
    options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<T>> {
    return this.request<T>(
      'PATCH',
      `/api/v1/account-grants/${encodeURIComponent(grantId)}`,
      { data: body },
      options
    );
  }

  revokeAccountGrant<T = unknown>(
    grantId: string,
    options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<T>> {
    return this.request<T>(
      'POST',
      `/api/v1/account-grants/${encodeURIComponent(grantId)}/revoke`,
      {},
      options
    );
  }

  offboardBrokerConnection<T = BrokerConnectionOffboardingResult>(
    params: BrokerConnectionOffboardingParams,
    options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<T>> {
    return this.request<T>(
      'POST',
      `/api/v1/users/${encodeURIComponent(params.userId)}/broker-connections/offboarding`,
      {
        data: { accountId: params.accountId },
        idempotencyKey: this.requireIdempotencyKey(params.idempotencyKey),
      },
      options
    );
  }

  getWebhookCatalog<T = unknown>(options?: FinaticV1CallOptions): Promise<FinaticV1Response<T>> {
    return this.request<T>('GET', '/api/v1/webhooks/catalog', {}, options);
  }

  getWebhookPayloadSchema<T = unknown>(
    options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<T>> {
    return this.request<T>('GET', '/api/v1/webhooks/payload-schema', {}, options);
  }

  listWebhookSubscriptions<T = unknown>(
    options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<T>> {
    return this.request<T>('GET', '/api/v1/webhooks/subscriptions', {}, options);
  }

  createWebhookSubscription<T = unknown>(
    body: unknown,
    options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<T>> {
    return this.request<T>('POST', '/api/v1/webhooks/subscriptions', { data: body }, options);
  }

  updateWebhookSubscription<T = unknown>(
    subscriptionId: string,
    body: unknown,
    options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<T>> {
    return this.request<T>(
      'PATCH',
      `/api/v1/webhooks/subscriptions/${encodeURIComponent(subscriptionId)}`,
      { data: body },
      options
    );
  }

  revokeWebhookSubscription<T = unknown>(
    subscriptionId: string,
    options?: FinaticV1CallOptions
  ): Promise<FinaticV1Response<T>> {
    return this.request<T>(
      'POST',
      `/api/v1/webhooks/subscriptions/${encodeURIComponent(subscriptionId)}/revoke`,
      {},
      options
    );
  }

  private accountOrderResource<T>(
    params: AccountOrderParams,
    suffix: string,
    options?: FinaticV1CallOptions,
    query?: Record<string, QueryValue>
  ): Promise<FinaticV1Response<T>> {
    return this.request<T>(
      'GET',
      `/api/v1/accounts/${encodeURIComponent(params.accountId)}/orders/${encodeURIComponent(
        params.orderId
      )}${suffix}`,
      query ? { params: query } : {},
      options
    );
  }

  private async request<T>(
    method: HttpMethod,
    url: string,
    request: {
      data?: unknown;
      params?: Record<string, QueryValue>;
      headers?: Record<string, string>;
      idempotencyKey?: string;
    } = {},
    options?: FinaticV1CallOptions,
    apiKeyOverride?: string
  ): Promise<FinaticV1Response<T>> {
    const headers: Record<string, string> = {
      'X-Finatic-SDK': SDK_IDENTIFIER,
      'x-api-key': apiKeyOverride ?? this.apiKey,
      'x-request-id': generateRequestId(),
      'X-Finatic-Environment': options?.environment ?? this.sdkConfig.apiEnvironment,
      ...(this.sessionId ? { 'x-session-id': this.sessionId } : {}),
      ...(this.companyId ? { 'x-company-id': this.companyId } : {}),
      ...(this.csrfToken ? { 'x-csrf-token': this.csrfToken } : {}),
      ...(request.idempotencyKey ? { 'Idempotency-Key': request.idempotencyKey } : {}),
      ...(request.headers ?? {}),
    };
    const config: AxiosRequestConfig = {
      method,
      url,
      headers,
      params: this.cleanParams(request.params),
      data: request.data,
    };
    for (let attempt = 0; ; attempt += 1) {
      try {
        const response: AxiosResponse<unknown> = await this.client.request(config);
        return this.normalizeResponse<T>(response.data);
      } catch (error) {
        const delay = this.retryDelayFor(error, attempt, method, headers);
        if (delay !== null) {
          await this.retryOptions.sleep(delay);
          continue;
        }
        if (axios.isAxiosError(error) && error.response) {
          return this.normalizeErrorResponse<T>(
            error.response.data,
            error.response.status,
            error.response.headers
          );
        }
        throw error;
      }
    }
  }

  /** Backoff before retrying `error`, or null when the request must not be retried. */
  private retryDelayFor(
    error: unknown,
    attempt: number,
    method: HttpMethod,
    headers: Record<string, string>
  ): number | null {
    if (!axios.isAxiosError(error) || error.code === 'ERR_CANCELED') {
      return null;
    }
    return retryDelay(
      attempt,
      method,
      headers,
      error.response?.status,
      error.response?.headers,
      this.retryOptions
    );
  }

  private normalizeResponse<T>(payload: unknown): FinaticV1Response<T> {
    if (payload && typeof payload === 'object') {
      const record = payload as Record<string, unknown>;
      if ('traceId' in record || 'data' in record || 'warnings' in record || 'errors' in record) {
        const traceId = typeof record['traceId'] === 'string' ? record['traceId'] : null;
        return {
          traceId,
          data: (record['data'] as T | undefined) ?? null,
          ...this.pageMeta(record['meta']),
          warnings: this.normalizeWarnings(record['warnings']),
          errors: this.normalizeErrors(record['errors'], undefined, record, traceId),
        };
      }

      const success = record['success'];
      const successData =
        success && typeof success === 'object'
          ? (success as Record<string, unknown>)['data']
          : undefined;
      const envelopeTraceId = typeof record['trace_id'] === 'string' ? record['trace_id'] : null;
      return {
        traceId: envelopeTraceId,
        data: (successData as T | undefined) ?? null,
        ...this.pageMeta(
          success && typeof success === 'object'
            ? (success as Record<string, unknown>)['meta']
            : undefined
        ),
        warnings: this.normalizeWarnings(record['warnings'] ?? record['warning']),
        errors: this.normalizeErrors(
          record['errors'] ?? record['error'],
          undefined,
          record,
          envelopeTraceId
        ),
      };
    }

    return {
      traceId: null,
      data: (payload as T | undefined) ?? null,
      warnings: [],
      errors: [],
    };
  }

  private normalizeErrorResponse<T>(
    payload: unknown,
    status: number,
    headers: unknown
  ): FinaticV1Response<T> {
    if (payload && typeof payload === 'object') {
      const record = payload as Record<string, unknown>;
      const errorPayload = record['errors'] ?? record['error'];
      const detail = record['detail'];
      const message =
        record['message'] ??
        (typeof detail === 'string' ? detail : undefined) ??
        record['title'] ??
        `HTTP ${status}`;
      const traceId =
        this.traceId(record, headers) ??
        (typeof record['trace_id'] === 'string' ? record['trace_id'] : null);
      return {
        traceId,
        data: null,
        warnings: this.normalizeWarnings(record['warnings'] ?? record['warning']),
        errors:
          errorPayload === undefined
            ? [this.normalizeError({ message }, status, record, traceId)]
            : this.normalizeErrors(errorPayload, status, record, traceId),
      };
    }

    const traceId = this.traceId(null, headers);
    return {
      traceId,
      data: null,
      warnings: [],
      errors: [
        this.normalizeError(
          { message: String(payload || `HTTP ${status}`) },
          status,
          undefined,
          traceId
        ),
      ],
    };
  }

  private requireIdempotencyKey(value: string): string {
    if (!value || value.trim().length === 0) {
      throw new Error('idempotencyKey is required for account order commands');
    }
    return value;
  }

  private normalizeWarnings(value: unknown): FinaticV1Warning[] {
    if (!Array.isArray(value)) {
      return [];
    }
    return value
      .filter((warning): warning is Record<string, unknown> => {
        return Boolean(warning && typeof warning === 'object');
      })
      .map((warning) => ({
        ...(typeof warning['code'] === 'string' ? { code: warning['code'] } : {}),
        ...(typeof warning['message'] === 'string' ? { message: warning['message'] } : {}),
        ...(warning['details'] && typeof warning['details'] === 'object'
          ? { details: warning['details'] as Record<string, unknown> }
          : {}),
      }));
  }

  private normalizeErrors(
    value: unknown,
    status?: number,
    envelope?: Record<string, unknown>,
    traceId?: string | null
  ): FinaticV1Error[] {
    const rawErrors = Array.isArray(value) ? value : value ? [value] : [];
    return rawErrors
      .filter((error): error is Record<string, unknown> => {
        return Boolean(error && typeof error === 'object');
      })
      .map((error) => this.normalizeError(error, status, envelope, traceId));
  }

  private normalizeError(
    error: Record<string, unknown>,
    status?: number,
    envelope?: Record<string, unknown>,
    traceId?: string | null
  ): FinaticV1Error {
    const category = this.normalizeErrorCategory(error['category'], error['code'], status, error);
    const code =
      typeof error['code'] === 'string' && error['code'].trim().length > 0
        ? error['code']
        : category;
    const errorStatus =
      status ?? (typeof error['status'] === 'number' ? error['status'] : undefined);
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

  private normalizeErrorCategory(
    value: unknown,
    code: unknown,
    status?: number,
    error?: Record<string, unknown>
  ): FinaticV1ErrorCategory {
    if (this.isErrorCategory(value)) {
      return value;
    }

    const rawCode = typeof code === 'string' ? code : undefined;
    if (this.isErrorCategory(rawCode)) {
      return rawCode;
    }
    if (
      rawCode === 'AUTH_ERROR' ||
      rawCode === 'ACCESS_DENIED' ||
      rawCode === 'VALIDATION_ERROR' ||
      rawCode === 'SESSION_NOT_FOUND' ||
      rawCode === 'ACCOUNT_NOT_FOUND'
    ) {
      return {
        AUTH_ERROR: 'AUTHENTICATION',
        ACCESS_DENIED: 'AUTHORIZATION',
        VALIDATION_ERROR: 'VALIDATION',
        SESSION_NOT_FOUND: 'NOT_FOUND',
        ACCOUNT_NOT_FOUND: 'NOT_FOUND',
      }[rawCode] as FinaticV1ErrorCategory;
    }
    const message = typeof error?.['message'] === 'string' ? error['message'].toLowerCase() : '';
    if (message.includes('reauth') || message.includes('re-authoriz')) {
      return 'REAUTH_REQUIRED';
    }
    if (message.includes('provider') || message.includes('broker')) {
      return 'PROVIDER_ERROR';
    }
    if (status === 401) {
      return 'AUTHENTICATION';
    }
    if (status === 403) {
      return 'AUTHORIZATION';
    }
    if (status === 404) {
      return 'NOT_FOUND';
    }
    if (status === 409) {
      return 'CONFLICT';
    }
    if (status === 422) {
      return 'VALIDATION';
    }
    if (status === 429) {
      return 'RATE_LIMITED';
    }
    return 'INTERNAL';
  }

  private isErrorCategory(value: unknown): value is FinaticV1ErrorCategory {
    return (
      value === 'AUTHENTICATION' ||
      value === 'AUTHORIZATION' ||
      value === 'VALIDATION' ||
      value === 'RATE_LIMITED' ||
      value === 'REAUTH_REQUIRED' ||
      value === 'PROVIDER_ERROR' ||
      value === 'CONFLICT' ||
      value === 'NOT_FOUND' ||
      value === 'INTERNAL'
    );
  }

  private traceId(payload: Record<string, unknown> | null, headers: unknown): string | null {
    if (payload && typeof payload['traceId'] === 'string') {
      return payload['traceId'];
    }
    if (headers && typeof headers === 'object') {
      const headerRecord = headers as Record<string, unknown>;
      for (const name of ['x-trace-id', 'X-Trace-ID', 'x-request-id', 'X-Request-ID']) {
        const value = headerRecord[name];
        if (typeof value === 'string') {
          return value;
        }
      }
    }
    return null;
  }

  private pageMeta(meta: unknown): { meta?: FinaticV1PageMeta } {
    return meta && typeof meta === 'object' && !Array.isArray(meta)
      ? { meta: meta as FinaticV1PageMeta }
      : {};
  }

  private cleanParams(params?: Record<string, QueryValue>): Record<string, QueryValue> | undefined {
    if (!params) {
      return undefined;
    }
    const cleaned: Record<string, QueryValue> = {};
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined) {
        cleaned[key] = value;
      }
    }
    return Object.keys(cleaned).length > 0 ? cleaned : undefined;
  }
}
