import { z } from 'zod';

/**
 * A whole number. Zod 4's `.int()` reports a fraction as a type error, and a type error stops the
 * cross-reference checks, so the author would see the other errors only on the next run.
 * `multipleOf` lets them run; the metadata keeps `"type": "integer"` in the JSON Schema.
 */
export const WholeNumber = () =>
  z.number().multipleOf(1, 'expected a whole number').meta({ type: 'integer' });
