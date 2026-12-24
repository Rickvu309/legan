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
  message: { kind: 'message', issueId: 'iss-1' },
  'Factory chat': { factory: { record: null } },
}

async function bench(router = true) {
  const s = await setup({ router })
  const person = await testSignIn(s.app, s.platform)
  s.runs.workGrants(s.machines.grants)
  s.machines.buildGate(async () => null)
  const reported = new Map<string, unknown[]>()
  const poll = (computer: Paired, running: string[] = [], accounts = reported.get(computer.token) ?? [SIGN_IN], version = RUNNER.version, agents: object[] = [CLAUDE]) => {
    reported.set(computer.token, accounts)
    return s.poll(computer.token, running, agents, { ...RUNNER, version, accounts })
  }
  const claim = async (computer: Paired, version?: string) => (await poll(computer, [], undefined, version)).flatMap(c => (c.type === 'run' ? [c.run] : []))
  const computer = async (name: string, os?: string, accounts: object[] = [SIGN_IN]) => {
    const paired = await s.pair(person.accountId, name, os)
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
  const start = async (more: Partial<StartInput> = {}) => {
    const { machineId, work } = more
    const pick = machineId && !work && !more.pick ? { source: String((await accountOf({ token: '', machineId })).source), machine: machineId } : null
    return s.start(person.accountId, { sessionId: `ses-${++n}`, requestId: `req-${n}`, ...more, ...(pick && { pick, machineId: null }) })
  }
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
    const page = kind === 'Factory chat' ? 'Settings, Computers' : 'Router'
    const running = await s.start(input)
    assert.equal(running.choice?.kind, kind.toLowerCase().replace(' ', '_'))
    const [spec] = await s.claim(s.desk)
    assert.equal(spec?.id, running.id)
    assert.equal(await s.signInOf(running.id), (await s.accountOf(s.desk)).id)
    assert.equal((await s.report(s.desk.token, running.id, spec.leaseToken, [{ seq: 1, type: 'started' }])).status, 200)
    await s.disconnect()
    const ended = await s.run(running.id)
    assert.deepEqual([ended.state, ended.reason], ['failed', 'account_disconnected'])
    assert.equal(ended.error, `Claude Code on “Desk” was disconnected from Legan, so this work ended. Connect it again in ${page}, or choose another one, then try again.`)
    assert.deepEqual(await s.poll(s.desk, [running.id]), [{ type: 'stop', runId: running.id }])
    for (const machineId of [s.desk.machineId, null]) {
      const waiting = await s.start({ ...input, machineId })
      assert.deepEqual([waiting.state, waiting.queuedCause, waiting.queuedReason], ['queued', 'sign_in', `Claude Code on “Desk” is disconnected in Legan. Connect it in ${page}, and the work begins.`])
    }
    assert.deepEqual(await s.claim(s.desk), [])
    await s.connect()
    assert.equal((await s.claim(s.desk)).length, 2)
  })
}

const signOut = (s: Awaited<ReturnType<typeof bench>>, running: string[]) => s.poll(s.desk, running, [], undefined, [{ ...CLAUDE, problem: 'signed_out' }])

for (const kind of ['chat', 'document']) test(`a running ${kind} ends when Claude Code is signed out on its computer`, async () => {
  const s = await bench()
  const running = await s.start(KINDS[kind])
  const [spec] = await s.claim(s.desk)
  assert.equal((await s.report(s.desk.token, running.id, spec?.leaseToken ?? '', [{ seq: 1, type: 'started' }])).status, 200)
  await signOut(s, [running.id])
  await s.platform.outbox.drain()
  const { state, reason, error } = await s.run(running.id)
  assert.deepEqual([state, reason, error], ['failed', 'account_signed_out', 'Claude Code on “Desk” was signed out, so this work ended. Sign in there again, then try again.'])
  assert.deepEqual(await signOut(s, [running.id]), [{ type: 'stop', runId: running.id }])
})

for (const [how, lose] of [
  ['disconnected', s => s.disconnect()],
  ['signed out', async (s, id) => { await signOut(s, [id]); await s.platform.outbox.drain() }],
] as [string, (s: Awaited<ReturnType<typeof bench>>, id: string) => Promise<void>][]) test(`a running conversation turn is stopped when its account is ${how}`, async () => {
  const s = await bench()
  const ended: string[] = []
  const turns = s.runs.chatTurns({ begin: async () => 'Answer this', ended: async (_tx, _account, turn, outcome) => ended.push(`${turn} ${outcome.state}`) > 0 })
  assert.equal(await turns.queue(s.person.accountId, 'turn_1'), null)
  const [spec] = await s.claim(s.desk)
  assert.equal(spec?.sessionId, 'turn_1')
  assert.equal((await s.report(s.desk.token, spec.id, spec.leaseToken, [{ seq: 1, type: 'started' }])).status, 200)
  await lose(s, spec.id)
  assert.deepEqual(ended, ['turn_1 failed'])
  assert.deepEqual(await s.poll(s.desk, [spec.id]), [{ type: 'stop', runId: spec.id }])
})

test('a disconnect stops a build and refuses the next one, and a delivery goes on', async () => {
  const s = await bench()
  const running = await s.build()
  assert.deepEqual((await s.claim(s.desk)).map(r => r.id), [running.id])
  assert.equal(await s.signInOf(running.id), (await s.accountOf(s.desk)).id)
  const delivery = await s.build('deliver')
  await s.disconnect()
  const ended = await s.run(running.id)
  assert.deepEqual([ended.state, ended.reason], ['failed', 'account_disconnected'])
  assert.match(ended.error ?? '', /this build ended\. Connect it again in Settings, Computers, .*then build again\.$/)
  assert.deepEqual((await s.claim(s.desk)).map(r => r.id), [delivery.id])
  assert.equal(await s.signInOf(delivery.id), null)
  await assert.rejects(s.build(), { code: 'cannot_start', message: 'Claude Code on “Desk” is disconnected in Legan. Connect it in Settings, Computers, and the work begins.' })
  assert.deepEqual(await s.claim(s.desk), [])
  assert.equal((await s.run(delivery.id)).state, 'running')
})

for (const router of [false, true]) {
  test(`work with a stranger’s text is given out only to a computer that is signed in and whose Legan can keep the web off, with the rule ${router ? 'on' : 'off'}`, async () => {
    const s = await bench(router)
    const [old, able] = ['0.2.35', RUNNER.version]
    const issue: { collection: string; id: string; data: Record<string, unknown> } = { collection: 'issues', id: 'MKT-1', data: { title: 'Work', project: null, outside: true } }
    await s.records.mutate(s.person.accountId, 'browser', [{ mutationId: 'm-1', op: 'put', ...issue }])
    await s.disconnect()
    const { id, mode } = await s.start({ issueId: 'MKT-1' })
    assert.equal(mode, 'outside')
    const given = async (version: string) => {
      const claimed = (await s.claim(s.desk, version)).map(r => r.id)
      for (let i = 0; i < 5; i++) await s.runs.sweep()
      return [claimed, (await s.run(id)).queuedReason]
    }
    const tooOld = `Legan on ${router ? '“Desk”' : 'your computer'} is too old. It updates itself when it is idle, and the work begins.`
    assert.deepEqual(await given(old), [[], tooOld])
    assert.deepEqual(await given(able), [[], 'Claude Code on “Desk” is disconnected in Legan. Connect it in Router, and the work begins.'])
    await s.connect()
    assert.deepEqual(await given(old), [[], tooOld])
    assert.deepEqual(await given(able), [[id], null])
  })
}

test('a Windows computer says that first, and its account only once its workspace may try Windows', async () => {
  const s = await bench()
  const pc = await s.computer('Quan PC', 'Windows 11 Pro')
  await s.disconnect(pc)
  await s.disconnect()
  const named = await s.start({ machineId: pc.machineId })
  assert.match(named.queuedReason ?? '', /^“Quan PC” runs Windows, /)
  const free = await s.start()
  assert.match(free.queuedReason ?? '', /^Claude Code on “Desk” is disconnected in Legan\./)
  s.platform.mayTryWindows(s.person.accountId)
  await s.runs.sweep()
  assert.match((await s.run(named.id)).queuedReason ?? '', /^Claude Code on “Quan PC” is disconnected in Legan\./)
  await s.connect(pc)
  assert.deepEqual((await s.claim(pc)).map(r => r.id), [named.id])
  await s.connect()
  assert.deepEqual((await s.claim(s.desk)).map(r => r.id), [free.id])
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
  const laptop = await s.computer('Laptop', undefined, [shared])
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

test('a run and a build tell the computer which sign-in they were sent to, a delivery and one Legan can’t read tell nothing', async () => {
  const s = await bench()
  const { method, fingerprint } = SIGN_IN
  await s.start()
  assert.deepEqual((await s.claim(s.desk)).map(r => r.signIn), [{ method, fingerprint, mark: null }])
  await s.build()
  await s.build('deliver')
  assert.deepEqual((await s.claim(s.desk)).map(r => [r.work?.action, r.signIn]).toSorted(), [['build', { method, fingerprint, mark: null }], ['deliver', undefined]])

  const custom = { ...SIGN_IN, method: 'oauth_token', plan: null, fingerprint: null, mark: 'c'.repeat(64), address: { host: 'ai.example', custom: true } }
  const mac = await s.computer('Mac', undefined, [custom])
  await s.start({ machineId: mac.machineId })
  assert.deepEqual((await s.claim(mac)).map(r => r.signIn), [{ method: 'oauth_token', fingerprint: null, mark: 'c'.repeat(64), address: 'ai.example' }])

  const old = await s.pair(s.person.accountId, 'Old')
  await s.poll(old, [], [])
  await s.start({ machineId: old.machineId })
  assert.deepEqual((await s.claim(old)).map(r => r.signIn), [undefined])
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

for (const names of [['chat', 'document'], ['message', 'Factory chat']]) test(`after a refused key, a runner that only sends the past date stops the builds on it, and a ${names.join(' and a ')} go on`, async () => {
  const s = await bench()
  const key = { ...SIGN_IN, method: 'api_key', plan: null, fingerprint: null }
  await s.poll(s.desk, [], [key])
  await s.connect()
  await s.platform.outbox.drain()
  assert.equal((await s.request('PUT', `/api/machines/${s.desk.machineId}/at-once`, { headers: s.person.headers, body: { atOnce: 4 } })).status, 200)
  const kinds = names.map(name => KINDS[name])
  const others = []
  for (const input of kinds) others.push(await s.start(input))
  const build = await s.build()
  const running = [...others, build].map(r => r.id)
  for (const spec of await s.claim(s.desk)) assert.equal((await s.report(s.desk.token, spec.id, spec.leaseToken, [{ seq: 1, type: 'started' }])).status, 200)
  for (const id of running) assert.equal((await s.run(id)).state, 'running')
  await s.poll(s.desk, running, [{ ...key, expiresAt: s.platform.clock.now().toISOString() }])
  await s.platform.outbox.drain()
  for (const { id } of others) assert.equal((await s.run(id)).state, 'running')
  assert.deepEqual([(await s.run(build.id)).state, (await s.run(build.id)).reason], ['failed', 'account_expired'])
  const next = []
  for (const input of kinds) next.push(await s.start(input))
  await assert.rejects(s.build(), { code: 'cannot_start', message: /has expired/ })
  assert.deepEqual((await s.claim(s.desk)).map(r => r.id).toSorted(), next.map(r => r.id).toSorted())
})

const twoChats = async (s: Awaited<ReturnType<typeof bench>>) => {
  const chats = [await s.start(), await s.start()] as const
  const specs = await s.claim(s.desk)
  for (const spec of specs) await s.report(s.desk.token, spec.id, spec.leaseToken, [{ seq: 1, type: 'started' }])
  return { chats, lease: (id: string) => specs.find(spec => spec.id === id)?.leaseToken ?? '' }
}

for (const [runner, said] of [['says it only guessed', { refused: true }], ['is older and says nothing about it', {}]] as const) {
  test(`when one chat is refused and the runner ${runner}, the other chat goes on and the next one starts, and no build does`, async () => {
    const s = await bench()
    const { chats: [refusedChat, other], lease } = await twoChats(s)
    await s.report(s.desk.token, refusedChat.id, lease(refusedChat.id), [{ seq: 2, type: 'failed', error: 'API Error: 401', reason: 'account_expired' }])
    await s.poll(s.desk, [other.id], [{ ...SIGN_IN, expiresAt: s.platform.clock.now().toISOString(), ...said }])
    await s.platform.outbox.drain()
    assert.equal((await s.run(other.id)).state, 'running')
    const next = await s.start()
    await assert.rejects(s.build(), { code: 'cannot_start', message: /has expired/ })
    assert.deepEqual((await s.claim(s.desk)).map(r => r.id), [next.id])
  })
}

test('a sign-in whose own date has passed stops every kind, also when the runner guessed it before', async () => {
  const s = await bench()
  const { chats: [first, second] } = await twoChats(s)
  const expiresAt = s.platform.clock.now().toISOString()
  await s.poll(s.desk, [first.id, second.id], [{ ...SIGN_IN, expiresAt, refused: true }])
  await s.platform.outbox.drain()
  assert.deepEqual([(await s.run(first.id)).state, (await s.run(second.id)).state], ['running', 'running'])
  await s.poll(s.desk, [first.id, second.id], [{ ...SIGN_IN, expiresAt, refused: false }])
  await s.platform.outbox.drain()
  for (const { id } of [first, second]) assert.deepEqual([(await s.run(id)).state, (await s.run(id)).reason], ['failed', 'account_expired'])
  for (const input of Object.values(KINDS)) assert.equal((await s.start(input)).queuedCause, 'sign_in')
  assert.deepEqual(await s.claim(s.desk), [])
})

test('a disconnect also ends work taken before Legan stored which account it uses, and only of that program on that computer', async () => {
  const s = await bench()
  const laptop = await s.computer('Laptop')
  const [here, codex] = [await s.start({ machineId: s.desk.machineId }), await s.start({ machineId: s.desk.machineId })]
  const there = await s.start({ machineId: laptop.machineId })
  for (const computer of [s.desk, laptop]) for (const spec of await s.claim(computer)) await s.report(computer.token, spec.id, spec.leaseToken, [{ seq: 1, type: 'started' }])
  await s.platform.db.query('update runs_runs set sign_in = null')
  await s.platform.db.query("update runs_runs set agent = 'codex' where id = $1", [codex.id])
  await s.disconnect()
  assert.deepEqual([(await s.run(here.id)).reason, (await s.run(codex.id)).state, (await s.run(there.id)).state], ['account_disconnected', 'running', 'running'])
})
