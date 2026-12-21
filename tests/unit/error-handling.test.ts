import {
  ApiError,
  FinaticError,
  ValidationError,
  handleError,
} from '../../src/utils/error-handling';

describe('handleError', () => {
  it('maps 422 to ValidationError and carries parsed fields and trace id', () => {
    const err = handleError({
      response: {
        status: 422,
        data: {
          error: {
            type: 'validation_error',
            code: 'invalid_request',
            message: 'bad order',
            details: { a: 1 },
            fields: [{ path: 'quantity', message: 'must be positive', code: 'min' }, {}],
          },
          meta: { trace_id: 'trace-1' },
        },
      },
    });
    expect(err).toBeInstanceOf(ValidationError);
    const v = err as ValidationError;
    expect(v.statusCode).toBe(422);
    expect(v.message).toBe('bad order');
    expect(v.requestId).toBe('trace-1');
    expect(v.finatic?.code).toBe('invalid_request');
    expect(v.finatic?.fields).toEqual([
      { path: 'quantity', message: 'must be positive', code: 'min' },
      { path: '', message: '', code: undefined },
    ]);
  });

  it('maps other 4xx/5xx to ApiError, preferring error.trace_id over the request id arg', () => {
    const err = handleError(
      { statusCode: 503, data: { error: { message: 'down', trace_id: 't9' } } },
      'req'
    );
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).statusCode).toBe(503);
    expect((err as ApiError).requestId).toBe('t9');
  });

  it('falls back to the request id argument when no trace id is present', () => {
    const err = handleError({ status: 404, message: 'nope' }, 'req-7') as ApiError;
    expect(err).toBeInstanceOf(ApiError);
    expect(err.requestId).toBe('req-7');
    expect(err.message).toBe('nope');
  });

  it('returns a plain FinaticError for non-HTTP failures and keeps the original error', () => {
    const original = new Error('socket hang up');
    const err = handleError(original);
    expect(err).toBeInstanceOf(FinaticError);
    expect(err).not.toBeInstanceOf(ApiError);
    expect(err.message).toBe('socket hang up');
    expect((err as FinaticError).originalError).toBe(original);
    expect(err.name).toBe('FinaticError');
  });

  it('does not treat sub-400 status as an API error', () => {
    expect(handleError({ status: 302, message: 'moved' })).not.toBeInstanceOf(ApiError);
  });

  it('handles an undefined input', () => {
    expect(handleError(undefined).message).toBe('Unknown error');
  });
});
