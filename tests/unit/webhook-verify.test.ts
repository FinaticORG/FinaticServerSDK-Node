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
  sentAt: number;
}
interface Case {
  name: string;
  fixture: string;
  secrets: string[];
  now: number;
  tolerance: number;
  removeHeaders?: string[];
  setHeaders?: Record<string, string>;
  bodySuffix?: string;
  headerNameCase?: 'lower' | 'upper';
  expect: string;
}

const FIXTURES = fixtures.fixtures as Fixture[];
const CASES = fixtures.cases as Case[];
const first = FIXTURES[0]!;
const SECRET = fixtures.secret;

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

function deliveryFor(c: Case): { body: string; headers: Record<string, string> } {
  const fixture = FIXTURES.find((f) => f.name === c.fixture)!;
  const removed = new Set((c.removeHeaders ?? []).map((h) => h.toLowerCase()));
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries({ ...fixture.headers, ...(c.setHeaders ?? {}) })) {
    if (removed.has(name.toLowerCase()) && !(c.setHeaders && name in c.setHeaders)) {
      continue;
    }
    const key =
      c.headerNameCase === 'lower'
        ? name.toLowerCase()
        : c.headerNameCase === 'upper'
          ? name.toUpperCase()
          : name;
    headers[key] = value;
  }
  return { body: fixture.body + (c.bodySuffix ?? ''), headers };
}

describe('verifyWebhook (shared sender-signed fixtures, cases[])', () => {
  it.each(CASES.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    const { body, headers } = deliveryFor(c);
    const run = () =>
      verifyWebhook(body, headers, c.secrets, c.tolerance, { now: c.now * 1000 });
    if (c.expect === 'ok') {
      const event = run();
      const parsed = JSON.parse(body) as Record<string, unknown>;
      expect(event.eventId).toBe(parsed['eventId']);
    } else {
      expect(reasonOf(run)).toBe(c.expect);
    }
  });
});

describe('verifyWebhook (api shape)', () => {
  const now = first.sentAt * 1000;

  it('accepts a single secret string and Buffer/Uint8Array bodies', () => {
    expect(verifyWebhook(first.body, first.headers, SECRET, 300, { now }).eventId).toBeTruthy();
    const buffer = Buffer.from(first.body, 'utf8');
    expect(verifyWebhook(buffer, first.headers, SECRET, 300, { now }).eventId).toBeTruthy();
    expect(
      verifyWebhook(new Uint8Array(buffer), first.headers, SECRET, 300, { now }).eventId
    ).toBeTruthy();
  });

  it('uses the default 300s window on the send time', () => {
    expect(DEFAULT_WEBHOOK_TOLERANCE_SECONDS).toBe(300);
    expect(verifyWebhook(first.body, first.headers, SECRET, undefined, { now })).toBeTruthy();
    expect(
      reasonOf(() =>
        verifyWebhook(first.body, first.headers, SECRET, undefined, { now: now + 301_000 })
      )
    ).toBe('timestamp_outside_tolerance');
  });

  it('skips the window when tolerance is null', () => {
    expect(
      verifyWebhook(first.body, first.headers, SECRET, null, { now: now + 86_400_000 })
    ).toBeTruthy();
  });

  it('never checks the body createdAt (a week-old event verifies)', () => {
    expect(Date.parse(first.createdAt)).toBeLessThan(now - 6 * 86_400_000);
    expect(verifyWebhook(first.body, first.headers, SECRET, 300, { now })).toBeTruthy();
  });

  it('accepts Node IncomingHttpHeaders arrays and Headers-like objects', () => {
    const pick = (name: string) => first.headers[name]!;
    expect(
      verifyWebhook(
        first.body,
        {
          'finatic-signature-v2': [pick('Finatic-Signature-V2')],
          'finatic-signature-timestamp': [pick('Finatic-Signature-Timestamp')],
        },
        SECRET,
        300,
        { now }
      )
    ).toBeTruthy();
    const headersLike = {
      get: (name: string) =>
        ({
          'finatic-signature-v2': pick('Finatic-Signature-V2'),
          'finatic-signature-timestamp': pick('Finatic-Signature-Timestamp'),
        })[name] ?? null,
    };
    expect(verifyWebhook(first.body, headersLike, SECRET, 300, { now })).toBeTruthy();
  });

  it('rejects a re-serialized body (JSON.stringify changes the signed bytes)', () => {
    const reserialized = JSON.stringify(JSON.parse(first.body));
    expect(reasonOf(() => verifyWebhook(reserialized, first.headers, SECRET, 300, { now }))).toBe(
      'signature_mismatch'
    );
  });

  it('rejects the hex-decoded secret', () => {
    expect(
      reasonOf(() =>
        verifyWebhook(first.body, first.headers, Buffer.from(SECRET, 'hex').toString('latin1'), 300, {
          now,
        })
      )
    ).toBe('signature_mismatch');
  });

  it('throws TypeError for a parsed object payload or an empty secret list', () => {
    expect(() =>
      verifyWebhook(JSON.parse(first.body) as unknown as string, first.headers, SECRET)
    ).toThrow(TypeError);
    expect(() => verifyWebhook(first.body, first.headers, [])).toThrow(TypeError);
  });
});
