import { execFileSync } from 'child_process';
import { readFileSync } from 'fs';
import { resolve } from 'path';

const readme = readFileSync(resolve(__dirname, '../../README.md'), 'utf8');
const quickStartFixture = readFileSync(
  resolve(__dirname, 'fixtures/readme-quick-start.ts'),
  'utf8'
).trim();

const FORBIDDEN = [
  'createPortalLink',
  'createSession(',
  'getAccounts(',
  'get_all_positions',
  'openPortal',
  'finatic.v1.',
];

describe('partner-facing README matches published v1', () => {
  it('keeps the documented quick start identical to its typechecked fixture', () => {
    const quickStart = readme.match(/## Quick start\s+```ts\n([\s\S]*?)\n```/)?.[1];

    expect(quickStart).toBe(quickStartFixture);
    expect(() =>
      execFileSync(
        process.execPath,
        [
          resolve(__dirname, '../../node_modules/typescript/bin/tsc'),
          '--project',
          resolve(__dirname, 'tsconfig.readme.json'),
          '--pretty',
          'false',
        ],
        { stdio: 'pipe' }
      )
    ).not.toThrow();
  });

  it('documents getToken, getPortalUrl, listAccounts and the migration guide', () => {
    expect(readme).toContain('finatic.getToken()');
    expect(readme).toContain('finatic.getPortalUrl');
    expect(readme).toContain('finatic.accountsApi.listAccounts');
    expect(readme).toContain(
      'https://github.com/FinaticORG/FinaticClientSDK/blob/develop/README.md'
    );
    expect(readme).toContain('MIGRATION.md');
    expect(readme).toContain('https://finatic.dev/AGENTS.md');
    expect(readme).toContain('https://finatic.dev/openapi.json');
  });

  it('stops before account reads when the authenticated session fails', () => {
    const authenticatedStart = readme.indexOf(
      'const authenticatedSession = await finatic.startSession'
    );
    const authenticatedGuard = readme.indexOf('if (!authenticatedSession.authenticated)');
    const accountRead = readme.indexOf('finatic.accountsApi.listAccounts()');

    expect(authenticatedStart).toBeGreaterThan(-1);
    expect(authenticatedGuard).toBeGreaterThan(authenticatedStart);
    expect(accountRead).toBeGreaterThan(authenticatedGuard);
    expect(readme).toContain('`startSession().success` means the request completed');
  });

  it('does not document unpublished façade methods', () => {
    for (const snippet of FORBIDDEN) {
      expect(readme).not.toContain(snippet);
    }
  });
});
