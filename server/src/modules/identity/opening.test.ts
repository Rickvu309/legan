import assert from 'node:assert/strict'
import { test } from 'node:test'
import { loadConfig, newId, type Module } from '../../platform/index.ts'
import { NO_MIGRATIONS, TEST_SITE_ORIGIN, testApp } from '../../platform/testing/index.ts'
import { identity, type IdentityHandle, testSignIn } from './index.ts'

const read = (env: Record<string, string | undefined>) => loadConfig({ DATABASE_URL: 'unused', SITE_ORIGIN: TEST_SITE_ORIGIN, ...env }).openAgents
const workspace = newId('acct')
const listed = { GROK_BUILD_ACCOUNTS: workspace }
const unused = () => assert.fail('no creation times needed')

test('only a full opening time with a zone enables new workspaces', () => {
  const now = new Date().toISOString()
  for (const value of ['', 'unknown', now.slice(0, -1), now.slice(0, 10), now.replace('Z', '+29:00')]) {
    assert.throws(() => read({ GROK_BUILD: 'on', GROK_BUILD_OPENS: value }), /GROK_BUILD_OPENS/)
  }
  assert.throws(() => read({ ...listed, GROK_BUILD: 'on' }), /GROK_BUILD_OPENS/)
  assert.throws(() => read({ GROK_BUILD: 'yes' }), /GROK_BUILD/)
  assert.throws(() => read({ GROK_BUILD_ACCOUNTS: 'unknown' }), /GROK_BUILD_ACCOUNTS/)
})

test('off and empty lists stay closed, and only listed workspaces open without an age check', async () => {
  for (const env of [{}, listed, { GROK_BUILD: 'off', ...listed }, { GROK_BUILD: 'list' }, { GROK_BUILD: 'list', GROK_BUILD_ACCOUNTS: '' }]) {
    assert.equal((await read(env)(workspace, unused))('grok'), false)
  }
  for (const env of [{ GROK_BUILD: 'list' }, { GROK_BUILD: 'on', GROK_BUILD_OPENS: new Date().toISOString() }]) {
    assert.equal((await read({ ...env, ...listed })(workspace, unused))('grok'), true)
  }
})

test('closed workspaces keep other agents in reports including missing and unchecked programs', async () => {
  const open = await read({})(workspace, async () => true)
  for (const problem of [null, 'missing', 'unchecked']) {
    const programs = ['claude', 'grok', 'codex'].map(id => ({ id, problem }))
    assert.deepEqual(programs.filter(item => open(item.id)), [programs[0], programs[2]])
  }
})

async function opening(t: test.TestContext) {
  let accounts!: IdentityHandle
  const probe: Module = {
    name: 'probe',
    migrations: NO_MIGRATIONS,
    start: (_, use) => {
      accounts = use(identity)
      return {}
    },
  }
  const { app, platform } = await testApp([identity, probe])
  t.after(() => platform.close())
  const { accountId: old } = await testSignIn(app, platform)
  platform.clock.advance(1)
  const now = platform.clock.now()
  const { accountId: person } = await testSignIn(app, platform)
  platform.config.openAgents = read({ GROK_BUILD: 'on', GROK_BUILD_OPENS: now.toISOString().replace('Z', '+00:00') })
  const check = (starter: typeof person, created: Date) => platform.db.tx(async tx => {
    const reader = { workspace: old, person: starter }
    await tx.query('insert into identity_workspaces (account_id, slug, name, created_at, updated_at) values ($1, $1, $1, $2, $2)', [old, created])
    return (await accounts.openAgents(reader, tx))('grok')
  })
  return { accounts, platform, check, old, person, now, earlier: new Date(now.getTime() - 1) }
}

test('a listed workspace admits an earlier starter until the list closes', async t => {
  const { accounts, platform, check, old, earlier } = await opening(t)
  platform.config.openAgents = read({ GROK_BUILD: 'list', GROK_BUILD_ACCOUNTS: old })
  assert.equal(await check(old, earlier), true)
  platform.config.openAgents = read({ GROK_BUILD: 'off', GROK_BUILD_ACCOUNTS: old })
  assert.equal((await accounts.openAgents({ workspace: old, person: old }))('grok'), false)
})

test('a new workspace stays closed for an earlier starter', async t => {
  const { check, old, now } = await opening(t)
  assert.equal(await check(old, now), false)
})

test('a new guest cannot open an earlier unlisted workspace', async t => {
  const { check, person, earlier } = await opening(t)
  assert.equal(await check(person, earlier), false)
})

test('a workspace and guest account created exactly at the opening qualify', async t => {
  const { accounts, check, old, person, now } = await opening(t)
  assert.equal((await accounts.openAgents({ workspace: old, person }))('grok'), false)
  assert.equal(await check(person, now), true)
})
