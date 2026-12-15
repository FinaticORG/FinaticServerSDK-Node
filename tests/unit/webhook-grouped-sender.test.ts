/**
 * Sender-signed deliveries end to end: verifyWebhook -> decodeGroupedSyncWebhook.
 *
 * Fixtures were produced by FinaticBackground's own sign_webhook_body_json and
 * _webhook_wire_json (see scripts/fixtures/generate-webhook-extra-fixtures.py and
 * the generator note in tests/fixtures/webhook-signature-fixtures.json).
 */
import signed from '../fixtures/webhook-signature-fixtures.json';
import extra from '../fixtures/webhook-extra-fixtures.json';
import { decodeGroupedSyncWebhook, verifyWebhook } from '../../src';
import type { FDXVerifiedWebhookEvent, FDXWebhookEventType } from '../../src';

interface Fixture {
  name: string;
  body: string;
  headers: Record<string, string>;
  createdAt: string;
}

const SECRET = signed.secret;
const ALL = [...(signed.fixtures as Fixture[]), ...(extra.fixtures as Fixture[])];
const byName = (name: string): Fixture => {
  const found = ALL.find((fixture) => fixture.name === name);
  if (!found) throw new Error(`missing fixture ${name}`);
  return found;
};
const verify = (fixture: Fixture): FDXVerifiedWebhookEvent =>
  verifyWebhook(fixture.body, fixture.headers, SECRET, 300, {
    now: Date.parse(fixture.createdAt) + 1_000,
  });

describe('sender-signed grouped sync deliveries', () => {
  it('decodes the live orders summary (completionEvidence: null)', () => {
    const decoded = decodeGroupedSyncWebhook(verify(byName('orders_sync_summary')));
    expect(decoded.eventType).toBe('account.orders.updated');
    if (decoded.eventType === 'account.orders.updated') {
      expect(decoded.data.changeCounts.fillsCreated).toBe(3);
    }
    expect(decoded.data.completionEvidence).toBeNull();
  });

  it('decodes a transactions summary carrying completionEvidence', () => {
    const decoded = decodeGroupedSyncWebhook(
      verify(byName('transactions_sync_summary_with_evidence'))
    );
    expect(decoded.eventType).toBe('account.transactions.updated');
    expect(decoded.data.completionEvidence?.historyCoverage.status).toBe('complete');
    expect(decoded.data.completionEvidence?.historyCoverage.requestedLowerBound).toBe(
      '2026-11-12'
    );
    expect(decoded.data.completionEvidence?.persistenceAudit.savedCount).toBe(4);
  });
});

describe('event types', () => {
  it('verifies order.fill.created, a catalog event type', () => {
    const event = verify(byName('order_fill_created'));
    const known: FDXWebhookEventType = 'order.fill.created';
    expect(event.eventType).toBe(known);
  });

  it('does not reject a signature-valid delivery of an event type unknown to this SDK', () => {
    const event = verify(byName('account_risk_updated'));
    expect(event.eventType).toBe('account.risk.updated');
    expect(event.data).toMatchObject({ status: 'restricted' });
  });
});
