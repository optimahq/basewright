import { z } from 'zod'

export const paginationSchema = z.object({
  page: z.number().int().min(1),
  size: z.number().int().min(1),
  total: z.number().int().min(0),
  totalPages: z.number().int().min(0),
  hasNextPage: z.boolean(),
  hasPreviousPage: z.boolean(),
})

export type Pagination = z.output<typeof paginationSchema>

/** `meta` on every response, success or error. `pagination` only on the list endpoints. */
export const responseMetadataSchema = z.object({
  requestId: z.string(),
  timestamp: z.iso.datetime(),
  pagination: paginationSchema.optional(),
})

export type ResponseMetadata = z.output<typeof responseMetadataSchema>

/** The envelope of every 2xx response with a body, around the endpoint's own `data` schema. */
export const successResponseSchema = <T extends z.ZodType>(dataSchema: T) =>
  z.object({
    success: z.literal(true),
    data: dataSchema,
    message: z.string().optional(),
    meta: responseMetadataSchema,
  })

export type SuccessResponse<T> = {
  success: true
  data: T
  message?: string
  meta: ResponseMetadata
}

/**
 * The envelope of every error. `code` is parsed as any string, not as one of
 * the known codes: an installed client must still read an error whose code is
 * newer than its copy of the contract. Compare it with the project's own list,
 * which starts from `CORE_ERROR_CODES`.
 */
export const errorResponseSchema = z.object({
  success: z.literal(false),
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: z.unknown().optional(),
  }),
  meta: responseMetadataSchema,
})

export type ErrorResponse = z.output<typeof errorResponseSchema>
