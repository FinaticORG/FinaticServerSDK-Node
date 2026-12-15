import { AxiosError, AxiosHeaders, type AxiosInstance, type AxiosRequestConfig } from 'axios';

import { FinaticApiError, extractErrorField, newIdempotencyKey, paginate } from '../../src/index';
import type { SdkConfig } from '../../src/config';
import { V1Wrapper } from '../../src/wrappers/v1';

const config: SdkConfig = {
  apiEnvironment: 'live',
  baseUrl: 'https://api.test',
  timeout: 1000,
  headers: {},
  logLevel: 'error',
  structuredLogging: false,
  logRequestBody: false,
  logResponseBody: false,
  logRequestId: true,
  validationEnabled: true,
  validationStrict: false,
  sessionContextStorage: 'memory',
};

type Reply = { status: number; data: unknown };

function wrapperFor(replies: Reply[]) {
  const requests: AxiosRequestConfig[] = [];
  const client = {
    request: jest.fn(async (request: AxiosRequestConfig) => {
      requests.push(request);
      const reply = replies.shift() ?? { status: 200, data: { data: [], errors: [] } };
      if (reply.status < 400) return { data: reply.data, status: reply.status };
      throw new AxiosError('failed', 'ERR_BAD_RESPONSE', request as never, undefined, {
        status: reply.status,
        statusText: '',
        data: reply.data,
        headers: new AxiosHeaders({}),
        config: request as never,
      });
    }),
  } as unknown as AxiosInstance;
  return {
    requests,
    wrapper: new V1Wrapper('fntc_key', config, client, { sleep: async () => {}, random: () => 0 }),
  };
}

async function collect<T>(iter: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const row of iter) out.push(row);
  return out;
}

describe('typed errors', () => {
  it('parses the error envelope with status, code, field, traceId and details', async () => {
    const { wrapper } = wrapperFor([
      {
        status: 400,
        data: {
          error: {
            type: 'validation',
            code: 'INVALID_QUANTITY',
            message: 'quantity must be positive',
            status: 400,
            details: { field: 'order.quantity', min: 1 },
          },
          trace_id: 'trace-1',
        },
      },
    ]);
    const result = await wrapper.getAccount('a');
    const error = result.errors[0]!;
    expect(error).toMatchObject({
      status: 400,
      code: 'INVALID_QUANTITY',
      message: 'quantity must be positive',
      field: 'order.quantity',
      traceId: 'trace-1',
      details: { field: 'order.quantity', min: 1 },
    });
    const typed = FinaticApiError.fromV1Error(error, result.traceId);
    expect(typed).toBeInstanceOf(Error);
    expect(typed).toMatchObject({
      name: 'FinaticApiError',
      status: 400,
      code: 'INVALID_QUANTITY',
      field: 'order.quantity',
      traceId: 'trace-1',
      details: { field: 'order.quantity', min: 1 },
    });
  });

  it('extracts the field in contract order', () => {
    expect(extractErrorField({ field: 'a', details: { field: 'b' } })).toBe('a');
    expect(extractErrorField({ details: { field: 'b' } })).toBe('b');
    expect(extractErrorField({ fields: [{ path: 'c.d', message: 'x' }] })).toBe('c.d');
    expect(extractErrorField({}, { detail: [{ loc: ['body', 'order', 'qty'], msg: 'x' }] })).toBe(
      'body.order.qty'
    );
    expect(extractErrorField({ message: 'm' })).toBeNull();
    expect(extractErrorField({ field: ' ' })).toBeNull();
  });

  it('takes the field from a 422 detail[].loc envelope', async () => {
    const { wrapper } = wrapperFor([
      { status: 422, data: { detail: [{ loc: ['body', 'symbol'], msg: 'required' }] } },
    ]);
    const error = (await wrapper.getAccount('a')).errors[0]!;
    expect(error).toMatchObject({ status: 422, field: 'body.symbol', category: 'VALIDATION' });
  });

  it('takes the field from error.details.errors[].loc (validation envelope)', async () => {
    const { wrapper } = wrapperFor([
      {
        status: 422,
        data: {
          trace_id: 't1',
          error: {
            type: 'VALIDATION',
            code: 'VALIDATION_ERROR',
            message: 'Invalid order payload for broker: assetType: Field required',
            status: 422,
            details: { errors: [{ type: 'missing', loc: ['assetType'], msg: 'Field required' }] },
          },
        },
      },
    ]);
    const result = await wrapper.getAccount('a');
    const typed = FinaticApiError.fromV1Error(result.errors[0]!, result.traceId);
    expect(typed).toMatchObject({ field: 'assetType', traceId: 't1', status: 422 });
  });

  it('surfaces non-envelope failures as the same error shape', async () => {
    const { wrapper } = wrapperFor(
      Array.from({ length: 4 }, () => ({ status: 502, data: '<html>bad gateway</html>' }))
    );
    const result = await wrapper.getAccount('a');
    const typed = FinaticApiError.fromV1Error(result.errors[0]!, result.traceId);
    expect(typed.status).toBe(502);
    expect(typed.message).toContain('bad gateway');
    expect(typed.field).toBeNull();
    expect(typed.traceId).toBeNull();
    expect(typed.details).toBeNull();
  });
});

describe('paginate', () => {
  const ok = (data: any[], meta?: Record<string, unknown>) => ({
    traceId: null,
    data,
    errors: [],
    ...(meta ? { meta } : {}),
  });

  it('walks token pages lazily', async () => {
    const seen: unknown[] = [];
    const pages = [
      ok([1, 2], { has_more: true, next_page_token: 't1' }),
      ok([3], { has_more: false }),
    ];
    const iter = paginate<number>(async (cursor) => {
      seen.push(cursor);
      return pages.shift()!;
    });
    expect(seen).toEqual([]);
    expect(await collect(iter)).toEqual([1, 2, 3]);
    expect(seen).toEqual([{}, { pageToken: 't1' }]);
  });

  it('walks offset pages and stops when the offset does not advance', async () => {
    const seen: unknown[] = [];
    const pages = [
      ok(['a'], { has_more: true, next_offset: 1 }),
      ok(['b'], { has_more: true, next_offset: 1 }),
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

  it('stops on a repeated or empty token', async () => {
    let calls = 0;
    const repeated = await collect(
      paginate<number>(async () => {
        calls += 1;
        return ok([calls], { has_more: true, next_page_token: 'same' });
      })
    );
    expect(repeated).toEqual([1, 2]);
    const empty = await collect(
      paginate<number>(async () => ok([9], { has_more: true, next_page_token: '' }))
    );
    expect(empty).toEqual([9]);
  });

  it('throws FinaticApiError when a later page fails', async () => {
    const pages = [
      ok([1], { has_more: true, next_page_token: 't1' }),
      {
        traceId: 'tr',
        data: null,
        errors: [{ category: 'INTERNAL' as const, code: 'BOOM', message: 'down', status: 500 }],
      },
    ];
    const rows: number[] = [];
    await expect(
      (async () => {
        for await (const row of paginate<number>(async () => pages.shift()!)) rows.push(row);
      })()
    ).rejects.toMatchObject({ name: 'FinaticApiError', code: 'BOOM', status: 500, traceId: 'tr' });
    expect(rows).toEqual([1]);
  });

  it('wraps any list call: iterateOrders delegates to it', async () => {
    const { wrapper, requests } = wrapperFor([
      { status: 200, data: { data: [{ id: 1 }], meta: { has_more: true, next_page_token: 'p2' } } },
      { status: 200, data: { data: [{ id: 2 }], meta: { has_more: false } } },
    ]);
    const rows = await collect(wrapper.iterateOrders({ accountId: 'acct' }));
    expect(rows).toEqual([{ id: 1 }, { id: 2 }]);
    expect(requests[1]?.params).toEqual({ pageToken: 'p2' });
    const generic = wrapperFor([{ status: 200, data: { data: ['x'], meta: { has_more: false } } }]);
    expect(
      await collect(
        paginate<string>((cursor) =>
          generic.wrapper.listPositions<string[]>({ accountId: 'acct', ...cursor })
        )
      )
    ).toEqual(['x']);
  });
});

describe('order idempotency', () => {
  const body = { order: { symbol: 'AAPL' } };

  it('rejects an empty key locally and sends nothing', () => {
    const { wrapper, requests } = wrapperFor([]);
    expect(() => wrapper.createAccountOrder({ accountId: 'a', body, idempotencyKey: '' })).toThrow(
      /idempotencyKey/
    );
    expect(() =>
      wrapper.modifyAccountOrder({ accountId: 'a', orderId: 'o', body, idempotencyKey: ' ' })
    ).toThrow(/idempotencyKey/);
    expect(() =>
      wrapper.cancelAccountOrder({ accountId: 'a', orderId: 'o', idempotencyKey: '' })
    ).toThrow(/idempotencyKey/);
    expect(requests).toHaveLength(0);
  });

  it('sends Idempotency-Key on place, modify and cancel and retries a 503', async () => {
    const { wrapper, requests } = wrapperFor([
      { status: 503, data: { errors: [{ code: 'UNAVAILABLE', message: 'x' }] } },
      { status: 200, data: { data: { ok: true }, errors: [] } },
      { status: 200, data: { data: {}, errors: [] } },
      { status: 200, data: { data: {}, errors: [] } },
    ]);
    const key = newIdempotencyKey();
    const placed = await wrapper.createAccountOrder({ accountId: 'a', body, idempotencyKey: key });
    expect(placed.errors).toEqual([]);
    await wrapper.modifyAccountOrder({ accountId: 'a', orderId: 'o', body, idempotencyKey: 'k2' });
    await wrapper.cancelAccountOrder({ accountId: 'a', orderId: 'o', idempotencyKey: 'k3' });
    expect(requests.map((r) => r.method)).toEqual(['POST', 'POST', 'PATCH', 'DELETE']);
    expect(requests.map((r) => (r.headers as Record<string, string>)['Idempotency-Key'])).toEqual([
      key,
      key,
      'k2',
      'k3',
    ]);
    expect(key).toMatch(/^[0-9a-f-]{36}$/);
  });
});
