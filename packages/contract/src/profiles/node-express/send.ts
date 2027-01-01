import { randomUUID } from 'node:crypto'
import type { Response } from 'express'
import { Reply, errorBody, successBody, type HttpError } from '../../generic/server/index.js'

const REQUEST_ID_HEADER = 'x-request-id'

/**
 * The id of the request: the one the project's own middleware put on the
 * response, or a new one. Never read from the request, which anyone can write.
 */
export function requestIdOf(res: Response): string {
  const existing = res.getHeader(REQUEST_ID_HEADER)
  if (typeof existing === 'string' && existing) return existing

  const requestId = randomUUID()
  if (!res.headersSent) res.setHeader(REQUEST_ID_HEADER, requestId)
  return requestId
}

/** Sends what a handler returned: nothing is a 204, and a Reply says more than its data. */
export function sendResult(res: Response, result: unknown) {
  if (result === undefined) {
    res.status(204).end()
    return
  }
  const answer = result instanceof Reply ? result : new Reply(result, {})
  res.status(answer.options.status ?? 200).json(successBody(answer, requestIdOf(res)))
}

export function sendError(res: Response, error: HttpError) {
  res.status(error.status).json(errorBody(error, requestIdOf(res)))
}
