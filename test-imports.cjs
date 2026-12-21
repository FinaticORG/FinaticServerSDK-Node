'use strict';

const {
  FDXFutureInstrumentDetailsIdentityQualityEnum,
  FDXInstrumentDescriptorVersionEnum,
  FinaticServer,
  FDXAssetType,
  prepareEventContractOrderBody,
  FDXWebhookSubscriptionCreateEventTypesEnum,
  FDXWebhookSubscriptionUpdateEventTypesEnum,
} = require('./dist/index.cjs');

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

const cjsClient = new FinaticServer('fntc_test_key');
if (typeof cjsClient.sessionsApi.getSessionSyncStatus !== 'function') {
  throw new Error('Expected getSessionSyncStatus in the CommonJS package');
}

if (
  FDXFutureInstrumentDetailsIdentityQualityEnum.Exact !== 'EXACT' ||
  FDXInstrumentDescriptorVersionEnum._10 !== '1.0'
) {
  throw new Error('Expected exact instrument descriptor enums in the CommonJS package');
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
  const fixtures = require('./tests/fixtures/webhook-signature-fixtures.json');
  const { verifyWebhook, WebhookVerificationError } = require('./dist/index.cjs');
  const fixture = fixtures.fixtures[0];
  const event = verifyWebhook(fixture.body, fixture.headers, fixtures.secret, null);
  if (event.eventId !== fixture.headers['Finatic-Event-Id'] || typeof WebhookVerificationError !== 'function') {
    throw new Error('Expected verifyWebhook in the CommonJS package');
  }
}
