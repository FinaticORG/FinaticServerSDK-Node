import {
  appendAssetTypesToURL,
  appendCapabilitiesToURL,
  appendAssetClassesToURL,
} from '../../src/helpers/portal';

describe('portal asset/capability filter serialization', () => {
  const base = 'https://portal.example.test/connect?existing=1';

  it('serializes asset types only as asset_classes', () => {
    const url = new URL(appendAssetTypesToURL(base, ['equity', 'options']));
    expect(url.searchParams.get('asset_classes')).toBe('equity,options');
    expect(url.searchParams.has('capabilities')).toBe(false);
    expect(url.searchParams.get('existing')).toBe('1');
  });

  it('merges and de-duplicates aliases (trimmed, case kept)', () => {
    const url = new URL(appendAssetTypesToURL(base, ['Equity', 'equity', ' crypto ']));
    expect(url.searchParams.get('asset_classes')).toBe('Equity,equity,crypto');
    expect(appendAssetClassesToURL).toBe(appendAssetTypesToURL);
  });

  it('serializes functional capabilities only as functional_capabilities', () => {
    const url = new URL(appendCapabilitiesToURL(base, ['orders']));
    expect(url.searchParams.get('functional_capabilities')).toBe('orders');
    expect(url.searchParams.has('capabilities')).toBe(false);
    expect(url.searchParams.has('asset_classes')).toBe(false);
  });

  it('keeps both taxonomies distinct', () => {
    const url = new URL(
      appendCapabilitiesToURL(appendAssetTypesToURL(base, ['equity']), ['orders'])
    );
    expect(url.searchParams.get('asset_classes')).toBe('equity');
    expect(url.searchParams.get('functional_capabilities')).toBe('orders');
  });

  it('ignores empty values and invalid URLs', () => {
    expect(appendAssetTypesToURL(base, [])).toBe(base);
    expect(appendAssetTypesToURL(base, undefined)).toBe(base);
    expect(appendCapabilitiesToURL(base, [])).toBe(base);
    expect(appendAssetTypesToURL('not a url', ['equity'])).toBe('not a url');
    expect(appendCapabilitiesToURL('not a url', ['orders'])).toBe('not a url');
  });
});
