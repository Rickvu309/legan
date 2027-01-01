import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { HubReport } from '../../../../shared/index.ts'
import type { Tx } from '../../platform/index.ts'
import { secondIn } from '../../platform/testing/index.ts'
import { HUB_JOBS_FROM } from '../machines/testing/install.ts'
import { account, AGENTS, bench, MARK, OTHER, REPO } from './testing/router.ts'

const SIGNED_OUT = AGENTS.map(agent => ({ ...agent, problem: 'signed_out' }))

async function given() {
  const s = await bench({ router: true })
  const desk = await s.computer('Desk')
  const run = await s.start()
  const [spec] = await s.claim(desk)
  assert.equal(spec?.id, run.id)
  return { ...s, desk, run: run.id, lease: spec!.leaseToken, now: () => s.run(run.id) }
}

test('a run that loses contact is written over one connection', async () => {
  const s = await given()
  await s.report(s.desk.token, s.run, s.lease, [{ seq: 1, type: 'started' }])
  s.platform.clock.advance(61_000)
  assert.deepEqual(await secondIn(s, () => s.runs.sweep()), [])
  assert.equal((await s.now()).state, 'lost')
  assert.match(JSON.stringify((await s.records.snapshot(s.person.accountId)).records.filter(r => r.collection === 'agentSessions')), /Desk/)
})

test('a stop of a run that lost contact is written over one connection', async () => {
  const s = await given()
  await s.report(s.desk.token, s.run, s.lease, [{ seq: 1, type: 'started' }])
  s.platform.clock.advance(61_000)
  await s.runs.sweep()
  assert.deepEqual(await secondIn(s, () => s.runs.stop(s.person.accountId, s.run)), [])
  assert.equal((await s.now()).lostWhile, 'stopping')
})

test('a failure is taken in over one connection', async () => {
  const s = await given()
  assert.deepEqual(await secondIn(s, () => s.finish(s.desk, s.run, s.lease, { type: 'failed', error: 'No.' })), [])
  assert.equal((await s.now()).state, 'failed')
})

test('work that never arrived ends over one connection when its account was signed out since', async () => {
  const s = await given()
  s.platform.clock.advance(5_000)
  assert.deepEqual(await secondIn(s, () => s.poll(s.desk, [], [], SIGNED_OUT)), [])
  const { state, reason, error } = await s.now()
  assert.deepEqual([state, reason], ['failed', 'account_signed_out'])
  assert.match(error ?? '', /“Desk”/)
})

test('work its computer still holds gets its reason over one connection', async () => {
  const s = await given()
  s.platform.clock.advance(61_000)
  await s.runs.sweep()
  assert.equal((await s.now()).state, 'queued')
  await s.poll(s.desk, undefined, [s.run])
  s.platform.clock.advance(45_000)
  assert.deepEqual(await secondIn(s, () => s.poll(s.desk, undefined, [s.run])), [])
  const { queuedCause, queuedReason } = await s.now()
  assert.equal(queuedCause, 'still_held')
  assert.match(queuedReason ?? '', /“Desk”/)
})

test('work that never arrived ends over one connection when its computer left the hub since', async () => {
  const s = await bench({ router: true, hub: { mode: 'on' } })
  const [desktop, laptop] = [await s.pair(s.person.accountId, 'Desktop'), await s.pair(s.person.accountId, 'Laptop')]
  const report: HubReport = { address: '100.64.0.9:47820', version: '0.2.40', accounts: [{ id: 'acc-1', label: 'Work key', kind: 'key', form: 'anthropic', on: true }], callers: [] }
  const beat = (on: typeof desktop) => s.poll(on, [], [], SIGNED_OUT, { version: HUB_JOBS_FROM, hub: { rev: null, state: on === desktop ? report : null } })
  await beat(desktop)
  await beat(laptop)
  const ok = async (method: string, path: string, init: object) => {
    const res = await s.request(method, path, init)
    assert.ok(res.ok, `${path} ${res.status}`)
    return res
  }
  const { join: { id: join } } = (await (await ok('PUT', `/api/machines/${laptop.machineId}/hub`, { headers: s.person.headers, body: { hub: desktop.machineId } })).json()) as { join: { id: string } }
  await ok('POST', '/api/runner/hub/offer', { token: laptop.token, body: { join, hash: 'a'.repeat(64), address: '100.64.0.7' } })
  await ok('POST', '/api/runner/hub/answer', { token: desktop.token, body: { join, joined: true } })
  const { id } = await s.start()
  assert.equal((await beat(laptop)).length, 1)
  await ok('DELETE', `/api/machines/${laptop.machineId}/hub`, { headers: s.person.headers })
  s.platform.clock.advance(5_000)
  assert.deepEqual(await secondIn(s, () => beat(laptop)), [])
  const { reason, error } = await s.run(id)
  assert.equal(reason, 'hub_left')
  assert.match(error ?? '', /“Laptop”/)
})

test('what a build runs on is resolved inside a transaction over its connection, one read at a time, with the same answer', async () => {
  const s = await bench({ router: true })
  await s.computer('Desk')
  await s.computer('Laptop', [account('claude', MARK), account('codex', OTHER)])
  const ask = { kind: 'build', repository: REPO, sessionId: 'wo-1' } as const
  let answer: unknown
  let most = 0
  const within = (tx: Tx): Tx => {
    let open = 0
    return {
      ...tx,
      async query(sql, params) {
        most = Math.max(most, ++open)
        return tx.query(sql, params).finally(() => open--) as never
      },
    }
  }
  assert.deepEqual(await secondIn(s, () => s.platform.db.tx(async tx => { answer = await s.runs.resolve(s.person.accountId, ask, { tx: within(tx), person: s.person.accountId }) })), [])
  assert.equal(most, 1)
  const outside = await s.runs.resolve(s.person.accountId, ask, { person: s.person.accountId })
  assert.ok(outside.chosen)
  assert.deepEqual(answer, outside)
})
