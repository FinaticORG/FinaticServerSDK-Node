import errorNormalizationFixtures from '../fixtures/v1-error-normalization.json';
import { FinaticApiError, extractErrorField, successData } from '../../src';
import { fail, ok, clientFor, type Script } from '../helpers/fake-http';

interface ErrorNormalizationFixture {
  name: string;
  status: number;
  error: { category?: string; code?: string; message: string; details?: Record<string, unknown> };
  expected: { category: string; code: string };
}

function failing(script: Script) {
  return clientFor(script, { maxRetries: 0 }).finatic;
}

async function rejection(promise: Promise<unknown>): Promise<FinaticApiError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(FinaticApiError);
    return error as FinaticApiError;
  }
  throw new Error('expected the call to reject');
}

describe('typed errors', () => {
  it('parses the error envelope with status, code, field, traceId and details', async () => {
    const finatic = failing({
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
    });
    const error = await rejection(finatic.accountsApi.listAccounts());
    expect(error).toMatchObject({
      name: 'FinaticApiError',
      status: 400,
      code: 'INVALID_QUANTITY',
      message: 'quantity must be positive',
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
    const finatic = failing({
      status: 422,
      data: { detail: [{ loc: ['body', 'symbol'], msg: 'required' }] },
    });
    expect(await rejection(finatic.accountsApi.listAccounts())).toMatchObject({
      status: 422,
      field: 'body.symbol',
      category: 'VALIDATION',
    });
  });

  it('takes the field from error.details.errors[].loc (validation envelope)', async () => {
    const finatic = failing({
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
    });
    expect(await rejection(finatic.accountsApi.listAccounts())).toMatchObject({
      field: 'assetType',
      traceId: 't1',
      status: 422,
    });
  });

  it('surfaces non-envelope failures as the same error shape', async () => {
    const finatic = failing({ status: 502, data: '<html>bad gateway</html>' });
    const error = await rejection(finatic.accountsApi.listAccounts());
    expect(error.status).toBe(502);
    expect(error.message).toContain('bad gateway');
    expect(error.field).toBeNull();
    expect(error.traceId).toBeNull();
    expect(error.details).toBeNull();
  });

  it('uses the response header as trace id when the body has none', async () => {
    const finatic = failing({
      status: 422,
      headers: { 'x-request-id': 'request-123' },
      data: { message: 'missing accountId' },
    });
    expect(await rejection(finatic.accountsApi.listAccounts())).toMatchObject({
      traceId: 'request-123',
      category: 'VALIDATION',
      code: 'VALIDATION',
      message: 'missing accountId',
      status: 422,
    });
  });

  it('maps legacy codes and provider / reauth messages to categories', async () => {
    const legacy = failing({
      status: 401,
      data: { errors: [{ code: 'AUTH_ERROR', message: 'invalid api key' }] },
    });
    expect(await rejection(legacy.accountsApi.listAccounts())).toMatchObject({
      category: 'AUTHENTICATION',
      code: 'AUTH_ERROR',
    });
    const provider = failing({
      status: 502,
      headers: { 'X-Request-ID': 'provider-trace' },
      data: 'broker gateway timeout',
    });
    expect(await rejection(provider.accountsApi.listAccounts())).toMatchObject({
      category: 'PROVIDER_ERROR',
      code: 'PROVIDER_ERROR',
      traceId: 'provider-trace',
      status: 502,
    });
  });

  it.each(errorNormalizationFixtures as ErrorNormalizationFixture[])(
    'preserves API error identity for $name',
    async ({ name, status, error, expected }) => {
      const traceId = `trace-${name.replace(/ /g, '-')}`;
      const finatic = failing({
        status,
        headers: { 'x-request-id': traceId },
        data: { errors: [error] },
      });
      const thrown = await rejection(finatic.accountsApi.listAccounts());
      expect(thrown).toMatchObject({
        category: expected.category,
        code: expected.code,
        message: error.message,
        status,
        traceId,
        details: error.details ?? null,
      });
    }
  );
});

describe('envelope helpers', () => {
  it('successData unwraps the envelope of a response and of a bare envelope', async () => {
    const { finatic } = clientFor({ data: ok([{ accountId: 'a' }]) });
    const response = await finatic.accountsApi.listAccounts();
    expect(successData(response)).toEqual([{ accountId: 'a' }]);
    expect(successData(response.data)).toEqual([{ accountId: 'a' }]);
  });

  it('successData throws FinaticApiError for an error envelope on a 2xx answer', () => {
    expect(() =>
      successData({
        trace_id: 'legacy-trace-id',
        error: {
          code: 'PROVIDER_ERROR',
          message: 'Provider is temporarily unavailable',
          details: { provider: 'alpaca' },
        },
      })
    ).toThrow(
      expect.objectContaining({
        name: 'FinaticApiError',
        category: 'PROVIDER_ERROR',
        traceId: 'legacy-trace-id',
        details: { provider: 'alpaca' },
      })
    );
    expect(() => successData(fail('X', 'y') as never)).toThrow(FinaticApiError);
    expect(() => successData({ trace_id: 't' })).toThrow(/neither success nor error/);
  });
});
