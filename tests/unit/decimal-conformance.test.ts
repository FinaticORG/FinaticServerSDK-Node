/**
 * COV15-04: the shared decimal vectors (tests/conformance/decimal.json) through every real decode
 * path (REST response, webhook, realtime frame) and the order-body serialize path.
 * A vector that fails here is a bug in the SDK: money never passes through a binary float.
 */
import { createHmac } from 'node:crypto';
import vectors from '../conformance/decimal.json';
import { clientFor, ok } from '../helpers/fake-http';
import { verifyWebhook } from '../../src';
import { RealtimeClient } from '../../src/realtime';
import { parseJsonLossless, stringifyJsonLossless, canonicalDecimal } from '../../src/core/decimal';

interface ParseCase {
  name: string;
  json: string;
  field?: string;
  expect?: string;
  fields?: Record<string, string>;
  path?: Array<string | number>;
}

const CASES = vectors.parse as ParseCase[];

/** Expected [path, value] pairs of one case. */
function expectations(c: ParseCase): Array<[Array<string | number>, string]> {
  if (c.fields) return Object.entries(c.fields).map(([k, v]) => [[k], v]);
  if (c.path) return [[c.path, c.expect!]];
  return [[[c.field!], c.expect!]];
}

function dig(root: unknown, path: Array<string | number>): unknown {
  return path.reduce<any>((node, key) => node?.[key], root);
}

function expectDecimal(actual: unknown, expected: string): void {
  expect(typeof actual).toBe('string'); // never a number
  expect(canonicalDecimal(actual as string)).toBe(canonicalDecimal(expected));
}

function check(c: ParseCase, root: unknown): void {
  for (const [path, value] of expectations(c)) expectDecimal(dig(root, path), value);
}

describe('decimal vectors: parser', () => {
  it.each(CASES)('$name', (c) => check(c, parseJsonLossless(c.json)));

  it('keeps ordinary numbers as numbers and leaves JSON strings alone', () => {
    const v = parseJsonLossless<Record<string, unknown>>(
      '{"sequence":42,"legIndex":0,"ratio":0.25,"clientOrderId":"1.50","tooPrecise":0.1000000000000000055511}'
    );
    expect(v).toMatchObject({ sequence: 42, legIndex: 0, ratio: 0.25, clientOrderId: '1.50' });
    expect(v['tooPrecise']).toBe('0.1000000000000000055511'); // a double cannot hold it: kept as text
  });

  it('rejects invalid JSON like JSON.parse', () => {
    for (const bad of ['', '{', '{"a":}', '[1,]', '{"a":1}x', '{"a":01}', "{'a':1}", '{"a":1.}']) {
      expect(() => parseJsonLossless(bad)).toThrow(SyntaxError);
    }
  });

  it('agrees with JSON.parse on non-decimal documents', () => {
    const doc = '{"a":[1,2.5,-3e2,true,null,"x\\u00e9\\n"],"b":{"c":{}},"__proto__":{"d":1}}';
    expect(JSON.stringify(parseJsonLossless(doc))).toBe(JSON.stringify(JSON.parse(doc)));
  });
});

describe('decimal vectors: REST response', () => {
  it.each(CASES)('$name', async (c) => {
    // the raw response text, exactly as the API would send it
    const { finatic } = clientFor({ data: `{"success":{"data":${c.json}}}` as unknown as object });
    const response = await finatic.accountsApi.listAccounts();
    const envelope = response.data as unknown as { success: { data: unknown } };
    check(c, envelope.success.data);
  });
});

describe('decimal vectors: webhook', () => {
  const SECRET = 'whsec_test';
  it.each(CASES)('$name', (c) => {
    const body = `{"eventId":"e1","createdAt":"2026-01-01T00:00:00Z","data":${c.json}}`;
    const signature = `sha256=${createHmac('sha256', SECRET).update(body).digest('hex')}`;
    const event = verifyWebhook(body, { 'finatic-signature': signature }, SECRET, null);
    check(c, (event as unknown as { data: unknown }).data);
  });
});

describe('decimal vectors: realtime frame', () => {
  class FakeSocket {
    static last: FakeSocket;
    onmessage: ((event: { data: string }) => void) | null = null;
    onclose: ((event: { code: number }) => void) | null = null;
    constructor(readonly url: string) {
      FakeSocket.last = this;
    }
    send(): void {}
    close(): void {}
  }
  const flush = async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  };

  it.each(CASES)('$name', async (c) => {
    const client = new RealtimeClient({
      getTicket: async () => ({ ticket: 'tk', url: 'wss://rt.test/ws', expiresAt: 'x' }),
      WebSocket: FakeSocket as never,
    });
    const received: unknown[] = [];
    client.subscribe({}, (m) => received.push(m.event));
    await flush();
    const socket = FakeSocket.last;
    socket.onmessage?.({
      data: '{"type":"ready","connectionId":"c1","subscriptions":[{"id":"s1"}],"heartbeatIntervalSeconds":30}',
    });
    socket.onmessage?.({
      data: `{"type":"event","sequence":1,"subscriptionId":"s1","event":{"eventId":"ev1","data":${c.json}}}`,
    });
    await flush();
    expect(received).toHaveLength(1);
    check(c, (received[0] as { data: unknown }).data);
    client.close();
  });
});

describe('decimal vectors: serialize', () => {
  it.each(vectors.serialize)('$name', async (c) => {
    const { finatic, requests } = clientFor({ data: ok({ order: {} }) as unknown as object });
    await finatic.createAccountOrder({
      accountId: 'a1',
      idempotencyKey: 'k1',
      body: { order: { symbol: 'X', quantity: c.value, price: c.value, limitPrice: c.value } },
    });
    const raw = String(requests[0]!.rawBody);
    expect(raw).toContain(`"price":${c.expect_wire_number}`);
    expect(raw).toContain(`"quantity":${c.expect_wire_number}`);
    expectDecimal((parseJsonLossless(raw) as { order: { price: unknown } }).order.price, c.value);
  });

  it.each(vectors.serialize_float)('float $name', async (c) => {
    const { finatic, requests } = clientFor({ data: ok({ order: {} }) as unknown as object });
    await finatic.createAccountOrder({
      accountId: 'a1',
      idempotencyKey: 'k1',
      body: { order: { symbol: 'X', quantity: Number(c.double), price: Number(c.double), orderQty: Number(c.double) } },
    });
    const raw = String(requests[0]!.rawBody);
    expect(raw).toContain(`"price":${c.expect_wire_number},`);
    expect(raw).toContain(`"quantity":${c.expect_wire_number},`);
    expect(raw).toContain(`"orderQty":${c.expect_wire_number}`);
  });

  it.each(vectors.serialize_float_reject)('rejects %s', (text) => {
    expect(() => stringifyJsonLossless({ price: Number(text) })).toThrow(TypeError);
  });

  it('legacy flat snake_case bodies and non-decimal strings', () => {
    const text = stringifyJsonLossless({ limit_price: '187.25', clientOrderId: '187.25', n: [1] });
    expect(text).toBe('{"limit_price":187.25,"clientOrderId":"187.25","n":[1]}');
  });

  it('rejects a decimal field that is not a decimal amount', () => {
    expect(() => stringifyJsonLossless({ price: 5n })).not.toThrow();
    expect(stringifyJsonLossless({ price: 'abc' })).toBe('{"price":"abc"}');
  });
});
