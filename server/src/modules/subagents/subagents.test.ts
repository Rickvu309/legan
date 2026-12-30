import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { Hono } from 'hono'
import { newId, type Env } from '../../platform/index.ts'
import { testPlatform } from '../../platform/testing/index.ts'
import { subagents } from './index.ts'
import { createStore } from './store.ts'
import { toolsOf } from './tools.ts'

const named = newId('acct')
const platforms = await Promise.all((['off', 'list', 'on'] as const).map(mode => testPlatform({ subagents: { mode, accounts: new Set([named]) } })))
after(() => Promise.all(platforms.map(platform => platform.close())))

test('the module is on for nobody, for the named workspaces, or for everybody', () => {
  const other = newId('acct')
  assert.deepEqual(platforms.map(platform => [named, other].map(createStore(platform).on)), [[false, false], [true, false], [true, true]])
})

test('it has no tool, no address and no table yet, whatever the switch says', () => {
  for (const platform of platforms) {
    const app = new Hono<Env>()
    const handle = subagents.start(platform, () => assert.fail('it uses no other module yet'))
    handle.routes?.(app)
    handle.direct?.(app)
    assert.deepEqual([app.routes, handle.erase, toolsOf(createStore(platform), named)], [[], undefined, []])
  }
})
