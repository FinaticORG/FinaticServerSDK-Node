import type { AxiosInstance, AxiosRequestConfig } from 'axios';

import { V1Wrapper } from '../../src/wrappers/v1';
import type { SdkConfig } from '../../src/config';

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

function recorder(pages: unknown[] = []) {
  const requests: AxiosRequestConfig[] = [];
  const client = {
    request: jest.fn(async (request: AxiosRequestConfig) => {
      requests.push(request);
      return { status: 200, data: pages.shift() ?? { data: {}, errors: [] } };
    }),
  } as unknown as AxiosInstance;
  return { wrapper: new V1Wrapper('key', config, client), requests };
}

describe('v1 facade covers every public operation', () => {
  it('portfolio analytics routes carry their query', async () => {
    const { wrapper, requests } = recorder();
    await wrapper.getAccountsValueHistory({ startDate: '2026-01-01', groupBy: 'user' });
    await wrapper.getAccountValueHistory({ accountId: 'a', endDate: '2026-02-01' });
    await wrapper.getAccountsAllocation({ asOf: '2026-03-01' });
    await wrapper.getAccountAllocation({ accountId: 'a' });
    await wrapper.getAccountsRealizedPnl({ startDate: '2026-01-01' });
    await wrapper.getAccountRealizedPnl({ accountId: 'a' });
    expect(requests.map((r) => [r.method, r.url, r.params])).toEqual([
      ['GET', '/api/v1/accounts/history', { startDate: '2026-01-01', groupBy: 'user' }],
      ['GET', '/api/v1/accounts/a/history', { endDate: '2026-02-01' }],
      ['GET', '/api/v1/accounts/allocation', { asOf: '2026-03-01' }],
      ['GET', '/api/v1/accounts/a/allocation', undefined],
      ['GET', '/api/v1/accounts/realized-pnl', { startDate: '2026-01-01' }],
      ['GET', '/api/v1/accounts/a/realized-pnl', undefined],
    ]);
  });

  it('iterateAccountFills follows next_page_token and throws on errors', async () => {
    const { wrapper, requests } = recorder([
      { data: ['a'], meta: { has_more: true, next_page_token: 't1' }, errors: [] },
      { data: ['b'], meta: { has_more: false, next_page_token: null }, errors: [] },
    ]);
    const rows: unknown[] = [];
    for await (const row of wrapper.iterateAccountFills({
      accountId: 'a',
      startDate: 's',
      limit: 1,
    })) {
      rows.push(row);
    }
    expect(rows).toEqual(['a', 'b']);
    expect(requests[0]?.url).toBe('/api/v1/accounts/a/fills');
    expect(requests[0]?.params).toEqual({ startDate: 's', limit: 1 });
    expect(requests[1]?.params).toEqual({ startDate: 's', limit: 1, pageToken: 't1' });

    const failing = recorder([{ data: null, errors: [{ code: 'NOT_FOUND', message: 'x' }] }]);
    await expect(
      (async () => {
        for await (const _row of failing.wrapper.iterateAccountFills({ accountId: 'a' })) {
          // drain
        }
      })()
    ).rejects.toMatchObject({
      name: 'FinaticApiError',
      code: 'NOT_FOUND',
      message: 'Listing account fills failed: NOT_FOUND: x',
    });
  });

  it('batch revoke, catalog and order schema', async () => {
    const { wrapper, requests } = recorder();
    const body = { grantIds: ['g'], declaredCount: 1, confirmation: 'REVOKE 1 GRANTS' };
    expect(() => wrapper.batchRevokeAccountGrants({ body, idempotencyKey: '' })).toThrow(
      'idempotencyKey'
    );
    await wrapper.batchRevokeAccountGrants({ body, idempotencyKey: 'k1' });
    await wrapper.listIntegrations({ environment: 'sandbox' });
    await wrapper.getPublicOrderSchema({ broker: 'alpaca', action: 'place', assetType: 'equity' });
    expect(requests[0]).toMatchObject({
      method: 'POST',
      url: '/api/v1/account-grants/batch-revoke',
      data: body,
    });
    expect((requests[0]?.headers as Record<string, string>)['Idempotency-Key']).toBe('k1');
    expect(requests[1]).toMatchObject({
      url: '/api/v1/integrations',
      params: { environment: 'sandbox' },
    });
    expect(requests[2]).toMatchObject({
      url: '/api/v1/integrations/alpaca/order-schema',
      params: { action: 'place', assetType: 'equity' },
    });
  });

  it('company-key operations: offboarding, realtime, MT ingest host', async () => {
    const { wrapper, requests } = recorder();
    await wrapper.offboardUser({ userId: 'u1', idempotencyKey: 'k' });
    await wrapper.createRealtimeTicket();
    await wrapper.setMtIngestHost({ hostname: 'mt.example.com' });
    await wrapper.getMtIngestHostStatus();
    await wrapper.verifyMtIngestHost();
    await wrapper.removeMtIngestHost();
    expect(requests.map((r) => [r.method, r.url])).toEqual([
      ['POST', '/api/v1/users/u1/offboarding'],
      ['POST', '/api/v1/realtime/ticket'],
      ['PUT', '/api/v1/company/mt-ingest-host'],
      ['GET', '/api/v1/company/mt-ingest-host/status'],
      ['POST', '/api/v1/company/mt-ingest-host/verify'],
      ['DELETE', '/api/v1/company/mt-ingest-host'],
    ]);
    expect(requests[2]?.data).toEqual({ hostname: 'mt.example.com' });
    expect((requests[0]?.headers as Record<string, string>)['Idempotency-Key']).toBe('k');
    expect(() => wrapper.offboardUser({ userId: 'u', idempotencyKey: '' })).toThrow(
      'idempotencyKey'
    );
  });
});
