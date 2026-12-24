import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentAccount, WorkSpec } from '../../../../shared/index.ts'
import type { MachineId } from '../../platform/index.ts'
import { testSignIn } from '../identity/index.ts'
import type { StartInput } from './index.ts'
import { CLAUDE, setup } from './testing/setup.ts'

const REPO = 'github.com/acme/app'
const SIGN_IN = { agent: 'claude', method: 'claude.ai', plan: 'max', label: 'm•••@e•••.com', fingerprint: 'a'.repeat(64), expiresAt: null }
const OTHER = { ...SIGN_IN, label: 't•••@k•••.org', fingerprint: 'b'.repeat(64) }
const RUNNER = { version: '9.9.9', closes: true, commands: true, repos: [{ key: REPO, name: 'app', defaultBranch: 'main', host: 'github' }] }

type Paired = { token: string; machineId: MachineId }

const KINDS: Record<string, Partial<StartInput>> = {
  chat: {},
  document: { documentId: 'doc-1' },
  message: { issueId: 'iss-1' },
  'Factory chat': { factory: { record: null } },
}

async function bench() {
  const s = await setup()
  const person = await testSignIn(s.app, s.platform)
  s.runs.workGrants(s.machines.grants)
  s.machines.buildGate(async () => null)
  const reported = new Map<string, unknown[]>()
  const poll = (computer: Paired, running: string[] = [], accounts = reported.get(computer.token) ?? [SIGN_IN]) => {
    reported.set(computer.token, accounts)
    return s.poll(computer.token, running, [CLAUDE], { ...RUNNER, accounts })
  }
  const claim = async (computer: Paired) => (await poll(computer)).flatMap(c => (c.type === 'run' ? [c.run] : []))
  const computer = async (name: string, accounts = [SIGN_IN]) => {
    const paired = await s.pair(person.accountId, name)
    await poll(paired, [], accounts)
    return paired
  }
  const desk = await computer('Desk')
  const accountOf = async ({ machineId }: Paired) => {
    const found = (await s.records.snapshot(person.accountId)).records.find(r => r.collection === 'agentAccounts' && r.data?.['machine'] === machineId)
    assert.ok(found?.data)
    return { ...(found.data as Omit<AgentAccount, 'id'>), id: found.id }
  }
  const disconnect = async (paired = desk) => {
    assert.equal((await s.request('DELETE', '/api/runner/accounts/claude', { token: paired.token })).status, 204)
    await s.platform.outbox.drain()
  }
  const connect = async (paired = desk) => {
    const { agent, method, label, person: who } = await accountOf(paired)
    assert.equal((await s.request('POST', `/api/machines/${paired.machineId}/accounts`, { headers: person.headers, body: { agent, method, label, person: who } })).status, 200)
  }
  let n = 0
  const start = (more: Partial<StartInput> = {}) => s.start(person.accountId, { sessionId: `ses-${++n}`, requestId: `req-${n}`, ...more })
  const build = async (action: 'build' | 'deliver' = 'build') => {
    const base = { order: `wor_${++n}`, key: `WO-${n}`, attempt: 1, title: 'Add the job', repository: REPO, from: null, account: (await accountOf(desk)).id, proxy: null }
    const deliver = { action, order: base.order, key: base.key, attempt: 1, repository: REPO, base: 'main', branch: 'legan/wo-1', head: 'b'.repeat(40), title: 'Add the job', body: '' }
    return start({ prompt: 'Build it.', machineId: desk.machineId, work: (action === 'build' ? { action, ...base } : deliver) as WorkSpec })
  }
  const run = async (id: Parameters<typeof s.runs.get>[1]) => {
    const found = await s.runs.get(person.accountId, id)
    assert.ok(found)
    return found
  }
  const signInOf = async (id: string) => (await s.platform.db.query('select sign_in from runs_runs where id = $1', [id])).rows[0]?.['sign_in']
  return { ...s, person, desk, computer, accountOf, poll, claim, disconnect, connect, start, build, run, signInOf }
}

for (const [kind, input] of Object.entries(KINDS)) {
  test(`after a disconnect a running ${kind} stops with that reason, and a new one waits, says why, and starts once the account is connected again`, async () => {
    const s = await bench()
    const running = await s.start(input)
    const [spec] = await s.claim(s.desk)
    assert.equal(spec?.id, running.id)
    assert.equal(await s.signInOf(running.id), (await s.accountOf(s.desk)).id)
    assert.equal((await s.report(s.desk.token, running.id, spec.leaseToken, [{ seq: 1, type: 'started' }])).status, 200)
    await s.disconnect()
    const ended = await s.run(running.id)
    assert.deepEqual([ended.state, ended.reason], ['failed', 'account_disconnected'])
    assert.equal(ended.error, 'Claude Code on “Desk” was disconnected from Legan, so this work ended. Connect it again in Settings, Computers, or choose another one, then try again.')
    assert.deepEqual(await s.poll(s.desk, [running.id]), [{ type: 'stop', runId: running.id }])
    for (const machineId of [s.desk.machineId, null]) {
      const waiting = await s.start({ ...input, machineId })
      assert.deepEqual([waiting.state, waiting.queuedCause, waiting.queuedReason], ['queued', 'sign_in', 'Claude Code on “Desk” is disconnected in Legan. Connect it in Settings, Computers, and the work begins.'])
    }
    assert.deepEqual(await s.claim(s.desk), [])
    await s.connect()
    assert.equal((await s.claim(s.desk)).length, 2)
  })
}

test('a disconnect stops a build and refuses the next one, and a delivery goes on', async () => {
  const s = await bench()
  const running = await s.build()
  assert.deepEqual((await s.claim(s.desk)).map(r => r.id), [running.id])
  assert.equal(await s.signInOf(running.id), (await s.accountOf(s.desk)).id)
  const delivery = await s.build('deliver')
  await s.disconnect()
  const ended = await s.run(running.id)
  assert.deepEqual([ended.state, ended.reason], ['failed', 'account_disconnected'])
  assert.match(ended.error ?? '', /this build ended.*then build again\.$/)
  assert.deepEqual((await s.claim(s.desk)).map(r => r.id), [delivery.id])
  assert.equal(await s.signInOf(delivery.id), null)
  await assert.rejects(s.build(), { code: 'cannot_start', message: 'Claude Code on “Desk” is disconnected in Legan. Connect it in Settings, Computers, and the work begins.' })
  assert.deepEqual(await s.claim(s.desk), [])
  assert.equal((await s.run(delivery.id)).state, 'running')
})

test('work that waits is told when its account is disconnected, and another computer whose account is on takes work that named none', async () => {
  const s = await bench()
  const shared = { ...SIGN_IN, mark: 'c'.repeat(64), address: null }
  await s.poll(s.desk, [], [shared])
  const named = await s.start({ pick: { source: `claude/mark/${shared.mark}`, machine: s.desk.machineId } })
  const free = await s.start()
  await s.disconnect()
  await s.runs.sweep()
  assert.deepEqual([(await s.run(named.id)).queuedCause, (await s.run(free.id)).queuedCause], ['sign_in', 'sign_in'])
  await s.platform.outbox.drain()
  assert.deepEqual(s.waiting.map(w => w.cause), ['sign_in', 'sign_in'])
  const laptop = await s.computer('Laptop', [shared])
  assert.equal((await s.run(free.id)).machineId, laptop.machineId)
  assert.equal((await s.run(named.id)).state, 'queued')
})

test('another account on the computer takes no work before the person says yes, and work that ran on the first one ends', async () => {
  const s = await bench()
  const running = await s.start()
  const [spec] = await s.claim(s.desk)
  await s.report(s.desk.token, running.id, spec?.leaseToken ?? '', [{ seq: 1, type: 'started' }])
  await s.poll(s.desk, [running.id], [OTHER])
  await s.platform.outbox.drain()
  assert.deepEqual([(await s.run(running.id)).state, (await s.run(running.id)).reason], ['failed', 'account_changed'])
  const next = await s.start()
  assert.match(next.queuedReason ?? '', /^Another account is signed in to Claude Code on “Desk” now, so this work waits/)
  assert.deepEqual(await s.claim(s.desk), [])
  await s.connect()
  await s.runs.sweep()
  const fresh = await s.start()
  assert.deepEqual((await s.claim(s.desk)).map(r => r.id), [fresh.id])
  assert.deepEqual([(await s.run(next.id)).state, (await s.run(next.id)).queuedCause], ['queued', 'source_gone'])
})

test('a run handed out but never confirmed doesn’t start on an account that was disconnected since', async () => {
  const s = await bench()
  const run = await s.start()
  const [spec] = await s.claim(s.desk)
  s.platform.clock.advance(61_000)
  await s.runs.sweep()
  assert.equal((await s.run(run.id)).state, 'queued')
  await s.disconnect()
  assert.equal((await s.report(s.desk.token, run.id, spec?.leaseToken ?? '', [{ seq: 1, type: 'started' }])).status, 409)
  assert.equal((await s.run(run.id)).state, 'queued')
  assert.deepEqual(await s.claim(s.desk), [])
})

test('a refused key ends the builds on it, and other running work goes on', async () => {
  const s = await bench()
  const key = { ...SIGN_IN, method: 'api_key', plan: null, fingerprint: null }
  const laptop = await s.computer('Laptop')
  await s.poll(laptop, [], [key])
  await s.connect(laptop)
  await s.platform.outbox.drain()
  const chat = await s.start({ pick: { source: String((await s.accountOf(laptop)).source), machine: laptop.machineId } })
  const [spec] = await s.claim(laptop)
  await s.report(laptop.token, chat.id, spec?.leaseToken ?? '', [{ seq: 1, type: 'started' }])
  await s.poll(laptop, [chat.id], [{ ...key, expiresAt: s.platform.clock.now().toISOString() }])
  await s.platform.outbox.drain()
  assert.equal((await s.run(chat.id)).state, 'running')
})
