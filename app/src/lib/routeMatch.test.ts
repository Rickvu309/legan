import assert from 'node:assert/strict'
import test from 'node:test'
import { match, pageResolver } from './routeMatch.ts'

test('literal paths take priority and ties follow declaration order', () => {
  const first = { path: '/:team//issues' }, second = { path: '/my/:page' }, exact = { path: '/my/issues' }
  const routes = Object.freeze([first, second, exact])
  const resolve = pageResolver(routes)
  assert.equal(resolve('//my/issues/')?.route, exact)
  assert.equal(pageResolver(routes.slice(0, 2))('/my/issues')?.route, first)
  assert.equal(resolve('/my/other')?.route, second)
  assert.equal(resolve('/my/issues/more'), null)
})

test('each resolution decodes fresh parameters the same way as a single match', () => {
  const route = { path: '/doc/:id' }
  const resolve = pageResolver([route, { path: '/' }])
  const hit = resolve('/doc/a%2Fb')
  assert.equal(resolve('/doc/%'), null)
  assert.deepEqual(resolve('/doc/b')?.params, match(route.path, '/doc/b'))
  assert.deepEqual(hit, { route, params: { id: 'a/b' } })
  assert.equal(resolve('//')?.route.path, '/')
})
