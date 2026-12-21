/**
 * Regression guards for small public-surface defects found by the docs work (FU-08).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import * as root from '../../src';
import { FeatureNotSupportedError, FinaticApiError } from '../../src/helpers/errors';

const readme = readFileSync(join(__dirname, '../../README.md'), 'utf8');

describe('public surface regressions', () => {
  it('exports FeatureNotSupportedError from the package root', () => {
    expect(root.FeatureNotSupportedError).toBe(FeatureNotSupportedError);
    expect(root.FinaticApiError).toBe(FinaticApiError);
  });

  it('documents getAccountRiskStatus and its error in the README', () => {
    expect(readme).toContain('getAccountRiskStatus');
    expect(readme).toContain('FeatureNotSupportedError');
  });
});
