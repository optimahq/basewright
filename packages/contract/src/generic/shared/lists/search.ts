import { z } from 'zod'

/** A free-text filter of a list, such as `q`. */
export const MAX_SEARCH_TEXT_LENGTH = 255

/** A free-text filter, such as `q`: trimmed, bounded, optional. */
export const searchTermQuerySchema = z.string().trim().max(MAX_SEARCH_TEXT_LENGTH).optional()
