import assert from 'node:assert/strict'
import { test } from 'node:test'
import { newId } from '../../platform/index.ts'
import { markRun } from '../runs/testing/chosen.ts'
import { bench } from './testing/bench.ts'
import { makes } from './testing/makes.ts'
import { family } from './testing/turns.ts'

const page = (id: string) => ({ title: `Document ${id}`, blocks: [{ id: `${id}-1`, type: 'paragraph', text: 'Own' }] })

test('a turn of another person in the chat of a sub-agent stops nothing: its words stay out, and the rest comes', async () => {
  const s = await bench()
  const { main, session, subs, specs, turns, wakes, write } = await family(s, 2)
  await s.done(main)
  await s.done(specs[0]!, { text: 'One.' })
  const other = await s.runs.start(s.me, { sessionId: subs[0]!.session, requestId: 'other', message: 'Mine', startedBy: s.me })
  const spec = await s.works(other.id)
  await s.done(spec, { text: 'Their words.', files: [await makes(s, spec, 'theirs.md')] })
  await markRun(s.platform.db, other.id, { startedBy: newId('acct') })
  await s.done(specs[1]!, { text: 'Two.' })
  await s.drain()
  const [wake] = await wakes()
  assert.match(wake!.prompt, /Two\./)
  assert.match(wake!.prompt, /belongs to another person, so its words are not here/)
  assert.doesNotMatch(wake!.prompt, /Their words/)
  assert.deepEqual((await s.run(wake!.id)).inputs, [])
  await s.done(await s.works(wake!.id))
  await write()
  assert.doesNotMatch((await turns()).at(-1)!.prompt, /Their words/)
  assert.equal(await s.subagents.waits(s.me, newId('acct'), session), null)
})

test('after a wake-up that failed, the person’s next message has no old yes, and trying the wake-up again keeps it', async () => {
  const s = await bench()
  await s.write('documents', 'A', page('A'))
  const { main, specs, turns, wakes, write } = await family(s, 1, { sources: ['A'], chosen: ['A'] })
  await s.done(main)
  await s.done(specs[0]!)
  await s.drain()
  const [wake] = await wakes()
  assert.deepEqual(wake!.chosen, ['A'])
  await s.report(await s.works(wake!.id), [{ type: 'failed', error: 'No network' }])
  const again = await s.runs.rerun(s.me, wake!.id, { requestId: 'again', startedBy: s.me })
  assert.deepEqual((await turns()).at(-1)!.chosen, ['A'])
  await s.report(await s.works(again.id), [{ type: 'failed', error: 'No network' }])
  await write('Something else')
  assert.deepEqual((await turns()).at(-1)!.chosen, [])
})

test('the numbers of a main chat go with it, and stay when only a sub-agent is deleted', async () => {
  const s = await bench()
  const { main, session, subs, specs } = await family(s, 1)
  await s.done(main)
  await s.done(specs[0]!)
  const given = async () => (await s.platform.db.query<{ given: number }>('select given from subagents_counts where account_id = $1 and main_session = $2', [s.me, session])).rows.map(row => row.given)
  await s.write('agentSessions', subs[0]!.session, null)
  await s.drain()
  assert.deepEqual(await given(), [1])
  await s.write('agentSessions', session, null)
  await s.drain()
  assert.deepEqual(await given(), [])
})

test('a wake-up takes no yes from the request of another chat', async () => {
  const s = await bench()
  await s.write('documents', 'A', page('A'))
  const { main, specs, wakes } = await family(s, 1, { sources: ['A'], chosen: ['A'] })
  await s.done(main)
  await markRun(s.platform.db, main.id, { startedBy: newId('acct') })
  await s.done(specs[0]!)
  await s.drain()
  assert.deepEqual((await wakes()).map(({ chosen }) => chosen), [[]])
})
