// The node-express profile on a real Express server, asked over HTTP.
import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import { test, type TestContext } from 'node:test'
import { nonEmptyStringSchema, paginationQuerySchema } from '@basewright/contract/common'
import {
  defineRoute,
  errorResponseSchema,
  successResponseSchema,
  validationErrorDetailsSchema,
} from '@basewright/contract/http'
import {
  HttpError,
  errorHandler,
  mountRoute,
  notFoundHandler,
  reply,
  type ErrorHandlerOptions,
} from '@basewright/contract/node-express'
import express, { Router, type IRouter, type RequestHandler } from 'express'
import { z } from 'zod'

const ROUTES = {
  list: defineRoute('GET', '/projects'),
  create: defineRoute('POST', '/projects'),
  get: defineRoute('GET', '/projects/:projectId'),
  update: defineRoute('PATCH', '/projects/:projectId'),
  replace: defineRoute('PUT', '/projects/:projectId'),
  delete: defineRoute('DELETE', '/projects/:projectId'),
} as const
const params = z.object({ projectId: z.coerce.number().int() })
const body = z.object({ name: nonEmptyStringSchema })

type Setup = {
  before?: RequestHandler
  mapError?: NonNullable<ErrorHandlerOptions['mapError']>
}

// Serves what MOUNT adds under /api; returns a fetch for it, and what was reported.
async function serve(t: TestContext, mount: (router: IRouter) => void, setup: Setup = {}) {
  const reported: { error: unknown; requestId: string }[] = []
  const app = express()
  if (setup.before) app.use(setup.before)
  app.use(express.json({ limit: 100 }))
  const router = Router()
  mount(router)
  app.use('/api', router)
  app.use(notFoundHandler())
  app.use(
    errorHandler({
      ...(setup.mapError ? { mapError: setup.mapError } : {}),
      report: (error, { requestId }) => reported.push({ error, requestId }),
    }),
  )

  const server = app.listen(0, '127.0.0.1')
  await new Promise(resolve => server.once('listening', resolve))
  t.after(() => server.close())
  const { port } = server.address() as AddressInfo

  const request = async (method: string, path: string, text?: string) => {
    const response = await fetch(`http://127.0.0.1:${port}/api${path}`, {
      method,
      ...(text === undefined
        ? {}
        : { body: text, headers: { 'content-type': 'application/json' } }),
    })
    const raw = await response.text()
    return { status: response.status, headers: response.headers, raw }
  }
  return { request, reported }
}

type Answer = { status: number; headers: Headers; raw: string }
const successOf = ({ raw }: Answer) => successResponseSchema(z.unknown()).parse(JSON.parse(raw))
function errorOf({ raw, headers }: Answer) {
  const { error, meta } = errorResponseSchema.parse(JSON.parse(raw))
  assert.equal(headers.get('x-request-id'), meta.requestId)
  return error
}

test('a handler gets what the schemas made of the request, on every method', async t => {
  const { request } = await serve(t, router => {
    mountRoute(router, ROUTES.list, { query: paginationQuerySchema }, ({ query }) => query)
    mountRoute(router, ROUTES.get, { params }, ({ params }) => params.projectId + 1)
    mountRoute(router, ROUTES.create, { body }, async ({ body }) => body.name)
    mountRoute(router, ROUTES.replace, { params, body }, input => [input.params, input.body])
    mountRoute(router, ROUTES.update, {}, input => Object.keys(input))
  })
  const data = async (...args: Parameters<typeof request>) => successOf(await request(...args)).data

  assert.deepEqual(await data('GET', '/projects?size=10'), { page: 1, size: 10 })
  assert.equal(await data('GET', '/projects/41'), 42)
  assert.equal(await data('POST', '/projects', '{"name":" a ","other":1}'), 'a')
  assert.deepEqual(await data('PUT', '/projects/1', '{"name":"b"}'), [
    { projectId: 1 },
    { name: 'b' },
  ])
  // What no schema checks is not handed over as if it were.
  assert.deepEqual(await data('PATCH', '/projects/1', '{"name":"b"}'), ['req', 'res'])
})

test('a handler can return a status, a message and a page, or nothing', async t => {
  const pagination = { page: 2, size: 10, total: 21 }
  const { request } = await serve(t, router => {
    mountRoute(router, ROUTES.create, {}, () => reply({ id: 1 }, { status: 201, message: 'Made' }))
    mountRoute(router, ROUTES.list, {}, () => reply([], { pagination }))
    mountRoute(router, ROUTES.get, {}, () => null)
    mountRoute(router, ROUTES.delete, {}, async () => {})
    mountRoute(router, ROUTES.update, {}, ({ res }) => {
      res.type('text').send('its own answer')
    })
  })

  const created = await request('POST', '/projects')
  assert.equal(created.status, 201)
  assert.equal(successOf(created).message, 'Made')
  assert.deepEqual(successOf(created).data, { id: 1 })

  const list = successOf(await request('GET', '/projects'))
  assert.deepEqual(list.meta.pagination, {
    ...pagination,
    totalPages: 3,
    hasNextPage: true,
    hasPreviousPage: true,
  })
  assert.equal(successOf(await request('GET', '/projects/1')).data, null)

  const deleted = await request('DELETE', '/projects/1')
  assert.deepEqual([deleted.status, deleted.raw], [204, ''])
  assert.equal((await request('PATCH', '/projects/1')).raw, 'its own answer')
})

test('a request that fails its check is a 400 that says where', async t => {
  const { request, reported } = await serve(t, router => {
    const handler = () => assert.fail('the handler ran')
    mountRoute(router, ROUTES.list, { query: paginationQuerySchema }, handler)
    mountRoute(router, ROUTES.replace, { params, body }, handler)
  })
  for (const [method, path, text, source, field] of [
    ['GET', '/projects?page=0', undefined, 'query', 'page'],
    ['PUT', '/projects/x', '{"name":"a"}', 'params', 'projectId'],
    ['PUT', '/projects/1', '{"name":""}', 'body', 'name'],
  ] as const) {
    const answer = await request(method, path, text)
    assert.equal(answer.status, 400, source)
    const { code, message, details } = errorOf(answer)
    assert.deepEqual([code, message], ['VALIDATION_ERROR', `Request ${source} validation failed`])
    assert.ok(validationErrorDetailsSchema.parse(details).properties?.[field]?.errors.length)
  }
  assert.equal(errorOf(await request('PUT', '/projects/1')).code, 'VALIDATION_ERROR')
  assert.deepEqual(reported, [])
})

test('a request Express cannot read is the client’s mistake, not a 500', async t => {
  const { request, reported } = await serve(t, router => {
    mountRoute(router, ROUTES.create, { body }, () => null)
    mountRoute(router, ROUTES.get, {}, () => null)
  })
  for (const [method, path, text, status, message] of [
    ['POST', '/projects', '{"name":', 400, 'Request body could not be parsed'],
    ['POST', '/projects', `{"name":"${'a'.repeat(200)}"}`, 413, 'Request body is too large'],
    ['GET', '/projects/%E0', undefined, 400, 'Bad Request'],
  ] as const) {
    const answer = await request(method, path, text)
    assert.equal(answer.status, status)
    assert.deepEqual(errorOf(answer), { code: 'BAD_REQUEST', message })
  }
  assert.deepEqual(reported, [])
})

test('middleware runs before the checks', async t => {
  const order: string[] = []
  const { request } = await serve(t, router => {
    const signIn: RequestHandler = (req, _res, next) => {
      order.push('sign-in')
      if (req.query.user) next()
      else next(new HttpError({ status: 401, code: 'UNAUTHORIZED' }))
    }
    const second: RequestHandler = (_req, _res, next) => {
      order.push('second')
      next()
    }
    mountRoute(router, ROUTES.get, { params }, signIn, second, ({ params }) => {
      order.push('handler')
      return params
    })
  })

  const signedOut = await request('GET', '/projects/x')
  assert.equal(signedOut.status, 401)
  assert.deepEqual(errorOf(signedOut), { code: 'UNAUTHORIZED', message: 'Unauthorized' })
  assert.equal((await request('GET', '/projects/1?user=me')).status, 200)
  assert.deepEqual(order, ['sign-in', 'sign-in', 'second', 'handler'])
})

test('an HttpError, and an error the project maps to one, are sent as they say', async t => {
  class RowMissing extends Error {}
  const { request, reported } = await serve(
    t,
    router => {
      mountRoute(router, ROUTES.create, {}, () => {
        throw new HttpError({
          status: 409,
          code: 'NAME_TAKEN',
          message: 'Taken',
          details: { a: 1 },
        })
      })
      mountRoute(router, ROUTES.get, {}, async () => {
        throw new RowMissing()
      })
    },
    {
      mapError: error =>
        error instanceof RowMissing
          ? new HttpError({ status: 404, code: 'NOT_FOUND', message: 'No such project' })
          : undefined,
    },
  )
  const taken = await request('POST', '/projects')
  assert.equal(taken.status, 409)
  assert.deepEqual(errorOf(taken), { code: 'NAME_TAKEN', message: 'Taken', details: { a: 1 } })

  const missing = await request('GET', '/projects/1')
  assert.equal(missing.status, 404)
  assert.deepEqual(errorOf(missing), { code: 'NOT_FOUND', message: 'No such project' })
  assert.deepEqual(reported, [])
})

test('an unknown error is reported, and the client learns nothing but the id', async t => {
  const secret = new Error('password=hunter2')
  // What a failed call to another service throws: its 404 is not ours.
  const upstream = Object.assign(new Error('GET https://internal/ failed'), { status: 404 })
  const thrown = [secret, upstream, 'a string', undefined]
  const { request, reported } = await serve(t, router => {
    mountRoute(router, ROUTES.get, { params }, ({ params }) => {
      throw thrown[params.projectId]
    })
  })
  // `next(undefined)` is no error to Express, so a rejection with nothing is its own.
  for (const index of [0, 1, 2, 3]) {
    const answer = await request('GET', `/projects/${index}`)
    assert.equal(answer.status, 500)
    assert.deepEqual(errorOf(answer), {
      code: 'INTERNAL_ERROR',
      message: 'Unexpected server error',
    })
    assert.equal(reported[index]?.requestId, answer.headers.get('x-request-id'))
  }
  assert.deepEqual(
    reported.slice(0, 3).map(({ error }) => error),
    thrown.slice(0, 3),
  )
})

test('an error after the response began cuts it short, and is reported', async t => {
  const { request, reported } = await serve(t, router => {
    mountRoute(router, ROUTES.list, {}, ({ res }) => {
      res.write('part')
      throw new Error('late')
    })
  })
  await assert.rejects(request('GET', '/projects'))
  assert.equal(reported.length, 1)
})

test('an unknown path is a 404', async t => {
  const { request } = await serve(t, () => {})
  const answer = await request('GET', '/nowhere')
  assert.equal(answer.status, 404)
  assert.deepEqual(errorOf(answer), {
    code: 'NOT_FOUND',
    message: 'Route GET /api/nowhere was not found',
  })
})

test('the request id is the one the project set, and never the client’s', async t => {
  const mount = (router: IRouter) => mountRoute(router, ROUTES.list, {}, () => null)
  const own = await serve(t, mount, {
    before: (_req, res, next) => {
      res.setHeader('x-request-id', 'req-1')
      next()
    },
  })
  assert.equal(successOf(await own.request('GET', '/projects')).meta.requestId, 'req-1')

  const none = await serve(t, mount)
  const answers = [await none.request('GET', '/projects'), await none.request('GET', '/projects')]
  const ids = answers.map(answer => successOf(answer).meta.requestId)
  assert.notEqual(ids[0], ids[1])
  assert.deepEqual(
    answers.map(({ headers }) => headers.get('x-request-id')),
    ids,
  )
})

test('the types hold a route to its path and its schemas', () => {
  // Never called: only the type check reads these.
  const mistakes = (router: IRouter) => {
    mountRoute(router, ROUTES.get, { params }, ({ params }) => {
      const id: number = params.projectId
      return id
    })
    // @ts-expect-error The schema names another parameter than the path.
    mountRoute(router, ROUTES.get, { params: z.object({ id: z.string() }) }, () => null)
    // @ts-expect-error No schema checks the body.
    mountRoute(router, ROUTES.create, {}, ({ body }) => body)
    // @ts-expect-error A route without a handler.
    mountRoute(router, ROUTES.list, {})
  }
  assert.equal(typeof mistakes, 'function')
})
