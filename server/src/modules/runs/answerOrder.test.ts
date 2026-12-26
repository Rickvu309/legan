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
  const answer = (requestId: string) => () => s.runs.answer(s.accountId, s.asked.id, { text: 'The third', requestId }).then(({ id }) => id, (error: { code: string }) => error.code)
  const held = (tx: Tx) => s.runs.stopTogether(tx, s.accountId, [s.asked.id], () => false)
  const [first, again, late] = await inThisOrder(s.platform, held, [answer('one'), answer('one'), answer('two')])
  assert.deepEqual([again, late], [first, 'run_superseded'])
  assert.deepEqual((await s.claim(s.desk)).map(spec => spec.id), [first])

  const other = await waiting()
  const [, behind] = await inThisOrder(other.platform, tx => other.runs.stopTogether(tx, other.accountId, [other.asked.id], () => false), [
    () => other.platform.db.tx(tx => other.runs.stopTogether(tx, other.accountId, [other.asked.id], () => true)),
    () => other.runs.answer(other.accountId, other.asked.id, { text: 'The third' }).catch((error: { code: string }) => error.code),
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
