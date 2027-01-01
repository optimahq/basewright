import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  CORE_ERROR_CODES,
  defineRoute,
  errorResponseSchema,
  successResponseSchema,
  validationErrorDetailsSchema,
  type ApiRoute,
  type CoreErrorCode,
  type SuccessResponse,
} from '@basewright/contract/http'
import { z } from 'zod'

const meta = { requestId: 'req-1', timestamp: '2026-12-20T10:00:00.000Z' }
const pagination = {
  page: 1,
  size: 50,
  total: 1,
  totalPages: 1,
  hasNextPage: false,
  hasPreviousPage: false,
}

test('a success wraps the data of its endpoint', () => {
  const schema = successResponseSchema(z.array(z.string()))
  const page: SuccessResponse<string[]> = {
    success: true,
    data: ['a'],
    message: 'Found',
    meta: { ...meta, pagination },
  }
  assert.deepEqual(schema.parse(page), page)

  for (const [why, body] of Object.entries({
    'other data': { success: true, data: [1], meta },
    'no metadata': { success: true, data: ['a'] },
    'an error': { success: false, data: ['a'], meta },
    'a bad timestamp': { success: true, data: ['a'], meta: { ...meta, timestamp: 'today' } },
    'page 0': {
      success: true,
      data: ['a'],
      meta: { ...meta, pagination: { ...pagination, page: 0 } },
    },
  })) {
    assert.equal(schema.safeParse(body).success, false, why)
  }
})

test('an error is read even when its code is newer than this package', () => {
  const error = (code: unknown) => ({
    success: false,
    error: { code, message: 'No', details: { any: ['thing'] } },
    meta,
  })
  for (const code of [CORE_ERROR_CODES.NOT_FOUND, 'A_CODE_FROM_A_LATER_VERSION']) {
    assert.deepEqual(errorResponseSchema.parse(error(code)), error(code))
  }
  assert.equal(errorResponseSchema.safeParse(error(404)).success, false)
  assert.equal(errorResponseSchema.safeParse({ success: false, meta }).success, false)
})

test('each core code is its own name, and a project adds to them', () => {
  for (const [name, code] of Object.entries(CORE_ERROR_CODES)) assert.equal(name, code)

  const codes = { ...CORE_ERROR_CODES, INVOICE_PAID: 'INVOICE_PAID' } as const
  const known: CoreErrorCode = codes.NOT_FOUND
  // @ts-expect-error A project's code is not a core one.
  const own: CoreErrorCode = codes.INVOICE_PAID
  assert.deepEqual([known, own], ['NOT_FOUND', 'INVOICE_PAID'])
})

test('the validation details read the tree z.treeifyError builds, sent as JSON', () => {
  const result = z.object({ tags: z.array(z.string()) }).safeParse({ tags: ['a', 1] })
  assert.ok(result.error)
  const sent: unknown = JSON.parse(JSON.stringify(z.treeifyError(result.error)))

  const tags = validationErrorDetailsSchema.parse(sent).properties?.tags
  assert.equal(tags?.items?.[0], null)
  assert.equal(tags?.items?.[1]?.errors.length, 1)
  assert.equal(validationErrorDetailsSchema.safeParse({ errors: 'text' }).success, false)
})

test('a route builds the path of a request from its pattern', () => {
  const list = defineRoute('GET', '/projects')
  assert.deepEqual([list.method, list.pattern, list.path()], ['GET', '/projects', '/projects'])

  const photo = defineRoute('DELETE', '/projects/:projectId/photos/:photoId')
  assert.equal(photo.pattern, '/projects/:projectId/photos/:photoId')
  assert.equal(photo.path({ projectId: 'p1', photoId: '2' }), '/projects/p1/photos/2')

  // A slash in a value stays inside its segment.
  const byName = defineRoute('GET', '/tags/:name/uses')
  assert.equal(byName.path({ name: 'a/b 1?' }), '/tags/a%2Fb%201%3F/uses')
})

test('the types hold a caller to the parameters of the path', () => {
  const list = defineRoute('GET', '/projects')
  const get = defineRoute('GET', '/projects/:projectId')
  const method: 'GET' = get.method
  const any: ApiRoute[] = [list, get]
  assert.deepEqual([method, any.length], ['GET', 2])

  // Never called: only the type check reads these.
  const mistakes = () => {
    // @ts-expect-error The path needs its parameter.
    get.path()
    // @ts-expect-error The parameter has another name.
    get.path({ id: 'p1' })
    // @ts-expect-error This path has no parameters.
    list.path({ projectId: 'p1' })
    // @ts-expect-error A pattern starts with a slash.
    defineRoute('GET', 'projects')
    // @ts-expect-error Not a method of the contract.
    defineRoute('FETCH', '/projects')
  }
  assert.equal(typeof mistakes, 'function')
})
