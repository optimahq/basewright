import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
  MAX_SEARCH_TEXT_LENGTH,
  jsonObjectSchema,
  jsonValueSchema,
  nonEmptyStringSchema,
  optionalBooleanQuerySchema,
  paginationQuerySchema,
  searchTermQuerySchema,
  sortDirQuerySchema,
  sortDirSchema,
  uuidParamSchema,
} from '@basewright/contract/common'
import type { ZodType } from 'zod'

function rejects(schema: ZodType, ...values: unknown[]) {
  for (const value of values) {
    assert.equal(schema.safeParse(value).success, false, JSON.stringify(value))
  }
}

test('pagination reads strings, fills in what is missing and has a limit', () => {
  assert.deepEqual(paginationQuerySchema.parse({}), { page: 1, size: DEFAULT_PAGE_SIZE })
  assert.deepEqual(paginationQuerySchema.parse({ page: '3', size: `${MAX_PAGE_SIZE}` }), {
    page: 3,
    size: MAX_PAGE_SIZE,
  })
  rejects(
    paginationQuerySchema,
    { page: '0' },
    { page: '1.5' },
    { page: 'x' },
    { size: '0' },
    { size: `${MAX_PAGE_SIZE + 1}` },
  )
})

test('a boolean in a query string is the word true or false', () => {
  assert.equal(optionalBooleanQuerySchema.parse('true'), true)
  assert.equal(optionalBooleanQuerySchema.parse('false'), false)
  assert.equal(optionalBooleanQuerySchema.parse(undefined), undefined)
  rejects(optionalBooleanQuerySchema, '1', '', 'TRUE', true)
})

test('a search term is trimmed, and bounded after that', () => {
  const longest = 'a'.repeat(MAX_SEARCH_TEXT_LENGTH)
  assert.equal(searchTermQuerySchema.parse(` ${longest} `), longest)
  assert.equal(searchTermQuerySchema.parse(undefined), undefined)
  rejects(searchTermQuerySchema, `${longest}a`)
})

test('a sort direction, an id and a text that is not empty', () => {
  assert.equal(sortDirSchema.parse('desc'), 'desc')
  rejects(sortDirSchema, 'DESC', undefined)
  assert.equal(sortDirQuerySchema.parse(undefined), 'desc')
  assert.equal(sortDirQuerySchema.parse('asc'), 'asc')

  const id = '3f2a9c1e-5b7d-4e8a-9c21-7d4e5f6a8b90'
  assert.equal(uuidParamSchema.parse(id), id)
  rejects(uuidParamSchema, '1', '', id.slice(1))

  assert.equal(nonEmptyStringSchema.parse(' a '), 'a')
  rejects(nonEmptyStringSchema, '', '  ', null)
})

test('JSON is any value JSON can hold, and an object is never an array', () => {
  const value = { a: [1, null, { b: true }], c: 'd' }
  assert.deepEqual(jsonValueSchema.parse(value), value)
  assert.deepEqual(jsonObjectSchema.parse(value), value)
  rejects(jsonValueSchema, undefined, { a: undefined }, () => {}, Number.NaN)
  rejects(jsonObjectSchema, [1], null, 'text')
})
