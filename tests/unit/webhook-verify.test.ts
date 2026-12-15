import fixtures from '../fixtures/webhook-signature-fixtures.json';
import {
  DEFAULT_WEBHOOK_TOLERANCE_SECONDS,
  WebhookVerificationError,
  verifyWebhook,
} from '../../src';

interface Fixture {
  name: string;
  body: string;
  headers: Record<string, string>;
  createdAt: string;
}

const SECRET = fixtures.secret;
const FIXTURES = fixtures.fixtures as Fixture[];
const first = FIXTURES[0]!;
const NOW = Date.parse(first.createdAt) + 30_000;

function reasonOf(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (error) {
    if (error instanceof WebhookVerificationError) {
      return error.reason;
    }
    throw error;
  }
  return undefined;
}

describe('verifyWebhook (sender-signed fixtures)', () => {
  it.each(FIXTURES.map((fixture) => [fixture.name, fixture] as const))(
    'verifies %s and returns the typed event',
    (_name, fixture) => {
      const event = verifyWebhook(fixture.body, fixture.headers, SECRET, 300, { now: NOW });
      const parsed = JSON.parse(fixture.body) as Record<string, unknown>;
      expect(event.eventId).toBe(parsed['eventId']);
      expect(event.eventType).toBe(fixture.headers['X-Finatic-Event']);
      expect(event.createdAt).toBe('2026-12-12T15:04:05.123456Z');
    }
  );

  it('accepts Buffer and Uint8Array bodies', () => {
    const buffer = Buffer.from(first.body, 'utf8');
    expect(verifyWebhook(buffer, first.headers, SECRET, 300, { now: NOW }).eventId).toBeTruthy();
    const bytes = new Uint8Array(buffer);
    expect(verifyWebhook(bytes, first.headers, SECRET, 300, { now: NOW }).eventId).toBeTruthy();
  });

  it('uses the default 300s window', () => {
    expect(DEFAULT_WEBHOOK_TOLERANCE_SECONDS).toBe(300);
    expect(verifyWebhook(first.body, first.headers, SECRET, undefined, { now: NOW })).toBeTruthy();
  });

  it('falls back to X-Finatic-Signature and reads headers case-insensitively', () => {
    const headers = { 'x-finatic-signature': first.headers['X-Finatic-Signature']! };
    expect(verifyWebhook(first.body, headers, SECRET, 300, { now: NOW }).eventId).toBeTruthy();
  });

  it('accepts Node IncomingHttpHeaders arrays and Headers-like objects', () => {
    const signature = first.headers['Finatic-Signature']!;
    expect(
      verifyWebhook(first.body, { 'finatic-signature': [signature] }, SECRET, 300, { now: NOW })
    ).toBeTruthy();
    const headersLike = {
      get: (name: string) => (name === 'finatic-signature' ? signature : null),
    };
    expect(verifyWebhook(first.body, headersLike, SECRET, 300, { now: NOW })).toBeTruthy();
  });

  it('rejects a tampered body', () => {
    const tampered = first.body.replace('"AAPL"', '"MSFT"');
    expect(reasonOf(() => verifyWebhook(tampered, first.headers, SECRET, 300, { now: NOW }))).toBe(
      'signature_mismatch'
    );
  });

  it('rejects a re-serialized body (JSON.stringify changes the signed bytes)', () => {
    const reserialized = JSON.stringify(JSON.parse(first.body));
    expect(
      reasonOf(() => verifyWebhook(reserialized, first.headers, SECRET, 300, { now: NOW }))
    ).toBe('signature_mismatch');
  });

  it('rejects the wrong secret, including the hex-decoded secret', () => {
    expect(
      reasonOf(() => verifyWebhook(first.body, first.headers, 'f'.repeat(64), 300, { now: NOW }))
    ).toBe('signature_mismatch');
    expect(
      reasonOf(() =>
        verifyWebhook(
          first.body,
          first.headers,
          Buffer.from(SECRET, 'hex').toString('latin1'),
          300,
          { now: NOW }
        )
      )
    ).toBe('signature_mismatch');
  });

  it('rejects a bad signature prefix or length', () => {
    const hex = first.headers['Finatic-Signature']!.slice('sha256='.length);
    for (const value of [`sha1=${hex}`, hex, `sha256=${hex.slice(2)}`, 'sha256=zz']) {
      expect(
        reasonOf(() =>
          verifyWebhook(first.body, { 'Finatic-Signature': value }, SECRET, 300, { now: NOW })
        )
      ).toBe('invalid_signature_format');
    }
  });

  it('rejects a missing signature header', () => {
    expect(
      reasonOf(() =>
        verifyWebhook(first.body, { 'Finatic-Timestamp': 'x' }, SECRET, 300, { now: NOW })
      )
    ).toBe('missing_signature');
  });

  it('rejects stale and future deliveries outside the window', () => {
    const created = Date.parse(first.createdAt);
    expect(
      reasonOf(() =>
        verifyWebhook(first.body, first.headers, SECRET, 300, { now: created + 301_000 })
      )
    ).toBe('timestamp_outside_tolerance');
    expect(
      reasonOf(() =>
        verifyWebhook(first.body, first.headers, SECRET, 300, { now: new Date(created - 301_000) })
      )
    ).toBe('timestamp_outside_tolerance');
  });

  it('skips the window when tolerance is 0 or null', () => {
    const later = Date.parse(first.createdAt) + 86_400_000;
    expect(verifyWebhook(first.body, first.headers, SECRET, 0, { now: later })).toBeTruthy();
    expect(verifyWebhook(first.body, first.headers, SECRET, null, { now: later })).toBeTruthy();
  });

  it('throws TypeError for a parsed object payload', () => {
    expect(() =>
      verifyWebhook(JSON.parse(first.body) as unknown as string, first.headers, SECRET)
    ).toThrow(TypeError);
  });

  it('reports missing timestamps and non-object JSON after a valid signature', () => {
    const { createHmac } = jest.requireActual<typeof import('node:crypto')>('node:crypto');
    const sign = (body: string) => ({
      'Finatic-Signature': `sha256=${createHmac('sha256', SECRET).update(body).digest('hex')}`,
    });
    const noStamp = '{"eventId": "evt_1"}';
    expect(reasonOf(() => verifyWebhook(noStamp, sign(noStamp), SECRET))).toBe('missing_timestamp');
    expect(reasonOf(() => verifyWebhook('[1]', sign('[1]'), SECRET))).toBe('invalid_payload');
    expect(reasonOf(() => verifyWebhook('nope', sign('nope'), SECRET))).toBe('invalid_payload');
    const legacy = '{"occurred_at": "2026-12-12T15:04:05+00:00"}';
    expect(
      verifyWebhook(legacy, sign(legacy), SECRET, 300, { now: Date.parse('2026-12-12T15:05:00Z') })
    ).toBeTruthy();
  });
});
