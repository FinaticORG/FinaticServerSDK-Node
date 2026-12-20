/**
 * Input validation with zod, shared by both TypeScript SDKs.
 *
 * The one SDK-specific part is the error type: strict mode throws the SDK's own `ValidationError`, so each SDK
 * passes a factory from its thin `src/utils/validation.ts` adapter (which keeps the public `validateParams`
 * signature, typed with that SDK's `SdkConfig`).
 */

import * as z from 'zod';

/** The two `SdkConfig` flags validation reads; every SDK's `SdkConfig` satisfies it. */
export interface ValidationConfig {
  validationEnabled?: boolean | undefined;
  validationStrict?: boolean | undefined;
}

/**
 * Validate parameters using a zod schema. Disabled = the params as given; enabled and invalid = a warning
 * and the params as given, or (strict) the error `createError` builds from the message.
 */
export function validateParamsWith<T>(
  schema: z.ZodSchema<T>,
  params: unknown,
  config: ValidationConfig | undefined,
  createError: (message: string) => Error
): T {
  if (!config?.validationEnabled) {
    return params as T;
  }

  try {
    return schema.parse(params);
  } catch (error: unknown) {
    if (error instanceof z.ZodError) {
      const message = `Validation failed: ${error.issues.map((e: z.ZodIssue) => `${e.path.join('.')}: ${e.message}`).join(', ')}`;

      if (config?.validationStrict) {
        throw createError(message);
      } else {
        console.warn(`[Validation Warning] ${message}`);
        return params as T;
      }
    }
    throw error;
  }
}

/**
 * Create a number schema with min/max constraints.
 */
export function numberSchema(min?: number, max?: number, defaultVal?: number) {
  let schema = z.number();
  if (min !== undefined) schema = schema.min(min);
  if (max !== undefined) schema = schema.max(max);
  if (defaultVal !== undefined) {
    // Use .default() which automatically makes the field optional
    // This avoids the ZodUnion issue with .optional().default()
    schema = (schema as any).default(defaultVal);
  }
  return schema;
}

/**
 * Create a string schema with length constraints.
 */
export function stringSchema(min?: number, max?: number, defaultVal?: string) {
  let schema = z.string();
  if (min !== undefined) schema = schema.min(min);
  if (max !== undefined) schema = schema.max(max);
  if (defaultVal !== undefined) {
    // Use .default() which automatically makes the field optional
    // This avoids the ZodUnion issue with .optional().default()
    schema = (schema as any).default(defaultVal);
  }
  return schema;
}
