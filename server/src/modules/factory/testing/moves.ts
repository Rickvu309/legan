import assert from 'node:assert/strict'
import type { WorkReview } from '../../../../../shared/index.ts'
import type { RunSpec } from '../../machines/index.ts'
import { evidence, setupBuilds } from './builds.ts'

export const LEFT = 'd'.repeat(40)
const MINUTE = 60_000
const LENT = { proxy: { address: '100.64.0.9:47810', name: null } }

export const only = (specs: RunSpec[]): RunSpec => {
  assert.equal(specs.length, 1)
  return specs[0]!
}

export async function setupMoves() {
  const timed: (() => unknown)[] = []
  const s = await setupBuilds({}, { every: (ms, run) => { if (ms === MINUTE) timed.push(run) } })
  const laptop = await s.computer(s.person, 'Laptop')
  const take = async (from = s.desk) => only(await from.claim([], LENT))
  await s.desk.claim([], LENT)
  await laptop.claim([], LENT)
  const move = async (requestId = 'move', n = 1, to = laptop) => {
    const moved = await s.call(s.person, 'POST', `/factory/attempts/${s.id}:${n}/move`, { requestId, pick: { source: `${to.account}/1`, machine: to.machineId, model: 'haiku' } })
    await s.platform.outbox.drain()
    return moved
  }
  const saves = async (spec: RunSpec, facts: Record<string, unknown>) => {
    const res = await s.request(`/api/runner/runs/${spec.id}/unfinished`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${s.desk.token}` }, body: JSON.stringify({ leaseToken: spec.leaseToken, ...facts }) })
    assert.equal(res.status, 200)
    await s.platform.outbox.drain()
  }
  const works = async () => {
    const spec = await take()
    await s.desk.report(spec, [{ seq: 1, type: 'started', sessionId: `agent-${spec.id}` }])
    return spec
  }
  const stops = (spec: RunSpec) => s.desk.report(spec, [{ seq: 2, type: 'stopped' }])
  const stop = (run: string, who = s.person) => s.settle(s.call<{ run: { id: string; state: string } }>(who, 'POST', `/runs/${run}/stop`, {}))
  const minute = async () => {
    for (const run of timed) await run()
    await s.platform.outbox.drain()
  }
  const leavesCode = async () => {
    await s.press('one')
    const spec = await works()
    await stop(spec.id)
    await stops(spec)
    await saves(spec, { commit: LEFT })
  }
  const isReviewed = async () => {
    await s.press('one')
    await s.desk.report(await take(), [{ seq: 1, type: 'done', text: 'Done', evidence: evidence() }])
    const review: WorkReview = {
      id: 'review-1', order: s.id, attempt: `${s.id}:1`, n: 1, decision: 'changes_requested', findings: ['defect'], note: 'Send only one reminder.', criteria: [{ id: 'c1', verdict: 'unmet', note: 'It sends two.' }],
      unproved: [], proposal: null, guidance: null, at: s.platform.clock.now().toISOString(), by: 'an',
    }
    await s.inTx(tx => s.orders.record(tx, s.person.accountId, { review }))
  }
  return { ...s, laptop, take, move, saves, works, stops, stop, minute, leavesCode, isReviewed }
}
