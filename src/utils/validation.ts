/**
 * Input validation utility with zod package (Phase 2B).
 *
 * The logic is shared with the other TypeScript SDK (src/core/validation.ts); this adapter keeps the public
 * `validateParams` signature (typed with this SDK's `SdkConfig`) and strict mode throws this SDK's `ValidationError`.
 */

import * as z from 'zod';
import type { SdkConfig } from '../config';
import { numberSchema, stringSchema, validateParamsWith } from '../core/validation';
// Import ValidationError but don't re-export to avoid duplicate exports
import { ValidationError as _ValidationError } from './error-handling';

export { numberSchema, stringSchema };

/**
 * Validate parameters using zod schema.
 */
export function validateParams<T>(schema: z.ZodSchema<T>, params: unknown, config?: SdkConfig): T {
  return validateParamsWith(schema, params, config, (message) => new _ValidationError(message));
}
