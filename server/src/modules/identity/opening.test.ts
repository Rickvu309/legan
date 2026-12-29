import assert from 'node:assert/strict'
import { test } from 'node:test'
import { loadConfig, newId, type Module } from '../../platform/index.ts'
import { NO_MIGRATIONS, TEST_SITE_ORIGIN, testApp } from '../../platform/testing/index.ts'
import { identity, type IdentityHandle, testSignIn } from './index.ts'

const read = (env: Record<string, string>) => loadConfig({ DATABASE_URL: 'unused', SITE_ORIGIN: TEST_SITE_ORIGIN, ...env }).openAgents
const workspace = newId('acct')
const listed = { GROK_BUILD_ACCOUNTS: workspace }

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
  const unused = () => assert.fail('no creation times needed')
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

test('both stored creation times count at the opening instant, including for a guest', async t => {
  let accounts!: IdentityHandle
  const probe: Module = { name: 'probe', migrations: NO_MIGRATIONS, start: (_, use) => {
    accounts = use(identity)
    return {}
  } }
  const { app, platform } = await testApp([identity, probe])
  t.after(() => platform.close())
  const { accountId: old } = await testSignIn(app, platform)
  platform.clock.advance(1)
  const now = platform.clock.now()
  const { accountId: person } = await testSignIn(app, platform)
  platform.config.openAgents = read({ GROK_BUILD: 'on', GROK_BUILD_OPENS: now.toISOString().replace('Z', '+00:00') })
  await platform.db.tx(async tx => {
    const allowed = async () => (await accounts.openAgents({ workspace: old, person }, tx))('grok')
    assert.equal(await allowed(), false)
    await tx.query('insert into identity_workspaces (account_id, slug, name, created_at, updated_at) values ($1, $1, $1, $2, $2)', [old, now])
    assert.equal(await allowed(), true)
    assert.equal((await accounts.openAgents({ workspace: old, person: old }, tx))('grok'), false)
    await tx.query("update identity_workspaces set created_at = created_at - interval '1 millisecond' where account_id = $1", [old])
    assert.equal(await allowed(), false)
    platform.config.openAgents = read({ GROK_BUILD: 'list', GROK_BUILD_ACCOUNTS: old })
    assert.equal((await accounts.openAgents({ workspace: old, person: old }, tx))('grok'), true)
  })
})
