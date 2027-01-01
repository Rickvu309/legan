import assert from 'node:assert/strict'
import type { Platform, Row } from '../../../platform/index.ts'
import type { TestPlatformOptions } from '../../../platform/testing/index.ts'
import type { RunSpec } from '../../machines/index.ts'
import { setup } from './bench.ts'
import { setupBuilds } from './builds.ts'

export const FIRST = 'd'.repeat(40)
export const SECOND = 'e'.repeat(40)
export const MINUTE = 60_000
export const DAY = 24 * 60 * MINUTE
export const LENT = { proxy: { address: '100.64.0.9:47810', name: null } }
export const LOST = /Nothing you changed then was kept/
export const HAS_ALL = /This folder already holds what you had changed by then/
export const HAS_SOME = /What you changed after that was not kept/

export const only = (specs: RunSpec[]): RunSpec => {
  assert.equal(specs.length, 1)
  return specs[0]!
}
export const buildIn = (spec: RunSpec) => (spec.work?.action === 'build' ? spec.work : assert.fail())
export const given = (spec: RunSpec) => buildIn(spec).code?.commit ?? null
export const told = (spec: RunSpec): string => {
  const { from, code } = buildIn(spec)
  return !from && code?.prompt ? code.prompt : spec.prompt
}

export function onceAfter({ db }: Platform, isIt: (sql: string) => boolean, then: () => Promise<unknown>): () => boolean {
  const { tx } = db
  let isHit = false
  db.tx = ((run, ...rest) => tx.call(db, inner => run({
    ...inner,
    query: async <R extends Row>(sql: string, params?: readonly unknown[]) => {
      const found = await inner.query<R>(sql, params)
      if (!isHit && isIt(sql)) {
        isHit = true
        await then()
      }
      return found
    },
  }), ...rest)) as typeof tx
  return () => isHit
}

export async function bench(options: TestPlatformOptions = {}) {
  const timed: (() => unknown)[] = []
  const s = await setupBuilds({}, { ...options, every: (ms, run) => { if (ms === MINUTE) timed.push(run) } })
  const laptop = await s.computer(s.person, 'Laptop')
  const claim = (running: string[] = [], runner = {}) => s.settle(s.desk.claim(running, { ...LENT, ...runner }))
  const run = async () => only(await claim())
  const post = (path: string, body: Record<string, unknown> = {}) => s.settle(s.call(s.person, 'POST', path, body))
  const tell = async (spec: RunSpec, facts: Record<string, unknown>, from = s.desk) => {
    const res = await s.settle(Promise.resolve(s.request(`/api/runner/runs/${spec.id}/unfinished`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${from.token}` }, body: JSON.stringify({ leaseToken: spec.leaseToken, ...facts }) })))
    assert.equal(res.status, 200)
  }
  const asks = async (spec: RunSpec, facts?: Record<string, unknown>) => {
    await s.desk.report(spec, [{ seq: 1, type: 'started', sessionId: 'agent' }, { seq: 2, type: 'question', text: 'Which table?' }])
    if (facts) await tell(spec, facts)
  }
  const asked = async (facts?: Record<string, unknown>) => {
    await s.press('one')
    const spec = await run()
    await asks(spec, facts)
    return spec
  }
  const answer = async (spec: RunSpec, text = 'The first.') => {
    const { status } = await post(`/runs/${spec.id}/answer`, { requestId: `answer-${spec.id}`, text })
    assert.equal(status, 200)
  }
  const begins = (spec: RunSpec) => s.desk.report(spec, [{ seq: 1, type: 'started', sessionId: 'agent' }])
  const ends = (spec: RunSpec, last: Record<string, unknown> = { type: 'failed', error: 'The agent ended.' }) => s.desk.report(spec, [{ seq: 2, ...last }])
  const move = async (n = 1) => {
    const { status } = await post(`/factory/attempts/${s.id}:${n}/move`, { requestId: `move-${n}`, pick: { source: `${laptop.account}/1`, machine: laptop.machineId, model: 'haiku' }, machine: laptop.machineId, account: laptop.account })
    assert.equal(status, 200)
  }
  const there = async () => only(await laptop.claim([], LENT))
  const minutes = async (n: number, connected = true) => {
    const got: RunSpec[] = []
    for (let i = 0; i < n; i++) {
      s.platform.clock.advance(MINUTE)
      if (connected) got.push(...await claim())
      await laptop.claim([], LENT)
      for (const look of timed) await look()
      await s.platform.outbox.drain()
    }
    return got
  }
  const failures = async () => (await s.records.list(s.person.accountId, 'inbox')).filter(({ data }) => JSON.stringify(data).includes('failed')).length
  const queued = async () => {
    const { run: latest } = await s.attempt(1)
    const shown = (await s.records.list(s.person.accountId, 'agentRuns')).find(({ id }) => id === latest)
    return shown?.data?.queuedReason ?? null
  }
  const beside = async () => {
    const other = await setup(undefined, { ...options, database: s.platform.database, start: s.platform.clock.now() })
    other.mayBuild(s.person, true)
    return other
  }
  const goneHere = async (spec: RunSpec) => {
    const sent = await s.request(`/api/runner/runs/${spec.id}/events`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${s.desk.token}` }, body: JSON.stringify({ leaseToken: spec.leaseToken, events: [{ seq: 1, type: 'code', how: 'summary', why: 'commit_gone' }] }) })
    assert.equal(sent.status, 200)
  }
  return { ...s, beside, goneHere, laptop, claim, run, post, tell, asks, asked, answer, begins, ends, move, there, minutes, failures, queued }
}
