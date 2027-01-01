import { z } from 'zod'
import { CORE_ERROR_CODES, type PathParams } from '../shared/index.js'
import { HttpError } from './http-error.js'

const SOURCES = ['params', 'query', 'body'] as const

/** What to check before the handler runs. `params` names every parameter of the path. */
export type RequestSchemas<Pattern extends string = string> = {
  params?: z.ZodType<unknown, Record<keyof PathParams<Pattern>, unknown>>
  query?: z.ZodType
  body?: z.ZodType
}

/** The checked parts of a request, and only those. */
export type CheckedRequest<Schemas> = {
  [Source in keyof Schemas]: z.output<Schemas[Source]>
}

/** Reads each part of REQUEST with its schema; the first one that fails is thrown. */
export async function checkRequest<Schemas extends RequestSchemas>(
  request: Record<(typeof SOURCES)[number], unknown>,
  schemas: Schemas,
): Promise<CheckedRequest<Schemas>> {
  const checked: Record<string, unknown> = {}
  for (const source of SOURCES) {
    const schema = schemas[source]
    if (!schema) continue

    const result = await schema.safeParseAsync(request[source])
    if (!result.success) {
      throw new HttpError({
        status: 400,
        code: CORE_ERROR_CODES.VALIDATION_ERROR,
        message: `Request ${source} validation failed`,
        details: z.treeifyError(result.error),
      })
    }
    checked[source] = result.data
  }
  return checked as CheckedRequest<Schemas>
}
