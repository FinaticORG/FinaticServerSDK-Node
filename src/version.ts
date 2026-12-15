/**
 * SDK identity sent as `X-Finatic-SDK: <name>/<version>` on every request.
 *
 * Written by `scripts/sync-sdk-version.mjs` from package.json (the release
 * workflow runs it after `npm version`); tests fail if it drifts.
 */
export const SDK_PACKAGE_NAME = '@finatic/server-node';
export const SDK_VERSION = '1.3.0';
export const SDK_IDENTIFIER = `${SDK_PACKAGE_NAME}/${SDK_VERSION}`;
