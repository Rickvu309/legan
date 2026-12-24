import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { pageResolver } from '../src/lib/routeMatch.ts'
import { movedTo } from '../src/pages/router/moved.ts'
import { readPageRoutes } from './page-routes.mjs'

const resolve = pageResolver(readPageRoutes(fileURLToPath(new URL('..', import.meta.url))))

test('the old addresses of a computer belong to Router and lead to the same thing there', () => {
  const lead = (path) => {
    const hit = resolve(path)
    assert.equal(hit.route.pack, 'router', path)
    return movedTo(hit.params)
  }
  assert.equal(lead('/settings/agents/computer'), '/router')
  assert.equal(lead('/settings/computer'), '/router')
  assert.equal(lead('/settings/computer/mach_1'), '/router/computer/mach_1')
  assert.equal(lead('/settings/computer/a%2Fb'), '/router/computer/a%2Fb')
  assert.equal(resolve(lead('/settings/computer/mach_1')).params.id, 'mach_1')
  assert.equal(resolve('/settings/agents/legan').route.pack, 'settings')
})
