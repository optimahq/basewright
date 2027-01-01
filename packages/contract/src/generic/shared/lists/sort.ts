import { z } from 'zod'

export const sortDirSchema = z.enum(['asc', 'desc'])

export type SortDir = z.output<typeof sortDirSchema>

/** The sort direction of a list endpoint: newest first unless the request says otherwise. */
export const sortDirQuerySchema = sortDirSchema.default('desc')
