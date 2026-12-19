import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

describe('MarketDataWrapper contract', () => {
  it('market data wrapper is not currently generated', () => {
    const file = path.resolve(__dirname, '../../src/wrappers/market-data.ts');
    expect(existsSync(file)).toBe(false);
  });

  it('generated api modules only contain the sdk-curated operations', () => {
    const apiDir = path.resolve(__dirname, '../../src/openapi/api');
    const sessionApi = readFileSync(path.join(apiDir, 'session-api.ts'), 'utf8');
    expect(sessionApi).toContain('export class SessionApi');

    for (const legacy of [
      'brokers-api.ts',
      'owner-portal-api.ts',
      'portal-api.ts',
      'consents-api.ts',
    ]) {
      expect(existsSync(path.join(apiDir, legacy))).toBe(false);
    }

    const curated = JSON.parse(
      readFileSync(path.resolve(__dirname, '../../spec/curated/server.json'), 'utf8')
    ) as { paths: Record<string, unknown> };
    const allowed = new Set(Object.keys(curated.paths));
    for (const file of readdirSync(apiDir).filter((f) => f.endsWith('-api.ts'))) {
      const src = readFileSync(path.join(apiDir, file), 'utf8');
      for (const m of src.matchAll(/localVarPath = `([^`]+)`/g)) {
        const generic = (m[1] ?? '').replace(/\{[^}]+\}/g, '{}');
        const hit = [...allowed].some((p) => p.replace(/\{[^}]+\}/g, '{}') === generic);
        expect({ file, path: m[1], hit }).toEqual({ file, path: m[1], hit: true });
      }
    }
  });
});
