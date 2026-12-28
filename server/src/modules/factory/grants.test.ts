import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { AgentAccount } from '../../../../shared/index.ts'
import { type AccountId, type MachineId, type Module } from '../../platform/index.ts'
import { testApp } from '../../platform/testing/index.ts'
import { decks } from '../decks/index.ts'
import { documents } from '../documents/index.ts'
import { files } from '../files/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { machines, setPollHold, type MachinesHandle, type RunSpec } from '../machines/index.ts'
import { runs, type RunsHandle } from '../runs/index.ts'
import { workspace } from '../workspace/index.ts'
import { factory } from './index.ts'

const REPO = 'github.com/kestrel/client-portal'
const SIGN_IN = { agent: 'claude', method: 'claude.ai', plan: 'max', label: 'm•••@e•••.com', fingerprint: 'a'.repeat(64), expiresAt: null }
const READY = {
  running: [], version: '9.9.9', commands: true, accounts: [SIGN_IN],
  agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.400', model: 'sonnet' }],
  repos: [{ key: REPO, name: 'client-portal', defaultBranch: 'main', host: 'github', checks: [] }],
}

async function bench(t: TestContext) {
  let handles: { machines: MachinesHandle; runs: RunsHandle } | undefined
  const watched: Module<object> = {
    ...factory,
    start(platform, use) {
      handles = { machines: use(machines), runs: use(runs) }
      return factory.start(platform, use)
    },
  }
  const { app, platform } = await testApp([identity, workspace, files, machines, runs, decks, documents, watched])
  t.after(() => platform.close())
  if (!handles) throw new Error('The factory module did not start.')
  const h = handles
  setPollHold(platform, 0)
  const person = await testSignIn(app, platform)
  platform.mayBuild(person.accountId)
  const send = async (method: string, path: string, headers: Record<string, string>, body?: unknown) => {
    const res = await app.request(`/api${path}`, { method, headers: { 'content-type': 'application/json', ...headers }, ...(body !== undefined && { body: JSON.stringify(body) }) })
    return { status: res.status, body: (res.status === 204 ? null : await res.json()) as unknown }
  }
  const device = async (path: string, token: string | null, body: unknown) => (await send('POST', path, token ? { authorization: `Bearer ${token}` } : {}, body)).body
  await send('POST', '/sync/mutations', person.headers, { mutations: [{ mutationId: 'switch', collection: 'storeValues', id: 'settings', op: 'put', data: { value: { features: { factory: { enabled: true } } } } }] })
  const { code } = await h.machines.createPairingCode(person.accountId)
  const { token, machineId } = (await device('/runner/pair', null, { code, name: 'Desk', os: 'Linux' })) as { token: string; machineId: MachineId }
  const claim = async () => ((await device('/runner/poll', token, READY)) as { commands: Array<{ run?: RunSpec }> }).commands.flatMap(c => c.run ?? [])
  await claim()
  const found = ((await send('GET', '/sync/snapshot', person.headers)).body as { records: Array<{ collection: string; id: string; data: AgentAccount }> }).records.find(r => r.collection === 'agentAccounts')
  assert.ok(found)
  const disconnect = () => send('DELETE', '/runner/accounts/claude', { authorization: `Bearer ${token}` })
  const build = (accountId: AccountId, attempt: number, account: string) =>
    h.runs.start(accountId, {
      startedBy: accountId, sessionId: 'wo-wor_1', requestId: `attempt-${attempt}`, title: 'WO-1 Add the job', message: `Attempt ${attempt}`, prompt: 'Build it.', agent: 'claude', model: 'haiku', machineId,
      work: { action: 'build', order: 'wor_1', key: 'WO-1', attempt, title: 'Add the job', repository: REPO, from: null, account, proxy: null },
    })
  const now = async (id: RunSpec['id']) => h.runs.get(person.accountId, id)
  return { person, claim, disconnect, build, now, account: found.id }
}

test('a build without Legan’s leave to use its account never reaches the computer', async t => {
  const s = await bench(t)
  await assert.rejects(s.build(s.person.accountId, 1, 'agac_nothing'), { code: 'target_changed' })
  const run = await s.build(s.person.accountId, 1, s.account)
  assert.equal((await s.disconnect()).status, 204)
  await assert.rejects(s.build(s.person.accountId, 2, s.account), { code: 'session_busy' })
  assert.deepEqual(await s.claim(), [])
  const after = await s.now(run.id)
  assert.deepEqual([after?.state, after?.reason], ['failed', 'account_disconnected'], after?.error ?? '')
  assert.ok(after?.error)
  await assert.rejects(s.build(s.person.accountId, 2, s.account), { code: 'cannot_start' })
})

test('a build with an account the person never had to connect gets a grant of its own', async t => {
  const s = await bench(t)
  await s.build(s.person.accountId, 1, s.account)
  const [spec, ...rest] = await s.claim()
  assert.equal(rest.length, 0)
  const proxy = spec?.work?.action === 'build' ? spec.work.proxy : null
  assert.match(proxy?.grant ?? '', /^lgg_/)
  assert.equal(proxy?.address, null)
})
