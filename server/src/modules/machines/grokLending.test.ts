import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { newId, type AccountId, type MachineId, type Module } from '../../platform/index.ts'
import { NO_MIGRATIONS, testApp } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { workspace } from '../workspace/index.ts'
import { LATEST_RUNNER_VERSION, machines, setPollHold, type MachinesHandle } from './index.ts'

const GROK = 'grok'
const HOLDER = '100.64.0.9:47810'
const ACCOUNT = { agent: 'claude', method: 'claude.ai', plan: 'max', label: 'm•••@e•••.com', fingerprint: 'a'.repeat(64), mark: null, address: null, expiresAt: null }

async function lending(t: TestContext) {
  let handle: MachinesHandle | undefined
  const probe: Module = {
    name: 'probe',
    migrations: NO_MIGRATIONS,
    start(_platform, use) {
      handle = use(machines)
      handle.workSwitch(async () => null)
      handle.buildGate(async () => null)
      return {}
    },
  }
  const { app, platform } = await testApp([identity, workspace, machines, probe], { grokBuild: 'open' })
  t.after(() => platform.close())
  if (!handle) throw new Error('machines did not start')
  const computers = handle
  setPollHold(platform, 0)
  const { accountId } = await testSignIn(app, platform)
  const post = (path: string, body: object, token?: string) => app.request(`/api/runner/${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) }, body: JSON.stringify(body) })
  const pair = async (name: string, owner: AccountId = accountId) => {
    const { code } = await computers.createPairingCode(accountId, owner)
    return (await (await post('pair', { code, name, os: 'Ubuntu 24.04' })).json()) as { token: string; machineId: MachineId }
  }
  const poll = async (on: { token: string }, more: object = {}) =>
    assert.equal((await post('poll', { agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.347' }], running: [], version: LATEST_RUNNER_VERSION, ...more }, on.token)).status, 200)
  const holder = async (name: string, owner?: AccountId) => {
    const on = await pair(name, owner)
    await poll(on, { accounts: [ACCOUNT], proxy: { address: HOLDER, name: null } })
    const [signIn] = await computers.signIns(platform.db, accountId, on.machineId)
    assert.ok(signIn)
    return { ...on, signIn: signIn.id }
  }
  const toGrok = async (id: string) => {
    await platform.db.query(
      `update machines_accounts set agent = $2, detected = detected || jsonb_build_object('agent', $2::text), connected = connected || jsonb_build_object('agent', $2::text) where id = $1`, [id, GROK])
  }
  const laptop = await pair('Laptop')
  await poll(laptop)
  const issue = (account: string, startedBy: AccountId = accountId) => platform.db.tx(tx => computers.grants.issue(tx, { run: newId('run'), owner: accountId, startedBy, caller: laptop.machineId, account }))
  return { holder, toGrok, issue }
}

test('a Grok Build account is never lent to another computer, and the refusal says so', async t => {
  const s = await lending(t)
  const { signIn } = await s.holder('Studio')
  assert.ok('proxy' in await s.issue(signIn), 'the same account is lent for Claude Code')
  await s.toGrok(signIn)
  const answer = await s.issue(signIn)
  assert.ok('reason' in answer, 'Grok Build’s account was lent')
  assert.equal(String(answer.reason), 'account_not_lent')
  assert.match(answer.error, /Grok Build/)
  assert.doesNotMatch(answer.error, /too old/)
  assert.match(answer.error, /^[A-Z][^]+\.$/)
  assert.doesNotMatch(answer.error, /undefined|\bgrok\b/)
})

test('a refusal to lend somebody else’s Grok Build account names neither them nor their computer', async t => {
  const s = await lending(t)
  const { signIn } = await s.holder('Mira’s Studio', newId('acct'))
  await s.toGrok(signIn)
  const answer = await s.issue(signIn)
  assert.ok('reason' in answer)
  assert.equal(answer.reason, 'not_your_source')
  assert.doesNotMatch(answer.error, /Mira|Studio|•|undefined/)
})
