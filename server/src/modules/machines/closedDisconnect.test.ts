import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { MachineId, Module } from '../../platform/index.ts'
import { NO_MIGRATIONS, testApp } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { workspace, type Snapshot, type WorkspaceHandle } from '../workspace/index.ts'
import { LATEST_RUNNER_VERSION, machines, setPollHold, type MachinesHandle } from './index.ts'

const PAGE = { 'x-legan-agents': 'claude,codex,grok' }
const PROGRAM = { id: 'grok', name: 'Grok Build', version: '1.0.121' }
const signIn = (letter: string) => ({ agent: 'grok', method: 'grok.com', plan: null, label: null, fingerprint: letter.repeat(64), mark: null, address: null, expiresAt: null })

async function threeComputers(t: TestContext) {
  let handles: { computers: MachinesHandle; records: WorkspaceHandle } | undefined
  const probe: Module = {
    name: 'probe',
    migrations: NO_MIGRATIONS,
    start(_platform, use) {
      handles = { computers: use(machines), records: use(workspace) }
      return {}
    },
  }
  const { app, platform } = await testApp([identity, workspace, machines, probe])
  t.after(() => platform.close())
  if (!handles) throw new Error('machines did not start')
  const { computers, records } = handles
  setPollHold(platform, 0)
  const close = (closed: boolean) => { platform.config.openAgents = async () => agent => !closed || agent !== 'grok' }
  close(false)
  const person = await testSignIn(app, platform)
  const other = await testSignIn(app, platform)
  const send = (path: string, body: object, token?: string) => app.request(`/api/runner/${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) }, body: JSON.stringify(body) })
  const pair = async ({ accountId }: typeof person, name: string, letter: string) => {
    const { code } = await computers.createPairingCode(accountId)
    const { token, machineId } = (await (await send('pair', { code, name, os: 'Ubuntu 24.04' })).json()) as { token: string; machineId: MachineId }
    const report = async () => assert.equal((await send('poll', { agents: [PROGRAM], running: [], version: LATEST_RUNNER_VERSION, accounts: [signIn(letter)] }, token)).status, 200)
    const stored = async () => (await records.snapshot(accountId)).records.find(({ collection, data }) => collection === 'agentAccounts' && data?.['machine'] === machineId)
    await report()
    assert.equal((await stored())?.data?.['state'], 'ready')
    return { token, machineId, report, stored }
  }
  const desk = await pair(person, 'Desk', 'a')
  const others = [await pair(person, 'Laptop', 'b'), await pair(other, 'Studio', 'c')]
  const id = (await desk.stored())?.id ?? ''
  const button = (headers: Record<string, string>) => app.request(`/api/machines/${desk.machineId}/accounts/${id}`, { method: 'DELETE', headers })
  const isOn = async () => (await computers.signIns(platform.db, person.accountId)).find(one => one.id === id)?.on
  const onPage = async () => {
    const { records: seen } = (await (await app.request('/api/sync/snapshot', { headers: { ...person.headers, ...PAGE } })).json()) as Snapshot
    return seen.find(one => one.id === id)?.data?.['state']
  }
  const ways = {
    'its computer': () => app.request('/api/runner/accounts/grok', { method: 'DELETE', headers: { authorization: `Bearer ${desk.token}` } }),
    'the page': () => button(person.headers),
  }
  return { close, desk, others: async () => Promise.all(others.map(one => one.stored())), report: async () => { for (const one of [desk, ...others]) await one.report() }, isOn, onPage, ways, byAnother: () => button(other.headers) }
}

for (const way of ['its computer', 'the page'] as const) test(`${way} can disconnect an account whose agent has closed, and it stays disconnected when the agent opens again`, async t => {
  const s = await threeComputers(t)
  assert.deepEqual([await s.isOn(), await s.onPage()], [true, 'ready'])
  s.close(true)
  const [before, others] = [await s.desk.stored(), await s.others()]
  assert.equal((await s.byAnother()).status, 404)
  assert.deepEqual([await s.desk.stored(), await s.isOn()], [before, true])
  assert.equal((await s.ways[way]()).status, 204)
  const gone = await s.desk.stored()
  assert.deepEqual([await s.isOn(), gone?.data?.['state'], gone?.data?.['connectedAt']], [false, 'disconnected', null])
  assert.equal((await s.ways[way]()).status, 204)
  await s.report()
  assert.deepEqual([await s.desk.stored(), await s.isOn(), await s.others()], [gone, false, others])
  s.close(false)
  await s.report()
  assert.deepEqual([await s.isOn(), await s.onPage(), await s.others()], [false, 'disconnected', others])
})
