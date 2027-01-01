import { z } from 'zod'
import { DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE, MAX_SEARCH_TEXT_LENGTH } from './limits.js'

// Query string helpers: every value arrives as a string, so these coerce.

export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  size: z.coerce.number().int().positive().max(MAX_PAGE_SIZE).default(DEFAULT_PAGE_SIZE),
})

export const optionalBooleanQuerySchema = z
  .enum(['true', 'false'])
  .optional()
  .transform(value => (value === undefined ? undefined : value === 'true'))

/** A free-text filter, such as `q`: trimmed, bounded, optional. */
export const searchTermQuerySchema = z.string().trim().max(MAX_SEARCH_TEXT_LENGTH).optional()

export const sortDirSchema = z.enum(['asc', 'desc'])

export type SortDir = z.output<typeof sortDirSchema>

/** The sort direction of a list endpoint: newest first unless the request says otherwise. */
export const sortDirQuerySchema = sortDirSchema.default('desc')
