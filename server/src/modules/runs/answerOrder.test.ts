import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Tx } from '../../platform/index.ts'
import { inThisOrder } from '../../platform/testing/index.ts'
import { bench } from './testing/router.ts'

async function waiting() {
  const base = await bench()
  const s = { ...base, accountId: base.person.accountId }
  const desk = await s.computer('Desk')
  const asked = await s.start({ sessionId: 'talk', kind: 'message', issueId: 'iss-1' })
  const [spec] = await s.claim(desk)
  assert.ok(spec)
  await s.finish(desk, asked.id, spec.leaseToken, { type: 'question', text: 'Which floor?' })
  return { ...s, desk, asked }
}

test('answers at the same moment: one sent twice gets its own run both times, a later one is told that a newer run has started, and one behind a stop is not taken', async () => {
  const s = await waiting()
  const answer = (requestId: string) => () => s.runs.answer(s.accountId, s.asked.id, { startedBy: s.accountId, text: 'The third', requestId }).then(({ id }) => id, (error: { code: string }) => error.code)
  const held = (tx: Tx) => s.runs.stopTogether(tx, s.accountId, [s.asked.id], () => false)
  const [first, again, late] = await inThisOrder(s.platform, held, [answer('one'), answer('one'), answer('two')])
  assert.deepEqual([again, late], [first, 'run_superseded'])
  assert.deepEqual((await s.claim(s.desk)).map(spec => spec.id), [first])

  const other = await waiting()
  const [, behind] = await inThisOrder(other.platform, tx => other.runs.stopTogether(tx, other.accountId, [other.asked.id], () => false), [
    () => other.platform.db.tx(tx => other.runs.stopTogether(tx, other.accountId, [other.asked.id], () => true)),
    () => other.runs.answer(other.accountId, other.asked.id, { startedBy: other.accountId, text: 'The third' }).catch((error: { code: string }) => error.code),
  ])
  assert.equal(behind, 'not_waiting')
  assert.deepEqual(await other.claim(other.desk), [])
})

test('a word about the result of an earlier run and a report of the newer run in the same conversation at the same moment are both kept', async () => {
  const s = await waiting()
  const next = await s.start({ sessionId: 'talk', kind: 'message', issueId: 'iss-1' })
  const [spec] = await s.claim(s.desk)
  assert.equal(spec?.id, next.id)
  const reports = async () => (await s.report(s.desk.token, next.id, spec!.leaseToken, [{ seq: 1, type: 'started' }, { seq: 2, type: 'done', text: 'It is on the third floor.' }])).status
  const [reported, explained] = await inThisOrder(s.platform, tx => s.records.mutate(s.accountId, 'browser', [], { tx }), [
    reports,
    () => s.platform.db.tx(tx => s.runs.explain(tx, s.accountId, s.asked.id, 'document', async () => ({ text: 'The document was not changed.', attach: [] }))).then(() => 'told', (error: { code: string }) => error.code),
  ])
  assert.deepEqual([reported, explained], [200, 'told'])
  const said = (await s.records.get<string>(s.accountId, 'agentSessions', 'talk'))?.data?.['activities'] as { runId?: string; body?: string }[]
  const bodies = said.map(({ runId, body }) => [runId, body])
  for (const [runId, body] of [[next.id, 'It is on the third floor.'], [s.asked.id, 'The document was not changed.']]) assert.ok(bodies.some(line => line[0] === runId && line[1] === body), `“${body}” is missing`)
})

const [ONE, TWO] = ['b5a0c2d4-0000-4000-8000-000000000031', 'b5a0c2d4-0000-4000-8000-000000000032']

async function talked() {
  const s = await waiting()
  const ids = [s.asked.id]
  for (const sessionId of [ONE, TWO]) {
    const run = await s.start({ sessionId: 'talk', kind: 'message', issueId: 'iss-1' })
    const [spec] = await s.claim(s.desk)
    assert.equal((await s.report(s.desk.token, run.id, spec?.leaseToken ?? '', [{ seq: 1, type: 'started', sessionId }, { seq: 2, type: 'done', text: 'Done.' }])).status, 200)
    ids.push(run.id)
  }
  return { ...s, ids }
}

type Talked = Awaited<ReturnType<typeof talked>>
const next = { sessionId: 'talk', kind: 'message' as const, issueId: 'iss-1', requestId: 'next' }
const lockWaits = async (s: Talked) => {
  for (const end = Date.now() + 2000; Date.now() < end; await new Promise(resolve => setTimeout(resolve, 10))) {
    if ((await s.platform.db.query("select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'")).rowCount) return
  }
  assert.fail('nothing waits for the workspace')
}

for (const [what, given, write, conversation] of [
  ['a result is explained', async () => null, s => s.platform.db.tx(tx => s.runs.explain(tx, s.accountId, s.asked.id, 'document', async () => ({ text: 'The document was not changed.', attach: [] }))), 'talk'],
  ['a new conversation starts', async () => null, s => s.start({ ...next, sessionId: 'fresh' }), 'fresh'],
  ['a computer says that its agent no longer has the conversation', async s => {
    await s.start(next)
    const [spec] = await s.claim(s.desk)
    assert.equal(spec?.resumeSessionId, TWO)
    return spec
  }, async (s, spec) => assert.equal((await s.report(s.desk.token, spec!.id, spec!.leaseToken, [{ seq: 1, type: 'failed', reason: 'conversation_gone', error: 'Gone' }])).status, 200), 'talk'],
  ['a run asks for the whole request again', async s => {
    s.runs.material(async (_tx, run) => (run.requestId === 'next' ? 'gone' : null))
    await s.start(next)
    return null
  }, async s => assert.deepEqual(await s.claim(s.desk), []), 'talk'],
] as [string, (s: Talked) => Promise<Awaited<ReturnType<Talked['claim']>>[number] | null>, (s: Talked, spec: Awaited<ReturnType<Talked['claim']>>[number] | null) => Promise<unknown>, string][]) {
  test(`a conversation is written with its workspace held first when ${what}`, async () => {
    const s = await talked()
    const spec = await given(s)
    let writing: Promise<unknown> | undefined
    await s.platform.db.tx(async tx => {
      await s.records.mutate(s.accountId, 'browser', [], { tx })
      writing = write(s, spec)
      writing.catch(() => {})
      await lockWaits(s)
      await tx.query(`insert into runs_sessions (account_id, session_id, activities, runs, plan, agent_session_id) values ($1, $2, '[]', '[]', null, null) on conflict (account_id, session_id) do update set plan = runs_sessions.plan`, [s.accountId, conversation])
    })
    await writing
  })
}
