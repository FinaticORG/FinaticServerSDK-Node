/**
 * Pins the behaviour of src/utils/validation.ts (identical in both TypeScript SDKs):
 * validateParams modes and the schema helpers. Holds before and after the code moves into src/core.
 */
import * as z from 'zod';

import { ValidationError, FinaticError } from '../../src/utils/error-handling';
import { numberSchema, stringSchema, validateParams } from '../../src/utils/validation';

const schema = z.object({ symbol: z.string(), qty: z.number() });
const bad = { symbol: 1, qty: 'x' };

describe('validateParams', () => {
  afterEach(() => jest.restoreAllMocks());

  it('returns params untouched when validation is not enabled (no config, or flag off)', () => {
    expect(validateParams(schema, bad)).toBe(bad);
    expect(validateParams(schema, bad, {} as any)).toBe(bad);
    expect(validateParams(schema, bad, { validationEnabled: false, validationStrict: true } as any)).toBe(bad);
  });

  it('returns the parsed value (defaults and stripping applied) when enabled and valid', () => {
    const withDefault = z.object({ a: z.string(), b: z.number().default(7) });
    const out = validateParams(withDefault, { a: 'x', extra: 1 }, { validationEnabled: true } as any);
    expect(out).toEqual({ a: 'x', b: 7 });
  });

  it('warns and returns the original params when enabled, invalid and not strict', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const out = validateParams(schema, bad, { validationEnabled: true } as any);
    expect(out).toBe(bad);
    expect(warn).toHaveBeenCalledTimes(1);
    const text = String(warn.mock.calls[0]![0]);
    expect(text.startsWith('[Validation Warning] Validation failed: ')).toBe(true);
    expect(text).toContain('symbol: ');
    expect(text).toContain('qty: ');
  });

  it("throws the SDK's own ValidationError (422) when strict", () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    let caught: any;
    try {
      validateParams(schema, bad, { validationEnabled: true, validationStrict: true } as any);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(ValidationError);
    expect(caught).toBeInstanceOf(FinaticError);
    expect(caught.name).toBe('ValidationError');
    expect(caught.statusCode).toBe(422);
    expect(caught.message.startsWith('Validation failed: ')).toBe(true);
    expect(caught.message).toContain('symbol: ');
    expect(caught.message).toContain(', qty: ');
    expect(warn).not.toHaveBeenCalled();
  });

  it('joins nested paths with dots', () => {
    const nested = z.object({ legs: z.array(z.object({ side: z.string() })) });
    expect(() =>
      validateParams(nested, { legs: [{ side: 1 }] }, { validationEnabled: true, validationStrict: true } as any)
    ).toThrow(/legs\.0\.side: /);
  });

  it('rethrows errors that are not zod validation errors', () => {
    const boom = new Error('boom');
    const throwing = {
      parse: () => {
        throw boom;
      },
    } as unknown as z.ZodSchema<unknown>;
    expect(() => validateParams(throwing, {}, { validationEnabled: true, validationStrict: true } as any)).toThrow(boom);
  });
});

describe('schema helpers', () => {
  it('numberSchema applies min, max and an optional default', () => {
    const s = numberSchema(1, 5);
    expect(s.parse(3)).toBe(3);
    expect(s.safeParse(0).success).toBe(false);
    expect(s.safeParse(6).success).toBe(false);
    expect(numberSchema().parse(-100)).toBe(-100);
    expect(numberSchema(0, 10, 4).parse(undefined)).toBe(4);
    expect(numberSchema(0, 10, 4).parse(9)).toBe(9);
    expect(numberSchema(0, 10, 0).parse(undefined)).toBe(0);
  });

  it('stringSchema applies min, max and an optional default', () => {
    const s = stringSchema(2, 4);
    expect(s.parse('abc')).toBe('abc');
    expect(s.safeParse('a').success).toBe(false);
    expect(s.safeParse('abcde').success).toBe(false);
    expect(stringSchema().parse('')).toBe('');
    expect(stringSchema(1, 9, 'dflt').parse(undefined)).toBe('dflt');
    expect(stringSchema(0, 9, '').parse(undefined)).toBe('');
  });
});
