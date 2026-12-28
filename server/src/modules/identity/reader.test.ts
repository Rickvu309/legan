import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Module } from '../../platform/index.ts'
import { NO_MIGRATIONS, testApp } from '../../platform/testing/index.ts'
import { identity, testSignIn } from './index.ts'

test('the reader names the signed-in person and their workspace', async t => {
  const probe: Module = {
    name: 'probe',
    migrations: NO_MIGRATIONS,
    start(_platform, use) {
      const handle = use(identity)
      return {
        routes(app) {
          app.get('/reader', async c => c.json(await handle.requireReader(c)))
        },
      }
    },
  }
  const { app, platform } = await testApp([identity, probe])
  t.after(() => platform.close())
  const { accountId, headers } = await testSignIn(app, platform)
  assert.equal((await app.request('/api/reader')).status, 401)
  assert.deepEqual(await (await app.request('/api/reader', { headers })).json(), { workspace: accountId, person: accountId })
})
