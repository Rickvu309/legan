import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { Module } from '../../platform/index.ts'
import { NO_MIGRATIONS, testApp, type TestPlatformOptions } from '../../platform/testing/index.ts'
import { identity, type IdentityHandle, testSignIn } from './index.ts'

async function started(t: TestContext, options: TestPlatformOptions = {}) {
  let accounts!: IdentityHandle
  const probe: Module = {
    name: 'probe',
    migrations: NO_MIGRATIONS,
    start: (_, use) => {
      accounts = use(identity)
      return {}
    },
  }
  const { app, platform } = await testApp([identity, probe], options)
  t.after(() => platform.close())
  return { accounts, app, platform }
}

async function opened(t: TestContext, options: TestPlatformOptions) {
  const { accounts, app, platform } = await started(t, options)
  const [{ accountId: workspace }, { accountId: colleague }] = [await testSignIn(app, platform), await testSignIn(app, platform)]
  return Promise.all([workspace, colleague].map(async person => (await accounts.openAgents({ workspace, person }))('grok')))
}

test('a test platform keeps Grok Build closed, and opens it to everybody when the test asks for that', async t => {
  assert.deepEqual(await opened(t, {}), [false, false])
  assert.deepEqual(await opened(t, { grokBuild: 'open' }), [true, true])
})

test('an agent that is closed to a person is refused with its name and with what to do instead', async t => {
  const { accounts } = await started(t)
  assert.deepEqual(accounts.agentClosed('grok'), { reason: 'agent_not_open', text: 'Grok Build isn’t open to you in this workspace yet. Choose another agent.' })
})
