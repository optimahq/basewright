import { CORE_ERROR_CODES } from '../shared/index.js'
import { HttpError } from './http-error.js'

// The errors a server sends by itself, the same whatever framework it runs on.

const CODES: Record<number, string> = {
  401: CORE_ERROR_CODES.UNAUTHORIZED,
  403: CORE_ERROR_CODES.FORBIDDEN,
  404: CORE_ERROR_CODES.NOT_FOUND,
  429: CORE_ERROR_CODES.TOO_MANY_REQUESTS,
}

/** A request the framework refused with a 4xx, before any handler. */
export function refusedRequest(status: number, message?: string): HttpError {
  return new HttpError({
    status,
    code: CODES[status] ?? CORE_ERROR_CODES.BAD_REQUEST,
    ...(message === undefined ? {} : { message }),
  })
}

export function routeNotFound(method: string, url: string): HttpError {
  return new HttpError({
    status: 404,
    code: CORE_ERROR_CODES.NOT_FOUND,
    message: `Route ${method} ${url} was not found`,
  })
}

/** What the client learns of an error nobody expected. */
export function unexpectedError(): HttpError {
  return new HttpError({
    status: 500,
    code: CORE_ERROR_CODES.INTERNAL_ERROR,
    message: 'Unexpected server error',
  })
}
