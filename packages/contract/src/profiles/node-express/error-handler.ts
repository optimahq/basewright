import type { ErrorRequestHandler, Request } from 'express'
import { HttpError, refusedRequest, unexpectedError } from '../../generic/server/index.js'
import { requestIdOf, sendError } from './send.js'

export type ErrorHandlerOptions = {
  /** Turns an error of the project, such as its database's, into the one to send. */
  mapError?: (error: unknown) => HttpError | undefined
  /** Gets each error nobody expected. The client only learns the request's id. */
  report: (error: unknown, context: { req: Request; requestId: string }) => void
}

/** Turns every error into the standard error response. Goes last in the app. */
export function errorHandler({ mapError, report }: ErrorHandlerOptions): ErrorRequestHandler {
  return (error: unknown, req, res, next) => {
    const known =
      error instanceof HttpError ? error : (mapError?.(error) ?? refusedByExpress(error))
    if (!known) report(error, { req, requestId: requestIdOf(res) })

    // Part of a response is out: Express can only cut the connection.
    if (res.headersSent) next(error)
    else sendError(res, known ?? unexpectedError())
  }
}

const MESSAGES: Record<string, string> = {
  'entity.parse.failed': 'Request body could not be parsed',
  'entity.too.large': 'Request body is too large',
}

// A request Express or its body parser refused. Theirs carry `expose`, or are
// the URIError of a path that cannot be decoded. A 4xx `status` alone is not
// enough: the error of a failed call to another service has one too.
function refusedByExpress(error: unknown): HttpError | undefined {
  if (!(error instanceof Error)) return undefined
  const { status, expose, type } = error as { status?: unknown; expose?: unknown; type?: unknown }
  if (typeof status !== 'number' || status < 400 || status > 499) return undefined
  if (expose !== true && !(error instanceof URIError)) return undefined
  return refusedRequest(status, MESSAGES[String(type)])
}
