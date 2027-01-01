import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  CORE_ERROR_CODES,
  errorResponseSchema,
  successResponseSchema,
  type SuccessResponse,
} from '@basewright/contract'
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
