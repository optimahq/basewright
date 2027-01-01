import type { IRouter, Request, RequestHandler, Response } from 'express'
import type { ApiRoute, HttpMethod } from '../../generic/shared/index.js'
import {
  checkRequest,
  type CheckedRequest,
  type RequestSchemas,
} from '../../generic/server/index.js'
import { sendResult } from './send.js'

/** The checked parts of the request. An unchecked one is only in `req`. */
export type HandlerInput<Schemas> = CheckedRequest<Schemas> & { req: Request; res: Response }

/** Returns the response's data, a `reply(…)`, or nothing for a 204. */
export type RouteHandler<Schemas> = (input: HandlerInput<Schemas>) => unknown

const METHODS = {
  GET: 'get',
  POST: 'post',
  PUT: 'put',
  PATCH: 'patch',
  DELETE: 'delete',
} as const satisfies Record<HttpMethod, keyof IRouter>

/**
 * Serves ROUTE on ROUTER. The middleware runs first, so a caller it turns away
 * never learns what the request should have held; then the request is checked,
 * and the handler gets what the schemas made of it.
 */
export function mountRoute<
  const Pattern extends string,
  const Schemas extends RequestSchemas<Pattern>,
>(
  router: IRouter,
  route: ApiRoute<HttpMethod, Pattern>,
  schemas: Schemas,
  ...handlers: [...middleware: RequestHandler[], handler: RouteHandler<Schemas>]
): void {
  const middleware = handlers.slice(0, -1) as RequestHandler[]
  const handler = handlers.at(-1) as RouteHandler<Schemas>

  // Express passes a rejection on to the error handler.
  router[METHODS[route.method]](route.pattern, ...middleware, async (req, res) => {
    const checked = await checkRequest(req, schemas)
    const result = await handler({ ...checked, req, res })
    if (!res.headersSent) sendResult(res, result)
  })
}
