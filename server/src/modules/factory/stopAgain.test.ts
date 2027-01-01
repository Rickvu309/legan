import assert from 'node:assert/strict'
import { test } from 'node:test'
import { deadlocksIn, meetAtWrite } from '../../platform/testing/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { TAKES_TURNS } from '../runs/testing/turns.ts'
import { setupBuilds } from './testing/builds.ts'

const LEFT = 'd'.repeat(40)

const only = (specs: RunSpec[]): RunSpec => {
  assert.equal(specs.length, 1)
  return specs[0]!
}

async function moved() {
  const s = await setupBuilds()
  const laptop = await s.computer(s.person, 'Laptop')
  const lent = { proxy: { address: '100.64.0.9:47810', name: null } }
  await s.desk.claim([], lent)
  await s.press('one')
  const first = only(await s.desk.claim([], lent))
  await s.desk.report(first, [{ seq: 1, type: 'started', sessionId: 'agent-1' }])
  await s.call(s.person, 'POST', `/factory/attempts/${s.id}:1/move`, { requestId: 'move', pick: { source: `${laptop.account}/1`, machine: laptop.machineId, model: 'haiku' } })
  await s.platform.outbox.drain()
  await s.desk.report(first, [{ seq: 2, type: 'stopped' }])
  await s.settle((async () => s.request(`/api/runner/runs/${first.id}/unfinished`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${s.desk.token}` }, body: JSON.stringify({ leaseToken: first.leaseToken, commit: LEFT }) }))())
  const next = only(await laptop.claim())
  const report = async () => (await s.request(`/api/runner/runs/${next.id}/events`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${laptop.token}` }, body: JSON.stringify({ leaseToken: next.leaseToken, events: [{ seq: 1, type: 'code', how: 'summary', why: 'commit_missing' }] }) })).status
  const stop = async () => {
    const { status, body } = await s.call(s.person, 'POST', `/runs/${first.id}/stop`, {})
    return [status, (body as { error?: { code: string; message: string } }).error] as const
  }
  const state = async () => (await s.runs.get(s.person.accountId, next.id as Parameters<typeof s.runs.get>[1]))!.state
  return { s, report, stop, state }
}

test('Stop on a build that moved goes through while the other computer says that the code did not come', async () => {
  const { s, report, stop, state } = await moved()
  const locks = deadlocksIn(s)
  const [told, [status, error]] = await meetAtWrite(s, TAKES_TURNS, report, stop)
  assert.deepEqual([told, status, error, locks.length, await state()], [200, 200, undefined, 1, 'failed'])
})

test('Stop that came first is kept, and the computer that sends its report again hears it', async () => {
  const { s, report, stop, state } = await moved()
  const [[status]] = await meetAtWrite(s, TAKES_TURNS, stop, report)
  assert.equal(status, 200)
  await report()
  assert.match(await state(), /^(stopping|stopped|failed)$/)
})

const fails = (s: Awaited<ReturnType<typeof moved>>['s'], code: string, times: number) => {
  const { db } = s.platform
  const { tx } = db
  let tries = 0
  db.tx = <R>(...[work, ...more]: Parameters<typeof tx<R>>) => tx<R>(async held => {
    const query = held.query.bind(held)
    held.query = (async (sql: string, values?: unknown[]) => {
      if (TAKES_TURNS.test(String(sql)) && tries < times) {
        tries++
        throw Object.assign(new Error('as if'), { code })
      }
      return query(sql, values)
    }) as typeof held.query
    return work(held)
  }, ...more)
  return () => tries
}

test('Stop tries once more after a deadlock and then says that it takes too long; the work goes on and the next Stop works', async () => {
  const { s, stop, state } = await moved()
  const before = await state()
  const tries = fails(s, '40P01', 2)
  assert.deepEqual(await stop(), [503, { code: 'database_busy', message: 'Legan is taking too long to answer. Try again in a minute.' }])
  assert.deepEqual([tries(), await state()], [2, before])
  assert.equal((await stop())[0], 200)
  assert.notEqual(await state(), before)
})

test('Stop tries nothing again after another fault', async () => {
  const { s, stop } = await moved()
  const tries = fails(s, '23514', 2)
  assert.equal((await stop())[0], 500)
  assert.equal(tries(), 1)
})
