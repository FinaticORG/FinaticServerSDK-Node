import { FeatureNotSupportedError, FinaticApiError } from '../../src';
import { clientFor, fail, ok } from '../helpers/fake-http';

describe('request headers', () => {
  it('sends environment, API key and, after a session starts, the session id', async () => {
    const { finatic, requests } = clientFor([
      { data: ok({ one_time_token: 'tok' }) },
      {
        data: ok({ session_id: 'sess_1', company_id: 'co_1', status: 'authenticating' }),
      },
      { data: ok([]) },
    ]);
    await finatic.startSession();
    await finatic.accountsApi.listAccounts();
    expect(requests[0]?.headers['x-session-id']).toBeUndefined();
    expect(requests[2]?.headers).toMatchObject({
      'x-api-key': 'fntc_key',
      'x-finatic-environment': 'sandbox',
      'x-session-id': 'sess_1',
    });
  });

  it('lets a per-call environment override the client default', async () => {
    const { finatic, requests } = clientFor({ data: ok([]) });
    await finatic.accountsApi.listAccounts({ xFinaticEnvironment: 'live' });
    expect(requests[0]?.headers['x-finatic-environment']).toBe('live');
  });

  it('reuses a session started elsewhere', async () => {
    const { finatic, requests } = clientFor({ data: ok([]) });
    finatic.setSessionContext('stored/session', 'co');
    await finatic.sessionsApi.getSessionSyncStatus({ sessionId: 'stored/session' });
    expect(finatic.getSessionId()).toBe('stored/session');
    expect(requests[0]?.path).toBe('/api/v1/sessions/stored%2Fsession/sync-status');
    expect(requests[0]?.headers['x-session-id']).toBe('stored/session');
  });
});

describe('session start results', () => {
  const active = {
    session_id: 'session_123',
    company_id: 'company_123',
    status: 'active',
    user_id: 'server_user_123',
    provided_user_id_rejected: false,
    portal_connection_management_pending: false,
  };

  it('returns and stores the server-authoritative identity for an active session', async () => {
    const { finatic, requests } = clientFor({ data: ok(active) });
    const result = await finatic.startSession({ oneTimeToken: 'token_123', userId: 'caller_user' });
    expect(result).toEqual({
      success: true,
      session_id: 'session_123',
      company_id: 'company_123',
      error: null,
      status: 'active',
      user_id: 'server_user_123',
      provided_user_id_rejected: false,
      portal_connection_management_pending: false,
      authenticated: true,
    });
    expect(finatic.getUserId()).toBe('server_user_123');
    expect(finatic.isAuthed()).toBe(true);
    expect(finatic.getCompanyId()).toBe('company_123');
    expect(requests[0]).toMatchObject({
      method: 'POST',
      path: '/api/v1/session/start',
      body: { user_id: 'caller_user' },
    });
    expect(requests[0]?.headers['one-time-token']).toBe('token_123');
  });

  it.each(['valid-looking-user-id', 'not-a-uuid'])(
    'fails closed when the server rejects caller identity %s',
    async (callerUserId) => {
      const { finatic } = clientFor({
        data: ok({
          session_id: 'session_rejected',
          company_id: 'company_123',
          status: 'authenticating',
          user_id: null,
          provided_user_id_rejected: true,
        }),
      });
      const result = await finatic.startSession({ oneTimeToken: 't', userId: callerUserId });
      expect(result).toMatchObject({
        success: true,
        status: 'authenticating',
        user_id: null,
        provided_user_id_rejected: true,
        authenticated: false,
      });
      expect(finatic.getUserId()).toBeUndefined();
      expect(finatic.isAuthed()).toBe(false);
    }
  );

  it('mints a token first when none is supplied and invents no identity', async () => {
    const { finatic, requests } = clientFor([
      { data: ok({ one_time_token: 'minted_token' }) },
      {
        data: ok({
          session_id: 'session_portal',
          company_id: 'company_123',
          status: 'authenticating',
          user_id: null,
          portal_connection_management_pending: true,
        }),
      },
    ]);
    const result = await finatic.startSession();
    expect(result).toMatchObject({
      success: true,
      session_id: 'session_portal',
      user_id: null,
      portal_connection_management_pending: true,
      authenticated: false,
    });
    expect(requests.map((r) => r.path)).toEqual(['/api/v1/session/init', '/api/v1/session/start']);
    expect(requests[1]?.headers['one-time-token']).toBe('minted_token');
  });

  it('clears identity from an earlier authenticated session when a later start is userless', async () => {
    const { finatic } = clientFor([
      { data: ok(active) },
      {
        data: ok({
          session_id: 'session_rejected',
          company_id: 'company_123',
          status: 'authenticating',
          user_id: null,
          provided_user_id_rejected: true,
        }),
      },
    ]);
    await finatic.startSession({ oneTimeToken: 't1', userId: 'server_user_123' });
    expect(finatic.getUserId()).toBe('server_user_123');
    const rejected = await finatic.startSession({ oneTimeToken: 't2', userId: 'rejected_user' });
    expect(rejected.authenticated).toBe(false);
    expect(finatic.getUserId()).toBeUndefined();
  });

  it('accepts only contract-valid status and boolean values', async () => {
    const { finatic } = clientFor({
      data: ok({
        session_id: 'session_unknown',
        company_id: 'company_123',
        status: 'ACTIVE',
        user_id: 'server_user_123',
        provided_user_id_rejected: 'true',
        portal_connection_management_pending: 1,
      }),
    });
    const result = await finatic.startSession({ oneTimeToken: 't' });
    expect(result).toMatchObject({
      status: null,
      provided_user_id_rejected: false,
      portal_connection_management_pending: false,
      authenticated: false,
    });
    expect(finatic.isAuthed()).toBe(false);
  });

  it.each(['pending', 'authenticating', 'completed', 'expired', 'unknown'])(
    'does not retain a server identity for unauthenticated status %s',
    async (status) => {
      const { finatic } = clientFor({
        data: ok({ session_id: 's', company_id: 'c', status, user_id: 'server_user_123' }),
      });
      const result = await finatic.startSession({ oneTimeToken: 't' });
      expect(result.authenticated).toBe(false);
      expect(finatic.getUserId()).toBeUndefined();
    }
  );

  it('returns a failed result (never rejects) for API failures, with or without a supplied token', async () => {
    const failed = {
      success: false,
      session_id: null,
      company_id: null,
      error: 'token rejected',
      status: null,
      user_id: null,
      provided_user_id_rejected: false,
      portal_connection_management_pending: false,
      authenticated: false,
    };
    const direct = clientFor({ status: 401, data: fail('AUTHENTICATION', 'token rejected') });
    await expect(direct.finatic.startSession({ oneTimeToken: 'bad' })).resolves.toEqual(failed);
    const automatic = clientFor({ data: fail('AUTHENTICATION', 'token rejected') });
    await expect(automatic.finatic.startSession()).resolves.toEqual(failed);
  });
});

describe('portal URL', () => {
  it('requires a started session', async () => {
    const { finatic, requests } = clientFor([]);
    await expect(finatic.getPortalUrl()).rejects.toThrow(/startSession/);
    expect(requests).toHaveLength(0);
  });

  it('fetches the session portal URL and applies the Connect options', async () => {
    const { finatic, requests } = clientFor({
      data: ok({ portal_url: 'https://portal.finatic.dev/connect?s=abc' }),
    });
    finatic.setSessionContext('sess_9', 'co');
    const url = new URL(
      await finatic.getPortalUrl({
        mode: 'dark',
        email: 'a@b.co',
        kind: 'broker',
        asset_types: ['equity'],
        asset_classes: ['crypto'],
        capabilities: ['orders'],
        stage: ['production'],
      })
    );
    expect(requests[0]?.path).toBe('/api/v1/session/portal');
    expect(requests[0]?.headers['x-session-id']).toBe('sess_9');
    expect(url.searchParams.get('s')).toBe('abc');
    expect(url.searchParams.get('mode')).toBe('dark');
    expect(url.searchParams.get('email')).toBe('a@b.co');
    expect(url.searchParams.get('type')).toBe('broker');
    expect(url.searchParams.get('asset_classes')).toBeTruthy();
  });

  it('rejects a missing or malformed portal_url', async () => {
    const missing = clientFor({ data: ok({}) });
    missing.finatic.setSessionContext('s', 'c');
    await expect(missing.finatic.getPortalUrl()).rejects.toThrow(/missing portal_url/);
    const bad = clientFor({ data: ok({ portal_url: 'not a url' }) });
    bad.finatic.setSessionContext('s', 'c');
    await expect(bad.finatic.getPortalUrl()).rejects.toThrow(/Invalid portal URL/);
  });
});

describe('account risk status', () => {
  it('returns the broker-reported state', async () => {
    const { finatic, requests } = clientFor({
      data: ok({ accountId: 'acct_1', status: 'blocked', tradingAllowed: false }),
    });
    const response = await finatic.getAccountRiskStatus({ accountId: 'acct_1' });
    expect(response.data.success?.data).toMatchObject({ status: 'blocked' });
    expect(requests[0]).toMatchObject({ method: 'GET', path: '/api/v1/accounts/acct_1/risk-status' });
  });

  it('throws a typed error when the integration does not support it', async () => {
    const { finatic } = clientFor({
      status: 422,
      data: fail('FEATURE_NOT_SUPPORTED', 'Account risk status is not supported for this integration.', {
        details: {
          feature: 'account_risk_status',
          account_id: 'acct_1',
          support_level: 'not_supported',
          notes: 'Not provided by this integration.',
        },
      }),
    });
    const failure = finatic.getAccountRiskStatus({ accountId: 'acct_1' });
    await expect(failure).rejects.toBeInstanceOf(FeatureNotSupportedError);
    await expect(failure).rejects.toMatchObject({
      code: 'FEATURE_NOT_SUPPORTED',
      info: {
        feature: 'account_risk_status',
        supportLevel: 'not_supported',
        notes: 'Not provided by this integration.',
        accountId: 'acct_1',
      },
    });
  });

  it('rejects with FinaticApiError for other failures', async () => {
    const { finatic } = clientFor({ status: 404, data: fail('ACCOUNT_NOT_FOUND', 'nope') });
    await expect(finatic.getAccountRiskStatus({ accountId: 'acct_1' })).rejects.toBeInstanceOf(
      FinaticApiError
    );
  });
});

describe('generated operations through the shared transport', () => {
  it('reaches analytics and holdings (previously missing in Node)', async () => {
    const { finatic, requests } = clientFor([{}, {}, {}, {}, {}]);
    await finatic.accountsApi.getAccountBehaviorAnalytics({ accountId: 'a' });
    await finatic.accountsApi.getAccountRiskAdjustedAnalytics({ accountId: 'a' });
    await finatic.accountsApi.getAccountConcentrationAnalytics({ accountId: 'a' });
    await finatic.accountsApi.listAccountHoldings({ accountId: 'a' });
    await finatic.accountsApi.listAccountHoldingsChanges({ accountId: 'a', from: '2026-01-01' });
    expect(requests.map((r) => r.path)).toEqual([
      '/api/v1/accounts/a/analytics/behavior',
      '/api/v1/accounts/a/analytics/risk-adjusted',
      '/api/v1/accounts/a/analytics/concentration',
      '/api/v1/accounts/a/holdings',
      '/api/v1/accounts/a/holdings/changes',
    ]);
  });

  it('covers grants, webhooks and offboarding routes', async () => {
    const { finatic, requests } = clientFor(Array.from({ length: 5 }, () => ({})));
    await finatic.accountGrantsApi.listAccountGrants();
    await finatic.accountGrantsApi.revokeAccountGrant({ grantId: 'g1' });
    await finatic.webhooksApi.listWebhookSubscriptions();
    await finatic.webhooksApi.revokeWebhookSubscription({ subscriptionId: 's1' });
    await finatic.webhooksApi.getWebhookCatalog();
    expect(requests.map((r) => `${r.method} ${r.path}`)).toEqual([
      'GET /api/v1/account-grants',
      'POST /api/v1/account-grants/g1/revoke',
      'GET /api/v1/webhooks/subscriptions',
      'POST /api/v1/webhooks/subscriptions/s1/revoke',
      'GET /api/v1/webhooks/catalog',
    ]);
  });
});
