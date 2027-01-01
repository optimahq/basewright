import { z } from 'zod'

/** A yes or no in a query string, where it arrives as a word. */
export const optionalBooleanQuerySchema = z
  .enum(['true', 'false'])
  .optional()
  .transform(value => (value === undefined ? undefined : value === 'true'))
