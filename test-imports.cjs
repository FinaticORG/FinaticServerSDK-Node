'use strict';

const {
  FDXFutureInstrumentDetailsIdentityQualityEnum,
  FDXInstrumentDescriptorVersionEnum,
  FinaticServer,
  FDXAssetType,
  prepareEventContractOrderBody,
  decodeGroupedSyncWebhook,
  FDXGroupedSyncEventType,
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

for (const eventType of Object.values(FDXGroupedSyncEventType)) {
  if (
    !Object.values(FDXWebhookSubscriptionCreateEventTypesEnum).includes(eventType) ||
    !Object.values(FDXWebhookSubscriptionUpdateEventTypesEnum).includes(eventType)
  ) {
    throw new Error('Expected grouped events in both subscription enums');
  }
  const event = decodeGroupedSyncWebhook({
    eventId: 'evt_import',
    eventType,
    createdAt: '2026-11-12T10:00:00Z',
    environment: 'sandbox',
    companyAccountId: 'company_123',
    resource: { resourceType: 'account', resourceId: 'acct_123' },
    data: {
      batchId: '123e4567-e89b-42d3-a456-426614174000',
      origin: 'poll',
      completedAt: '2026-11-12T10:00:00Z',
      changeCounts: { created: 1, updated: 0, deleted: 0, unchanged: 0, fillsCreated: 1 },
      result: { resourceUrl: '/api/v1/accounts/acct_123/orders', cursor: 'cursor' },
    },
  });
  if (event.data.contractVersion !== 'account.resource.sync-summary.v1') {
    throw new Error('Expected typed grouped summary decoder in the built package');
  }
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
