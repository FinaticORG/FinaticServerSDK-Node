import { execFileSync } from 'child_process';
import { readFileSync } from 'fs';
import { resolve } from 'path';

describe('examples/', () => {
  it('compile against the real public surface', () => {
    expect(() =>
      execFileSync(
        process.execPath,
        [
          resolve(__dirname, '../../node_modules/typescript/bin/tsc'),
          '--project',
          resolve(__dirname, '../../examples/tsconfig.json'),
          '--pretty',
          'false',
        ],
        { stdio: 'pipe' }
      )
    ).not.toThrow();
  });

  it('is linked from the README', () => {
    const readme = readFileSync(resolve(__dirname, '../../README.md'), 'utf8');
    expect(readme).toContain('examples/quickstart.ts');
    expect(readme).toContain('examples/webhook-handler.ts');
    expect(readme).toContain('examples/orders.ts');
  });
});
