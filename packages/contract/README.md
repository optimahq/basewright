# @basewright/contract

How requests, responses and errors look in any HTTP API. The API and its clients
import the same schemas and types, so neither can drift from the other. A
project keeps its own endpoints, error codes and path prefix in its own package,
built on this one.

```sh
npm install @basewright/contract zod
```

`zod` is a peer dependency, so an app has one copy of it. Nothing else is
imported: the same code runs in Node, browsers and React Native.

| Entry point                   | What it holds                                                                          |
| ----------------------------- | -------------------------------------------------------------------------------------- |
| `@basewright/contract/http`   | the success and error responses, `CORE_ERROR_CODES`, validation details, `defineRoute` |
| `@basewright/contract/common` | pagination, search and sort in a query string, ids, non-empty strings, JSON, limits    |

## Endpoints

Write an endpoint's method and path once. The path's parameters come from the
pattern, so a caller cannot forget one, and each value is encoded.

```ts
import { defineRoute } from '@basewright/contract/http'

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
import { CORE_ERROR_CODES } from '@basewright/contract/http'

export const API_ERROR_CODES = {
  ...CORE_ERROR_CODES,
  INVOICE_ALREADY_PAID: 'INVOICE_ALREADY_PAID',
} as const
```

The `details` of a `VALIDATION_ERROR` are the tree that `z.treeifyError` builds;
read them with `validationErrorDetailsSchema`.

## List endpoints

```ts
import { paginationQuerySchema, searchTermQuerySchema } from '@basewright/contract/common'

export const getProjectsQuerySchema = paginationQuerySchema.extend({
  q: searchTermQuerySchema,
})
```

`page` starts at 1. `size` is 50 unless the request says otherwise, and at most 100.

## License

[MIT](LICENSE)
