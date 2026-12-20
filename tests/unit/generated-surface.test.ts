import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { FinaticServer } from '../../src';

const root = path.resolve(__dirname, '../..');

describe('generated client is the only API surface', () => {
  it('has no hand-written API wrapper left', () => {
    for (const gone of ['src/wrappers', 'src/FinaticServerCore.ts']) {
      expect(existsSync(path.join(root, gone))).toBe(false);
    }
  });

  it('generated api modules only contain the sdk-curated operations', () => {
    const apiDir = path.join(root, 'src/openapi/api');
    for (const legacy of [
      'brokers-api.ts',
      'owner-portal-api.ts',
      'portal-api.ts',
      'consents-api.ts',
      'company-api.ts',
    ]) {
      expect(existsSync(path.join(apiDir, legacy))).toBe(false);
    }

    const curated = JSON.parse(
      readFileSync(path.join(root, 'spec/curated/server.json'), 'utf8')
    ) as { paths: Record<string, unknown> };
    const allowed = new Set(Object.keys(curated.paths));
    expect([...allowed].filter((p) => p.includes('mt-ingest-host'))).toEqual([]);
    for (const file of readdirSync(apiDir).filter((f) => f.endsWith('-api.ts'))) {
      const src = readFileSync(path.join(apiDir, file), 'utf8');
      for (const m of src.matchAll(/localVarPath = `([^`]+)`/g)) {
        const generic = (m[1] ?? '').replace(/\{[^}]+\}/g, '{}');
        const hit = [...allowed].some((p) => p.replace(/\{[^}]+\}/g, '{}') === generic);
        expect({ file, path: m[1], hit }).toEqual({ file, path: m[1], hit: true });
      }
    }
  });

  it('exposes one reader per generated API tag', () => {
    const finatic = new FinaticServer('fntc_live_x');
    for (const reader of [
      'accountsApi',
      'accountGrantsApi',
      'sessionApi',
      'sessionsApi',
      'webhooksApi',
      'userLifecycleApi',
      'integrationsApi',
      'realtimeApi',
    ] as const) {
      expect(finatic[reader]).toBeDefined();
    }
    expect((finatic as unknown as Record<string, unknown>)['v1']).toBeUndefined();
  });

  it('has analytics and holdings (Python parity, by generation)', () => {
    const { accountsApi } = new FinaticServer('fntc_live_x');
    for (const operation of [
      'getBehaviorAnalytics',
      'getAccountBehaviorAnalytics',
      'getRiskAdjustedAnalytics',
      'getAccountRiskAdjustedAnalytics',
      'getConcentrationAnalytics',
      'getAccountConcentrationAnalytics',
      'listAccountHoldings',
      'listAccountHoldingsChanges',
      'getValueHistory',
      'getAccountValueHistory',
      'getAllocation',
      'getAccountAllocation',
      'getRealizedPnl',
      'getAccountRealizedPnl',
    ] as const) {
      expect(typeof accountsApi[operation]).toBe('function');
    }
  });
});
