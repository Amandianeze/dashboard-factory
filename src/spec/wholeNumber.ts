import { z } from 'zod';

/**
 * A whole number. Zod 4's `.int()` reports a fraction as a type error, and a type error stops the
 * cross-reference checks, so the author would see the other errors only on the next run.
 * A refinement lets them run (`multipleOf(1)` would too, but it accepts 3.999999999999999);
 * the metadata keeps `"type": "integer"` in the JSON Schema.
 */
export const WholeNumber = () =>
  z
    .number()
    .refine(Number.isInteger, { error: 'expected a whole number' })
    .meta({ type: 'integer' });
