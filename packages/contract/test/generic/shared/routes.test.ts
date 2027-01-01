import assert from 'node:assert/strict'
import { test } from 'node:test'
import { defineRoute, type ApiRoute } from '@basewright/contract'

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
