# @basewright/contract

How requests, responses and errors look in any HTTP API. The API and its clients
import the same schemas and types, so neither can drift from the other. A
project keeps its own endpoints, error codes and path prefix in its own package,
built on this one.

```sh
npm install @basewright/contract zod
```

`zod` is a peer dependency, so an app has one copy of it. `@basewright/contract`
imports nothing else: the same code runs in Node, browsers and React Native.

| Entry point                         | For                     | What it holds                                                                     |
| ----------------------------------- | ----------------------- | --------------------------------------------------------------------------------- |
| `@basewright/contract`              | the API and its clients | responses, errors, `defineRoute`, lists (pages, search, sorting), ids, text, JSON |
| `@basewright/contract/node-express` | the API only            | serves the endpoints with Express 5                                               |

The source has the same two halves:

```text
src/
  generic/          the same for every project
    shared/         the API and its clients: @basewright/contract
    server/         any JSON API over HTTP on Node, whatever the framework
  profiles/         one folder per framework
    node-express/   @basewright/contract/node-express
```

Imports go one way: a profile uses `server` and `shared`, `server` uses `shared`,
and no profile uses another. `server` is not an entry point: each profile exports
the parts an API needs, such as `HttpError`.

## Endpoints

Write an endpoint's method and path once. The path's parameters come from the
pattern, so a caller cannot forget one, and each value is encoded.

```ts
import { defineRoute } from '@basewright/contract'

export const PROJECT_ROUTES = {
  list: defineRoute('GET', '/projects'),
  get: defineRoute('GET', '/projects/:projectId'),
} as const

PROJECT_ROUTES.get.path({ projectId: 'a/b' }) // '/projects/a%2Fb'
```

The server mounts `PROJECT_ROUTES.get.pattern`, and a client requests
`PROJECT_ROUTES.get.path(…)`. Neither includes a prefix such as `/api`.

## Responses

```jsonc
// 2xx: successResponseSchema(dataSchema)
{ "success": true, "data": {}, "meta": { "requestId": "…", "timestamp": "…" } }

// Anything else: errorResponseSchema
{
  "success": false,
  "error": { "code": "NOT_FOUND", "message": "Project not found" },
  "meta": { "requestId": "…", "timestamp": "…" },
}
```

A list also sends `meta.pagination`. `error.code` is read as any string, so an
installed client still understands an error with a code newer than it is.

## Error codes

Start from the codes every API has, and add the project's own:

```ts
import { CORE_ERROR_CODES } from '@basewright/contract'

export const API_ERROR_CODES = {
  ...CORE_ERROR_CODES,
  INVOICE_ALREADY_PAID: 'INVOICE_ALREADY_PAID',
} as const
```

The `details` of a `VALIDATION_ERROR` are the tree that `z.treeifyError` builds;
read them with `validationErrorDetailsSchema`.

## List endpoints

```ts
import { paginationQuerySchema, searchTermQuerySchema } from '@basewright/contract'

export const getProjectsQuerySchema = paginationQuerySchema.extend({
  q: searchTermQuerySchema,
})
```

`page` starts at 1. `size` is 50 unless the request says otherwise, and at most 100.

## Serving them with Express

Only the API imports `@basewright/contract/node-express`. It needs Express 5:

```sh
npm install express
npm install --save-dev @types/express
```

```ts
import {
  errorHandler,
  HttpError,
  mountRoute,
  notFoundHandler,
  reply,
} from '@basewright/contract/node-express'

const router = Router()

mountRoute(
  router,
  PROJECT_ROUTES.get,
  { params: projectParamsSchema },
  requireUser,
  async ({ params }) => {
    const project = await projects.find(params.projectId)
    if (!project)
      throw new HttpError({ status: 404, code: 'NOT_FOUND', message: 'Project not found' })
    return project
  },
)

mountRoute(
  router,
  PROJECT_ROUTES.create,
  { body: createProjectBodySchema },
  requireUser,
  async ({ body, req }) =>
    reply(await projects.create(body, req.user), { status: 201, message: 'Project created' }),
)

app.use(express.json())
app.use('/api', router)
app.use(notFoundHandler())
app.use(
  errorHandler({
    mapError: error =>
      error instanceof RowMissing ? new HttpError({ status: 404, code: 'NOT_FOUND' }) : undefined,
    report: (error, { requestId }) => logger.error({ err: error, requestId }),
  }),
)
```

- **`mountRoute`** runs the middleware first, then checks `params`, `query` and
  `body` with the schemas it is given. A request that fails is a 400 with
  `VALIDATION_ERROR`. The handler gets the checked values, `req` and `res`.
- **A route's path is complete**, so mount every router at the API's prefix. Pass
  middleware such as sign-in to each `mountRoute`: `router.use(…)` would run it
  for the routes of other routers too.
- **What the handler returns** is the response's `data`. Return `reply(data, …)`
  to add a `status`, a `message` or `pagination: { page, size, total }`, and
  nothing for a 204. For a file or a stream, answer with `res`.
- **`HttpError`** is sent as it is. `mapError` turns the project's own errors into
  one. Broken JSON, a body that is too large and a bad path are 4xx by themselves.
- **Any other error** goes to `report`, and the client gets a 500 that says
  nothing about it.
- **The request's id** in `meta` is the `x-request-id` header that the project's
  middleware set on the response, or a new one.

Sign-in, CORS, rate limits and logging stay the project's own.

## License

[MIT](LICENSE)
