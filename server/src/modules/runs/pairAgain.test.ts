import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AccountId, MachineId, Tx } from '../../platform/index.ts'
import { computerLocks, isHeld } from '../machines/testing/locks.ts'
import { LOCK_ORDER } from './testing/locks.ts'
import { bench, joinedFactory, MARK, account, REPO, SHARED, type Paired } from './testing/router.ts'
import { newAccount, setup } from './testing/setup.ts'

test('a job that waits for a paused computer still waits after it is paired again, until the person resumes it', async () => {
  const s = await setup()
  const accountId = newAccount()
  const first = await s.pair(accountId)
  await s.poll(first.token)
  await s.machines.setPaused(accountId, first.machineId, true)
  const run = await s.start(accountId)
  assert.deepEqual(await s.claim(first.token), [])

  const { code } = await s.machines.createPairingCode(accountId)
  const res = await s.request('POST', '/api/runner/pair', { body: { code, name: 'Quan laptop', os: 'Ubuntu 24.04', previousToken: first.token } })
  assert.equal(res.status, 200)
  const again = (await res.json()) as { token: string; machineId: MachineId }
  for (let i = 0; i < 2; i++) assert.deepEqual(await s.claim(again.token), [])
  assert.equal((await s.runs.get(accountId, run.id))?.state, 'queued')

  await s.machines.setPaused(accountId, again.machineId, false)
  assert.deepEqual((await s.claim(again.token)).map(({ id }) => id), [run.id])
})

type Bench = Awaited<ReturnType<typeof bench>>

async function pairAgain(s: Bench, before: Paired, owner: AccountId = s.person.accountId): Promise<Paired> {
  s.platform.clock.advance(1)
  const { code } = await s.machines.createPairingCode(s.person.accountId, owner)
  const res = await s.request('POST', '/api/runner/pair', { body: { code, name: 'Desk', os: 'Ubuntu 24.04', previousToken: before.token } })
  assert.equal(res.status, 200)
  return (await res.json()) as Paired
}

const ask = (s: Bench, machine: string, more: object = {}) => s.post('/api/runs', { sessionId: 'ses-page', message: 'Do it', pick: { source: SHARED, machine }, ...more })

for (const router of [true, false]) test(`${router ? 'router on' : 'ROUTER=off'}: a chat started from a page that was opened before its computer was paired again goes to that computer, once`, async () => {
  const s = await bench({ router })
  const first = await s.computer('Desk')
  await s.computer('Laptop')
  const again = await pairAgain(s, first)
  await s.poll(again, [account('claude', MARK)])
  const send = () => ask(s, first.machineId, { requestId: 'page-1', ...(!router && { pick: undefined, agent: 'claude', machineId: first.machineId }) })
  const { status, body } = await send()
  assert.equal(status, 200, body.error?.message)
  assert.equal(body.run.requestedMachineId, again.machineId)
  assert.equal((await send()).body.run.id, body.run.id)
  assert.deepEqual((await s.claim(again)).map(({ id }) => id), [body.run.id])
})

test('a chat sent once before and once after its computer was paired again stays one job', async () => {
  const s = await bench()
  const first = await s.computer('Desk')
  const one = await ask(s, first.machineId, { requestId: 'page-1' })
  const again = await pairAgain(s, first)
  await s.poll(again, [])
  const two = await ask(s, first.machineId, { requestId: 'page-1' })
  assert.deepEqual([one.status, two.status, two.body.run.id], [200, 200, one.body.run.id])
  assert.equal((await s.platform.db.query('select 1 from runs_runs where account_id = $1', [s.person.accountId])).rowCount, 1)
})

test('a waiting chat moved from a page that was opened before the computer was paired again goes to that computer', async () => {
  const s = await bench()
  const first = await s.computer('Desk')
  const laptop = await s.computer('Laptop')
  const { body: { run } } = await ask(s, laptop.machineId)
  const again = await pairAgain(s, first)
  await s.poll(again, [account('claude', MARK)])
  const { status, body } = await s.post(`/api/runs/${run.id}/rerun`, { pick: { source: SHARED, machine: first.machineId } })
  assert.equal(status, 200, body.error?.message)
  assert.deepEqual([body.run.id, body.run.requestedMachineId], [run.id, again.machineId])
  assert.deepEqual((await s.claim(again)).map(({ id }) => id), [run.id])
})

test('a page that was opened before a computer was paired again gets the same answer as a new page while it has not reported', async () => {
  const s = await bench()
  const first = await s.computer('Desk')
  const again = await pairAgain(s, first)
  const [before, now] = await Promise.all([first, again].map(({ machineId }) => s.runs.resolve(s.person.accountId, { kind: 'chat', pick: { source: SHARED, machine: machineId } }, { person: s.person.accountId })))
  assert.deepEqual(before, now)
})

test('a page never leads to the computer of another person, also when that one was paired again', async () => {
  const s = await bench()
  await s.computer('Desk')
  const colleague = newAccount()
  const theirs = await s.computer('Theirs', undefined, undefined, colleague)
  const again = await pairAgain(s, theirs, colleague)
  await s.poll(again)
  const beside = await s.beside()
  const strange = await beside.computer('Strange')
  const strangeAgain = await pairAgain(beside, strange)
  await beside.poll(strangeAgain)
  for (const { machineId } of [theirs, strange]) {
    const { status, body } = await ask(s, machineId)
    assert.deepEqual([status, body.error?.code], [422, 'machine_unknown'])
  }
  assert.deepEqual([await s.claim(again), await beside.claim(strangeAgain)], [[], []])
})

for (const [what, router] of [['started', true], ['moved', true], ['started', false]] as const) test(`${router ? '' : 'ROUTER=off: '}a chat goes to its computer as it is paired now, also when it is paired again (${what})`, async () => {
  const s = await bench({ router })
  const first = await s.computer('Desk')
  const laptop = await s.computer('Laptop')
  const waits = what === 'moved' ? (await ask(s, laptop.machineId)).body.run.id : null
  const { db } = s.platform
  const { tx } = db
  let again: Paired | undefined
  db.tx = (<T>(fn: (tx: Tx) => Promise<T>) => tx(inner => fn({
    ...inner,
    query: (async (sql: string, params?: unknown[]) => {
      if (!again && (computerLocks.sql.test(sql) || /'runs:' \|\||turn is null and work is null for update/.test(sql))) {
        db.tx = tx
        again = await pairAgain(s, first)
      }
      return inner.query(sql, params)
    }) as typeof inner.query,
  }))) as typeof tx
  try {
    const { status, body } = waits
      ? await s.post(`/api/runs/${waits}/rerun`, { pick: { source: SHARED, machine: first.machineId } })
      : await ask(s, first.machineId, router ? {} : { pick: undefined, agent: 'claude', machineId: first.machineId })
    assert.ok(again)
    assert.equal(status, 200, body.error?.message)
    assert.equal(body.run.requestedMachineId, again.machineId)
  } finally {
    db.tx = tx
  }
  assert.equal((await db.query("select 1 from runs_runs where machine_id = $1 or bound->>'only' = $1", [first.machineId])).rowCount, 0)
})

for (const what of ['start', 'move', 'start with a question'] as const) test(what === 'start with a question' ? 'a computer with an open question reports, and a chat for it starts' : `the computer of a chat reports to the end while the ${what} of that chat is still open`, async () => {
  const s = await bench()
  const earlier = what === 'start with a question' ? await s.computer('Desk') : null
  if (earlier) s.platform.clock.advance(60 * 60_000)
  const desk = await s.computer('Desk')
  const question = async () => (await s.records.get(s.person.accountId, 'computers', desk.machineId))?.data?.sameAs?.id
  if (earlier) assert.equal(await question(), earlier.machineId)
  const laptop = await s.computer('Laptop')
  const waits = what === 'move' ? (await ask(s, laptop.machineId)).body.run.id : null
  const { db } = s.platform
  const { tx } = db
  const gate = Promise.withResolvers<void>()
  const held = Promise.withResolvers<void>()
  db.tx = (<T>(fn: (tx: Tx) => Promise<T>) => tx(inner => fn({
    ...inner,
    query: (async (sql: string, params?: unknown[]) => {
      if (/'runs:' \|\||turn is null and work is null for update/.test(sql)) {
        db.tx = tx
        held.resolve()
        await gate.promise
      }
      return inner.query(sql, params)
    }) as typeof inner.query,
  }))) as typeof tx
  const sending = waits ? s.post(`/api/runs/${waits}/rerun`, { pick: { source: SHARED, machine: desk.machineId } }) : ask(s, desk.machineId)
  let polling: Promise<unknown> | undefined
  try {
    await Promise.race([held.promise, sending.then(({ status }) => assert.fail(`the ${what} ended with ${status} before it was held`))])
    polling = s.poll(desk)
    assert.equal(await Promise.race([polling.then(() => 'reported'), new Promise(resolve => setTimeout(resolve, 3000, 'waits'))]), 'reported')
  } finally {
    db.tx = tx
    gate.resolve()
    await Promise.allSettled([sending, polling])
  }
  if (earlier) assert.equal(await question(), earlier.machineId)
  assert.deepEqual([(await sending).status, (await sending).body.run.requestedMachineId], [200, desk.machineId])
})

test('a press holds the present computer and the present hub before the conversations of its builds', async () => {
  const s = await bench()
  const first = await s.computer('Laptop', [])
  const hub = await s.computer('Hub', [])
  const laptop = await pairAgain(s, first)
  const desktop = await pairAgain(s, hub)
  const other = await s.computer('Other')
  await s.poll(laptop, [])
  await s.poll(desktop, [])
  const sessions = ['wo-1', 'wo-2']
  const pick = { machine: first.machineId, source: `claude/hub/${hub.machineId}` }
  const stop = s.platform.recordLocks(LOCK_ORDER)
  await s.platform.db.tx(async tx => {
    const builds = await s.runs.holdBuilds(tx, s.person.accountId, s.person.accountId, sessions, async () => sessions.map(sessionId => ({ sessionId, repository: REPO, pick })))
    const held = await Promise.all([laptop, desktop, other].map(one => isHeld(s.platform.db, 'computer', one.machineId)))
    assert.deepEqual(held, [true, true, false])
    await builds.target({ machine: pick.machine, account: pick.source, repository: REPO, model: null })
  })
  const [press] = stop()
  assert.ok(press)
  assert.deepEqual(press.locks, press.sorted)
  assert.deepEqual(press.kinds.slice(0, 2), ['computers', 'conversations'])
})

test('work of a colleague from a page that was opened before their computer was paired again goes to that computer', async () => {
  const s = await bench()
  const { accountId } = s.person
  await s.computer('Desk')
  const colleague = await joinedFactory(s)
  const first = await s.computer('Theirs', undefined, undefined, colleague)
  const again = await pairAgain(s, first, colleague)
  await s.poll(again, [account('claude', MARK)])
  const [signIn] = await s.platform.db.tx(tx => s.machines.signIns(tx, accountId, again.machineId))
  const pick = { source: SHARED, machine: first.machineId }
  const build = { sessionId: 'wo-1', repository: REPO, pick }
  const answers = (person: AccountId) => s.platform.db.tx(async tx => {
    const wanted = { machine: first.machineId, account: signIn?.id ?? '', repository: REPO, model: null }
    const alone = await s.runs.resolve(accountId, { kind: 'build', ...build }, { tx, person })
    const once = await s.machines.target(tx, accountId, person, wanted)
    const held = await s.runs.holdBuilds(tx, accountId, person, ['wo-1'], async () => [build])
    const together = await held.target(wanted)
    return {
      chosen: [alone, await held.resolve(build)].map(one => one.chosen?.machine ?? one.refused?.reason),
      targets: [once, together].map(one => (one.target ? one.target.machine : one.block.reason)),
      owns: await held.owns(first.machineId),
    }
  })
  assert.deepEqual(await answers(colleague), { chosen: [again.machineId, again.machineId], targets: [again.machineId, again.machineId], owns: true })
  assert.deepEqual(await answers(accountId), { chosen: ['machine_unknown', 'machine_unknown'], targets: ['machine_revoked', 'machine_revoked'], owns: false })
})
