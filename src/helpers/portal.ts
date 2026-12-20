/**
 * Portal (Finatic Connect) URL building: the query-parameter appenders and `buildPortalUrl`.
 *
 * Pure functions, no network: `FinaticServer.getPortalUrl()` fetches the base URL with
 * `sessionApi.getPortalUrl` and hands it to `buildPortalUrl`.
 */

/**
 * Append theme parameters to a portal URL.
 * @param baseUrl The base portal URL (may already have query parameters)
 * @param theme The theme configuration (preset string or custom object)
 * @returns The portal URL with theme parameters appended
 */
export function appendThemeToURL(
  baseUrl: string,
  theme?: string | { preset?: string; custom?: Record<string, unknown> }
): string {
  if (!theme) {
    return baseUrl;
  }

  try {
    const url = new URL(baseUrl);

    if (typeof theme === 'string') {
      // Preset theme
      url.searchParams.set('theme', theme);
    } else if (theme.preset) {
      // Preset theme from object
      url.searchParams.set('theme', theme.preset);
    } else if (theme.custom) {
      // Custom theme
      const encodedTheme = btoa(JSON.stringify(theme.custom));
      url.searchParams.set('theme', 'custom');
      url.searchParams.set('themeObject', encodedTheme);
    }

    return url.toString();
  } catch {
    // If URL parsing fails, return original URL
    return baseUrl;
  }
}

/**
 * Append broker filter parameters to a portal URL.
 * @param baseUrl The base portal URL (may already have query parameters)
 * @param brokerNames Array of broker names/IDs to filter by
 * @returns The portal URL with broker filter parameters appended
 */
export function appendBrokerFilterToURL(baseUrl: string, brokerNames?: string[]): string {
  if (!brokerNames || brokerNames.length === 0) {
    return baseUrl;
  }

  try {
    const url = new URL(baseUrl);
    const encodedBrokers = btoa(JSON.stringify(brokerNames));
    url.searchParams.set('brokers', encodedBrokers);
    return url.toString();
  } catch {
    // If URL parsing fails, return original URL
    return baseUrl;
  }
}

/**
 * Append broker/exchange type filter to a portal URL.
 * @param baseUrl The base portal URL (may already have query parameters)
 * @param kind Filter by provider type: 'broker' or 'exchange'
 * @returns The portal URL with type parameter appended
 */
export function appendKindToURL(baseUrl: string, kind?: 'broker' | 'exchange'): string {
  if (!kind) {
    return baseUrl;
  }

  try {
    const url = new URL(baseUrl);
    url.searchParams.set('type', kind);
    return url.toString();
  } catch {
    return baseUrl;
  }
}

function normalizeFilterValues(values?: string[]): string[] {
  const seen = new Set<string>();
  for (const value of values ?? []) {
    const normalized = String(value).trim().toLowerCase();
    if (normalized) seen.add(normalized);
  }
  return [...seen];
}

/**
 * Append asset class filter to a portal URL as `asset_classes`.
 * Accepts values from both `asset_types` (deprecated alias) and `asset_classes`; they are merged
 * into one de-duplicated set. Never writes the legacy wire `capabilities` parameter.
 * Multiple values are AND-filtered (brokers that support all listed asset classes).
 * @param baseUrl The base portal URL (may already have query parameters)
 * @param assetTypes Array of asset class names (e.g. ['equity', 'crypto', 'options'])
 * @returns The portal URL with asset_classes parameter appended
 */
export function appendAssetTypesToURL(baseUrl: string, assetTypes?: string[]): string {
  const values = normalizeFilterValues(assetTypes);
  if (values.length === 0) {
    return baseUrl;
  }

  try {
    const url = new URL(baseUrl);
    url.searchParams.set('asset_classes', values.join(','));
    return url.toString();
  } catch {
    return baseUrl;
  }
}

/** Canonical name for {@link appendAssetTypesToURL}. */
export const appendAssetClassesToURL = appendAssetTypesToURL;

/**
 * Append functional capability filter (e.g. orders, read_only) to a portal URL as
 * `functional_capabilities`. Distinct from asset classes; never uses legacy `capabilities`.
 */
export function appendCapabilitiesToURL(baseUrl: string, capabilities?: string[]): string {
  const values = normalizeFilterValues(capabilities);
  if (values.length === 0) {
    return baseUrl;
  }

  try {
    const url = new URL(baseUrl);
    url.searchParams.set('functional_capabilities', values.join(','));
    return url.toString();
  } catch {
    return baseUrl;
  }
}

/** Stage filter: production (no alpha/beta), beta, or alpha. Portal filters brokers client-side by these. */
export type PortalStage = 'production' | 'beta' | 'alpha';

/**
 * Append stage filter to a portal URL.
 * Portal shows only brokers in any of the given stages (OR). Omit or empty = show all.
 * @param baseUrl The base portal URL (may already have query parameters)
 * @param stages One or more of 'production' | 'beta' | 'alpha'
 * @returns The portal URL with stage parameter appended
 */
export function appendStageToURL(baseUrl: string, stages?: PortalStage[]): string {
  if (!stages || stages.length === 0) {
    return baseUrl;
  }

  try {
    const url = new URL(baseUrl);
    url.searchParams.set('stage', stages.join(','));
    return url.toString();
  } catch {
    return baseUrl;
  }
}

/** Options for {@link buildPortalUrl} / `FinaticServer.getPortalUrl()`. */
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

/**
 * Apply the Connect options to the `portal_url` the API returned. Throws when the base URL is
 * missing or not an absolute URL.
 */
export function buildPortalUrl(
  baseUrl: string | null | undefined,
  params: PortalUrlParams = {}
): string {
  let portalUrl = baseUrl ?? '';
  if (!portalUrl) {
    throw new Error('Invalid portal URL response: missing portal_url');
  }
  try {
    new URL(portalUrl);
  } catch {
    throw new Error(`Invalid portal URL received from API: ${portalUrl}`);
  }

  const { theme, brokers, kind, asset_types, asset_classes, capabilities, stage, email, mode } =
    params;
  if (theme) {
    portalUrl = appendThemeToURL(portalUrl, theme);
  }
  if (brokers) {
    portalUrl = appendBrokerFilterToURL(portalUrl, brokers);
  }
  if (kind) {
    portalUrl = appendKindToURL(portalUrl, kind);
  }
  portalUrl = appendAssetTypesToURL(portalUrl, [...(asset_types ?? []), ...(asset_classes ?? [])]);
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
