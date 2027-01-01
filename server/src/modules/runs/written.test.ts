import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { WorkSpec } from '../../../../shared/index.ts'
import type { StartInput } from './index.ts'
import { bench, REPO } from './testing/router.ts'

type Bench = Awaited<ReturnType<typeof bench>>

const jobWrites = async ({ platform: { db } }: Bench, act: () => Promise<unknown>): Promise<string[]> => {
  const { tx } = db
  const seen: string[] = []
  db.tx = run => tx.call(db, inner => run({
    ...inner,
    query: (sql, params) => {
      const [write] = /(insert into|update) runs_(runs|sessions)/.exec(sql) ?? []
      if (write && !sql.includes("state = 'lost'")) seen.push(write)
      return inner.query(sql, params)
    },
  })) as ReturnType<typeof run>
  try {
    await act()
  } finally {
    db.tx = tx
  }
  return seen
}

for (const kind of ['message', 'build'] as const) test(`a new job of the kind ${kind} is written once, with its conversation, and pages see the same as before`, async () => {
  const s = await bench()
  const me = s.person.accountId
  const laptop = await s.computer('Laptop')
  const { id: account, source } = await s.keyOf(laptop, 'claude')
  const work = { action: 'build', order: 'wor_1', key: 'WO-1', attempt: 1, title: 'Add it', repository: REPO, branch: 'legan/wo-1', from: null, account, proxy: null } as WorkSpec
  const ask = (n: number): StartInput => ({ sessionId: 'ses-1', requestId: `ask-${n}`, message: `Do ${n}.`, startedBy: me, ...(kind === 'build' && { prompt: `Do ${n}.`, machineId: laptop.machineId, pick: { source, machine: laptop.machineId }, work }) }) as StartInput

  const jobs: string[] = []
  for (const n of [1, 2]) {
    assert.deepEqual(await jobWrites(s, async () => { jobs.push((await s.runs.start(me, ask(n))).id) }), ['insert into runs_runs', 'insert into runs_sessions'])
    const session = await s.record(me, 'agentSessions', 'ses-1')
    assert.ok(session)
    assert.deepEqual((session['activities'] as { type: string; body: string; requestId: string }[]).filter(one => one.type === 'prompt').map(one => [one.body, one.requestId]), Array.from({ length: n }, (_, i) => [`Do ${i + 1}.`, `ask-${i + 1}`]))
    assert.deepEqual((session['runs'] as { id: string }[]).map(one => one.id), jobs)
    const [spec] = await s.claim(laptop)
    assert.ok(spec)
    assert.equal(spec.id, jobs.at(-1))
    await s.finish(laptop, spec.id, spec.leaseToken)
  }

  const first = (await s.changes(me)).filter(({ collection }) => collection === 'agentSessions' || collection === 'agentRuns').slice(0, 3)
  assert.deepEqual(first.map(({ collection, id }) => [collection, id]), [['agentSessions', 'ses-1'], ['agentRuns', jobs[0]], ['agentSessions', 'ses-1']])
})
