import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  CORE_ERROR_CODES,
  validationErrorDetailsSchema,
  type CoreErrorCode,
} from '@basewright/contract'
import { z } from 'zod'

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
