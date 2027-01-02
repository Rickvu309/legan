import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunId } from '../../platform/index.ts'
import { turnsIn } from '../runs/testing/turns.ts'
import { open } from './testing/messagesNow.ts'
import { beside, deadlocksIn, meetAtWrite } from './testing/sideBySide.ts'

const GIVES = { 'it gave a message to the computer': /set told_at = \$4/, 'it looked at the document': /data \?\| array\['outside', 'source'\]/ }
const MOMENTS = { plain: { ...GIVES, 'it began to start the turn': /with chosen as/ }, marked: GIVES }
const ACTS = ['the working turn is stopped', 'the waiting turn is stopped', 'the computer is removed'] as const

for (const [what, moments] of Object.entries(MOMENTS)) for (const [when, moment] of Object.entries(moments)) for (const act of ACTS) test(`a poll that gives a message and starts a turn with a ${what} document meets no deadlock when ${act} after ${when}`, async t => {
  const s = await open()
  const other = await beside(s)
  t.after(() => other.platform.close())
  await s.write('documents', 'PLAN', { title: 'Plan', blocks: [{ id: 'a', type: 'paragraph', text: 'Own' }] })
  const working = await s.begin()
  await s.writes('And this')
  const waiting = await s.runs.start(s.me, { sessionId: 'ses-plan0000', requestId: 'plan', message: 'Read it', startedBy: s.me, sources: ['PLAN'] })
  assert.deepEqual([waiting.state, waiting.mode, waiting.web], ['queued', 'work', true])
  if (what === 'marked') await s.platform.db.tx(tx => s.records.markInPlace(tx, s.me, 'documents', ['PLAN']))
  const deadlocks = deadlocksIn(s, other)
  const does: Record<(typeof ACTS)[number], () => Promise<unknown>> = {
    'the working turn is stopped': () => other.runs.stop(s.me, working.id as RunId),
    'the waiting turn is stopped': () => other.runs.stop(s.me, waiting.id),
    'the computer is removed': async () => assert.ok((await other.app.request(`/api/machines/${s.desk.machineId}`, { method: 'DELETE', headers: s.person.headers })).ok),
  }
  const [commands] = await meetAtWrite(s, moment, () => s.polls([working.id]).catch((error: { actual?: unknown }) => {
    if (act !== 'the computer is removed' || error.actual !== 401) throw error
    return null
  }), does[act])
  assert.deepEqual(deadlocks, [])
  const given = commands?.flatMap(command => (command.type === 'run' ? [command.run.mode] : command.type === 'say' ? [command.text] : []))
  const isStoppedBefore = act === 'the working turn is stopped' && when !== 'it gave a message to the computer'
  if (given) assert.deepEqual(given.filter(one => what === 'marked' || one !== 'work'), isStoppedBefore ? [] : ['And this'])
  if (isStoppedBefore) assert.deepEqual((await s.line()).map(({ state, run }) => [state, run]), [['handed', working.id]])
  assert.equal((await turnsIn(s.platform.db, s.me, 'ses-plan0000')).length, 1)
})
