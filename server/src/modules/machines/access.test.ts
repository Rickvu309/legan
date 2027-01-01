import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test, type TestContext } from 'node:test'
import { newId, type MachineId, type Module } from '../../platform/index.ts'
import { NO_MIGRATIONS, testApp } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { workspace, type WorkspaceHandle } from '../workspace/index.ts'
import { machines, setPollHold, type MachinesHandle } from './index.ts'

const CALLER = '100.64.0.7'
const TABLES = ['machines_computers', 'machines_accounts', 'machines_grants']
const SIGN_IN = { agent: 'claude', method: 'claude.ai', plan: 'max', label: 'm•••@e•••.com', fingerprint: 'a'.repeat(64), expiresAt: null }
const signedIn = [{ agent: 'claude', method: 'claude.ai', fingerprint: SIGN_IN.fingerprint, expiresAt: null }]

type Machine = { token: string; machineId: MachineId }

const device = ({ token }: Machine) => ({ authorization: `Bearer ${token}` })

async function setup(t: TestContext) {
  let handles: { computers: MachinesHandle; records: WorkspaceHandle } | undefined
  const probe: Module = {
    name: 'probe',
    migrations: NO_MIGRATIONS,
    start(_platform, use) {
      handles = { computers: use(machines), records: use(workspace) }
      handles.computers.workSwitch(async () => null)
      handles.computers.buildGate(async () => null)
      handles.computers.grants.readSource(async () => null)
      return {}
    },
  }
  const { app, platform } = await testApp([identity, workspace, machines, probe])
  t.after(() => platform.close())
  if (!handles) throw new Error('machines did not start')
  const { computers, records } = handles
  setPollHold(platform, 0)
  const ask = async (method: string, path: string, headers: Record<string, string>, body?: unknown) => {
    const res = await app.request(`/api${path}`, { method, headers: { ...headers, ...(body !== undefined && { 'content-type': 'application/json' }) }, ...(body !== undefined && { body: JSON.stringify(body) }) })
    const text = await res.text()
    return { status: res.status, text, body: (text ? JSON.parse(text) : {}) as Record<string, unknown> }
  }

  async function person(email: string, names: [string, string]) {
    const owner = await testSignIn(app, platform, email)
    const pair = async (name: string) => {
      const { code } = await computers.createPairingCode(owner.accountId)
      return (await ask('POST', '/runner/pair', {}, { code, name, os: 'Linux' })).body as Machine
    }
    const [build, mac] = [await pair(names[0]), await pair(names[1])]
    await ask('POST', '/runner/poll', device(build), { agents: [], running: [] })
    await ask('POST', '/runner/poll', device(mac), { agents: [], running: [], accounts: [SIGN_IN], proxy: { address: '100.64.0.9:47810', name: null } })
    const shown = (await records.snapshot(owner.accountId)).records.find(r => r.collection === 'agentAccounts')
    const connected = await ask('POST', `/machines/${mac.machineId}/accounts`, owner.headers, { agent: SIGN_IN.agent, method: SIGN_IN.method, label: SIGN_IN.label, person: shown?.data?.['person'] ?? null })
    assert.equal(connected.status, 200, connected.text)
    const { id: account } = connected.body['account'] as { id: string }
    const granted = async () => {
      const issued = await platform.db.tx(tx => computers.grants.issue(tx, { run: newId('run'), owner: owner.accountId, startedBy: owner.accountId, caller: build.machineId, account }))
      assert.ok('proxy' in issued, JSON.stringify(issued))
      const { grant } = issued.proxy
      assert.equal((await ask('POST', '/runner/grants/open', device(build), { grant, address: CALLER })).status, 200)
      return grant
    }
    return { owner, build, mac, account, granted }
  }

  return { platform, records, ask, person }
}

test('no route, from a browser or a computer, reaches another person’s computers, accounts or grants', async t => {
  const { platform, records, ask, person } = await setup(t)
  const theirs = await person('theirs@example.com', ['Their laptop', 'Their desk'])
  const other = await person('other@example.com', ['Other laptop', 'Other desk'])
  const [used, opened] = [await theirs.granted(), await theirs.granted()]
  const session = randomUUID()
  const redeem = { grant: used, session, address: CALLER, signedIn }
  assert.equal((await ask('POST', '/runner/grants/redeem', device(theirs.mac), redeem)).status, 200)

  const state = async () => {
    const rows = await Promise.all(TABLES.map(async table => (await platform.db.query(`select to_jsonb(t) as r from ${table} t where account_id = $1 order by id`, [theirs.owner.accountId])).rows))
    return JSON.stringify([rows, await records.snapshot(theirs.owner.accountId)])
  }
  const before = await state()
  const secrets = ['Their laptop', 'Their desk', theirs.account, theirs.build.machineId, theirs.mac.machineId]
  const refused = async (method: string, path: string, headers: Record<string, string>, body: unknown, status: number) => {
    const answer = await ask(method, path, headers, body)
    assert.equal(answer.status, status, `${method} ${path}: ${answer.text}`)
    for (const secret of secrets) assert.ok(!answer.text.includes(secret), `${method} ${path} tells ${secret}`)
    assert.equal(await state(), before, `${method} ${path} changed something`)
  }

  const browser = other.owner.headers
  for (const { machineId } of [theirs.build, theirs.mac]) {
    await refused('DELETE', `/machines/${machineId}`, browser, undefined, 404)
    await refused('PUT', `/machines/${machineId}/paused`, browser, { paused: true }, 404)
    await refused('POST', `/machines/${machineId}/accounts`, browser, { agent: 'claude', method: SIGN_IN.method, label: SIGN_IN.label, person: null }, 404)
    await refused('DELETE', `/machines/${machineId}/accounts/${theirs.account}`, browser, undefined, 404)
  }
  for (const machine of [other.build, other.mac]) {
    await refused('DELETE', `/machines/${machine.machineId}/accounts/${theirs.account}`, browser, undefined, 404)
    for (const grant of [used, opened]) {
      for (const address of [CALLER, null]) await refused('POST', '/runner/grants/open', device(machine), { grant, address }, 403)
      await refused('POST', '/runner/grants/redeem', device(machine), { grant, session: randomUUID(), address: CALLER }, 403)
      await refused('POST', '/runner/grants/redeem', device(machine), { ...redeem, grant }, 403)
    }
    await refused('POST', '/runner/grants/beat', device(machine), { session }, 403)
    await refused('POST', '/runner/grants/handover', device(machine), { session }, 403)
    await refused('POST', '/runner/grants/finish', device(machine), { session }, 204)
  }
  await refused('GET', '/machines', browser, undefined, 200)
  await refused('GET', '/runner/accounts', device(other.mac), undefined, 200)
  assert.equal((await ask('POST', '/runner/grants/beat', device(theirs.mac), { session })).status, 200)
})

test('a device token is no browser sign-in, and a browser sign-in is no device token', async t => {
  const { ask, person } = await setup(t)
  const { owner, mac, account } = await person('one@example.com', ['Laptop', 'Desk'])
  const forBrowsers: Array<[string, string, unknown?]> = [
    ['GET', '/machines'], ['POST', '/machines/pairing', {}], ['DELETE', `/machines/${mac.machineId}`], ['PUT', `/machines/${mac.machineId}/paused`, { paused: true }], ['DELETE', `/machines/${mac.machineId}/accounts/${account}`],
  ]
  for (const [method, path, body] of forBrowsers) for (const headers of [device(mac), {}]) assert.equal((await ask(method, path, headers, body)).status, 401, `${method} ${path}`)
  const forDevices: Array<[string, string, unknown?]> = [
    ['POST', '/runner/poll', { agents: [], running: [] }], ['GET', '/runner/me'], ['DELETE', '/runner/me'], ['GET', '/runner/accounts'], ['DELETE', '/runner/accounts/claude'],
    ...['open', 'redeem', 'beat', 'handover', 'finish'].map((step): [string, string, unknown] => ['POST', `/runner/grants/${step}`, {}]),
  ]
  for (const [method, path, body] of forDevices) {
    assert.equal((await ask(method, path, owner.headers, body)).status, 401, `${method} ${path}`)
    assert.equal((await ask(method, path, { ...owner.headers, ...device(mac) }, body)).status, 403, `${method} ${path} with both`)
  }
})
