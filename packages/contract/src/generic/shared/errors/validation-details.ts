import { z } from 'zod'

export type ValidationErrorTree = {
  errors: string[]
  properties?: Record<string, ValidationErrorTree> | undefined
  items?: (ValidationErrorTree | null)[] | undefined
}

/**
 * `error.details` of `VALIDATION_ERROR`: the tree `z.treeifyError` builds, with
 * each field's messages under `properties` (object keys) or `items` (array
 * indexes). An array index with no error is `null`.
 */
export const validationErrorDetailsSchema: z.ZodType<ValidationErrorTree> = z.lazy(() =>
  z.object({
    errors: z.array(z.string()),
    properties: z.record(z.string(), validationErrorDetailsSchema).optional(),
    items: z.array(validationErrorDetailsSchema.nullable()).optional(),
  }),
)
