import type { RequestHandler } from 'express'
import { routeNotFound } from '../../generic/server/index.js'

/** Answers a request that no route took. Goes after every route. */
export function notFoundHandler(): RequestHandler {
  return (req, _res, next) => next(routeNotFound(req.method, req.originalUrl))
}
