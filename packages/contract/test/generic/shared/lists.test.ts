import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
  MAX_SEARCH_TEXT_LENGTH,
  optionalBooleanQuerySchema,
  paginationQuerySchema,
  searchTermQuerySchema,
  sortDirQuerySchema,
  sortDirSchema,
} from '@basewright/contract'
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

test('a search term is trimmed, and bounded after that', () => {
  const longest = 'a'.repeat(MAX_SEARCH_TEXT_LENGTH)
  assert.equal(searchTermQuerySchema.parse(` ${longest} `), longest)
  assert.equal(searchTermQuerySchema.parse(undefined), undefined)
  rejects(searchTermQuerySchema, `${longest}a`)
})

test('a sort direction is asc or desc, and newest first by default', () => {
  assert.equal(sortDirSchema.parse('desc'), 'desc')
  rejects(sortDirSchema, 'DESC', undefined)
  assert.equal(sortDirQuerySchema.parse(undefined), 'desc')
  assert.equal(sortDirQuerySchema.parse('asc'), 'asc')
})

test('a boolean in a query string is the word true or false', () => {
  assert.equal(optionalBooleanQuerySchema.parse('true'), true)
  assert.equal(optionalBooleanQuerySchema.parse('false'), false)
  assert.equal(optionalBooleanQuerySchema.parse(undefined), undefined)
  rejects(optionalBooleanQuerySchema, '1', '', 'TRUE', true)
})
