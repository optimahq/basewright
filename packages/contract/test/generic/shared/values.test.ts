import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  jsonObjectSchema,
  jsonValueSchema,
  nonEmptyStringSchema,
  uuidParamSchema,
} from '@basewright/contract'
import type { ZodType } from 'zod'

function rejects(schema: ZodType, ...values: unknown[]) {
  for (const value of values) {
    assert.equal(schema.safeParse(value).success, false, JSON.stringify(value))
  }
}

test('an id, and a text that is not empty', () => {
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
