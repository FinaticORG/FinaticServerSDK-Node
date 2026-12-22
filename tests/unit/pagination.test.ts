import { FinaticApiError, newIdempotencyKey, paginate as paginateRows } from '../../src';
import { unwrapEnvelope } from '../../src/helpers/envelope';
import { clientFor, collect, fail, ok } from '../helpers/fake-http';

const page = (data: unknown[], meta?: Record<string, unknown>) => ok(data, meta);

/**
 * These tests script pages as wire envelopes; a generated list call resolves to the unwrapped rows
 * (with `meta`), so the page fetcher unwraps the way the transport does.
 */
const paginate = <Row>(
  fetchPage: (cursor: { pageToken?: string; offset?: number }) => Promise<unknown>,
  options?: Parameters<typeof paginateRows>[1]
) => paginateRows<Row>(async (cursor) => unwrapEnvelope(await fetchPage(cursor)), options);

describe('paginate', () => {
  it('walks token pages lazily', async () => {
    const seen: unknown[] = [];
    const pages = [
      page([1, 2], { has_more: true, next_page_token: 't1' }),
      page([3], { has_more: false }),
    ];
    const iter = paginate<number>(async (cursor) => {
      seen.push(cursor);
      return pages.shift()!;
    });
    expect(seen).toEqual([]);
    expect(await collect(iter)).toEqual([1, 2, 3]);
    expect(seen).toEqual([{}, { pageToken: 't1' }]);
  });

  it('walks offset pages', async () => {
    const seen: unknown[] = [];
    const pages = [
      page(['a'], { has_more: true, next_offset: 1 }),
      page(['b'], { has_more: false }),
    ];
    const rows = await collect(
      paginate<string>(
        async (cursor) => {
          seen.push(cursor);
          return pages.shift()!;
        },
        { mode: 'offset' }
      )
    );
    expect(rows).toEqual(['a', 'b']);
    expect(seen).toEqual([{}, { offset: 1 }]);
  });

  it('throws when has_more but the offset does not advance, after yielding the page rows', async () => {
    const pages = [
      page(['a'], { has_more: true, next_offset: 1 }),
      page(['b'], { has_more: true, next_offset: 1 }),
    ];
    const rows: string[] = [];
    await expect(
      (async () => {
        for await (const r of paginate<string>(async () => pages.shift()!, { mode: 'offset' }))
          rows.push(r);
      })()
    ).rejects.toMatchObject({ name: 'FinaticApiError', code: 'PAGINATION_STALLED' });
    expect(rows).toEqual(['a', 'b']);
  });

  it.each([
    ['missing', undefined],
    ['empty', ''],
    ['not a string', 7],
  ])('throws when has_more but the token is %s', async (_n, token) => {
    await expect(
      collect(paginate<number>(async () => page([9], { has_more: true, next_page_token: token })))
    ).rejects.toMatchObject({
      code: 'PAGINATION_STALLED',
      message: expect.stringContaining('missing'),
    });
  });

  it('throws on a token repeated on any earlier page (A, B, A) and on the start token', async () => {
    const tokens = ['A', 'B', 'A'];
    await expect(
      collect(
        paginate<number>(async () => page([1], { has_more: true, next_page_token: tokens.shift() }))
      )
    ).rejects.toMatchObject({
      code: 'PAGINATION_STALLED',
      message: expect.stringContaining('repeats'),
    });
    await expect(
      collect(
        paginate<number>(async () => page([1], { has_more: true, next_page_token: 'S' }), {
          pageToken: 'S',
          label: 'orders',
        })
      )
    ).rejects.toThrow('Listing orders failed');
  });

  it('throws when page data is present but not a list', async () => {
    await expect(
      collect(paginate<number>(async () => page({ rows: [] } as never, { has_more: false })))
    ).rejects.toMatchObject({ code: 'INVALID_PAGE' });
  });

  it('throws FinaticApiError when a later page fails', async () => {
    const pages = [
      page([1], { has_more: true, next_page_token: 't1' }),
      { trace_id: 'tr', error: { code: 'BOOM', message: 'down', status: 500 } },
    ];
    const rows: number[] = [];
    await expect(
      (async () => {
        for await (const row of paginate<number>(async () => pages.shift()!)) rows.push(row);
      })()
    ).rejects.toMatchObject({ name: 'FinaticApiError', code: 'BOOM', traceId: 'tr' });
    expect(rows).toEqual([1]);
  });

  it('wraps any generated list call', async () => {
    const { finatic, requests } = clientFor([
      { data: page(['x'], { has_more: true, next_page_token: 'p2' }) },
      { data: page(['y'], { has_more: false }) },
    ]);
    const rows = await collect(
      finatic.paginate<string>((cursor) => finatic.positions.list('acct', { ...cursor }))
    );
    expect(rows).toEqual(['x', 'y']);
    expect(requests[1]?.query.get('pageToken')).toBe('p2');
  });
});

describe('pagination iterators', () => {
  it.each([
    ['iterateOrders', 'orders'],
    ['iteratePositions', 'positions'],
    ['iterateBalances', 'balances'],
    ['iterateTransactions', 'transactions'],
  ] as const)('%s follows next_page_token', async (method, resource) => {
    const { finatic, requests } = clientFor([
      { data: page([1, 2], { has_more: true, next_page_token: 't1' }) },
      { data: page([3], { has_more: false, next_page_token: null }) },
    ]);
    const rows = await collect(finatic[method]({ accountId: 'acct', limit: 2 }));
    expect(rows).toEqual([1, 2, 3]);
    expect(requests.map((r) => r.path)).toEqual([
      `/api/v1/accounts/acct/${resource}`,
      `/api/v1/accounts/acct/${resource}`,
    ]);
    expect(requests[0]?.query.get('limit')).toBe('2');
    expect(requests[0]?.query.has('pageToken')).toBe(false);
    expect(requests[1]?.query.get('pageToken')).toBe('t1');
  });

  it('iterateOrderFills follows next_offset', async () => {
    const { finatic, requests } = clientFor([
      { data: page(['a', 'b'], { has_more: true, next_offset: 2 }) },
      { data: page(['c'], { has_more: false, next_offset: null }) },
    ]);
    const rows = await collect(
      finatic.iterateOrderFills({ accountId: 'a', orderId: 'o', limit: 2 })
    );
    expect(rows).toEqual(['a', 'b', 'c']);
    expect(requests[0]?.path).toBe('/api/v1/accounts/a/orders/o/fills');
    expect(requests[0]?.query.has('offset')).toBe(false);
    expect(requests[1]?.query.get('offset')).toBe('2');
  });

  it('iterateOrderFills throws on a non-advancing offset', async () => {
    const { finatic, requests } = clientFor([
      { data: page(['a'], { has_more: true, next_offset: 5 }) },
      { data: page(['b'], { has_more: true, next_offset: 5 }) },
    ]);
    await expect(
      collect(finatic.iterateOrderFills({ accountId: 'a', orderId: 'o' }))
    ).rejects.toThrow(/Listing order fills failed: .*does not advance/);
    expect(requests).toHaveLength(2);
  });

  it('iterateOrderFills throws on an API error', async () => {
    const { finatic } = clientFor({ status: 404, data: fail('NOT_FOUND', 'missing') });
    await expect(
      collect(finatic.iterateOrderFills({ accountId: 'a', orderId: 'o' }))
    ).rejects.toThrow(FinaticApiError);
  });

  it('labels a failure on a 2xx error envelope', async () => {
    const { finatic } = clientFor({ data: fail('NOT_FOUND', 'missing') });
    await expect(
      collect(finatic.iterateOrderFills({ accountId: 'a', orderId: 'o' }))
    ).rejects.toMatchObject({
      name: 'FinaticApiError',
      code: 'NOT_FOUND',
      message: 'Listing order fills failed: NOT_FOUND: missing',
    });
  });

  it('iterateAccountFills passes the date range and follows the token', async () => {
    const { finatic, requests } = clientFor([
      { data: page([1], { has_more: true, next_page_token: 'n' }) },
      { data: page([2], { has_more: false }) },
    ]);
    const rows = await collect(
      finatic.iterateAccountFills({ accountId: 'a', startDate: '2026-01-01', limit: 1 })
    );
    expect(rows).toEqual([1, 2]);
    expect(requests[0]?.path).toBe('/api/v1/accounts/a/fills');
    expect(requests[0]?.query.get('startDate')).toBe('2026-01-01');
    expect(requests[1]?.query.get('pageToken')).toBe('n');
  });

  it('rejects an unsupported account resource', () => {
    const { finatic } = clientFor([]);
    expect(() => finatic.iterateAccountResource('secrets', { accountId: 'a' })).toThrow(
      /Unsupported account resource/
    );
  });
});

describe('order idempotency', () => {
  const body = { order: { symbol: 'AAPL' } };

  it('rejects an empty key locally and sends nothing', () => {
    const { finatic, requests } = clientFor([]);
    expect(() => finatic.createAccountOrder({ accountId: 'a', body, idempotencyKey: '' })).toThrow(
      /idempotencyKey/
    );
    expect(() =>
      finatic.modifyAccountOrder({ accountId: 'a', orderId: 'o', body, idempotencyKey: ' ' })
    ).toThrow(/idempotencyKey/);
    expect(() =>
      finatic.cancelAccountOrder({ accountId: 'a', orderId: 'o', idempotencyKey: '' })
    ).toThrow(/idempotencyKey/);
    expect(requests).toHaveLength(0);
  });

  it('sends Idempotency-Key on place, modify and cancel and retries a 503', async () => {
    const { finatic, requests } = clientFor([
      { status: 503, data: fail('UNAVAILABLE', 'x') },
      { data: ok({}) },
      { data: ok({}) },
      { data: ok({}) },
    ]);
    const key = newIdempotencyKey();
    await finatic.createAccountOrder({ accountId: 'a', body, idempotencyKey: key });
    await finatic.modifyAccountOrder({ accountId: 'a', orderId: 'o', body, idempotencyKey: 'k2' });
    await finatic.cancelAccountOrder({ accountId: 'a', orderId: 'o', idempotencyKey: 'k3' });
    expect(requests.map((r) => r.method)).toEqual(['POST', 'POST', 'PATCH', 'DELETE']);
    expect(requests.map((r) => r.headers['idempotency-key'])).toEqual([key, key, 'k2', 'k3']);
    expect(key).toMatch(/^[0-9a-f-]{36}$/);
  });
});
