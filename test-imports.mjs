import {
  FDXFutureInstrumentDetailsIdentityQualityEnum,
  FDXInstrumentDescriptorVersionEnum,
  FinaticServer,
  FDXAssetType,
  prepareEventContractOrderBody,
  FDXWebhookSubscriptionCreateEventTypesEnum,
  FDXWebhookSubscriptionUpdateEventTypesEnum,
} from './dist/index.mjs';

if (
  FDXAssetType.EventContract !== 'EVENT_CONTRACT' ||
  prepareEventContractOrderBody({ order: { assetType: 'EVENT_CONTRACT', positionEffect: 'open' } })
    .order.assetType !== 'event_contract'
) {
  throw new Error('Expected the Event Contract public contract in the package');
}

if (typeof FinaticServer !== 'function') {
  throw new Error(`Expected FinaticServer to be constructible, got ${typeof FinaticServer}`);
}

const esmClient = new FinaticServer('fntc_test_key');
if (typeof esmClient.sessionsApi.getSessionSyncStatus !== 'function') {
  throw new Error('Expected getSessionSyncStatus in the ESM package');
}

if (
  FDXFutureInstrumentDetailsIdentityQualityEnum.Exact !== 'EXACT' ||
  FDXInstrumentDescriptorVersionEnum._10 !== '1.0'
) {
  throw new Error('Expected exact instrument descriptor enums in the ESM package');
}

for (const removed of ['account.orders.updated', 'account.transactions.updated']) {
  if (
    Object.values(FDXWebhookSubscriptionCreateEventTypesEnum).includes(removed) ||
    Object.values(FDXWebhookSubscriptionUpdateEventTypesEnum).includes(removed)
  ) {
    throw new Error('Summary events must not be in the subscription enums');
  }
}
if (
  !Object.values(FDXWebhookSubscriptionCreateEventTypesEnum).includes('account.risk.updated') ||
  Object.values(FDXWebhookSubscriptionCreateEventTypesEnum).length !== 18
) {
  throw new Error('Expected the 18-event catalog in the subscription enum');
}

{
  const { readFileSync } = await import('node:fs');
  const { verifyWebhook } = await import('./dist/index.mjs');
  const fixtures = JSON.parse(readFileSync('./tests/fixtures/webhook-signature-fixtures.json', 'utf8'));
  const fixture = fixtures.fixtures[1];
  const event = verifyWebhook(Buffer.from(fixture.body), fixture.headers, fixtures.secret, null);
  if (event.eventType !== 'order.created') {
    throw new Error('Expected verifyWebhook in the ESM package');
  }
}
