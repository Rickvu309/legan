import assert from 'node:assert/strict'
import { test } from 'node:test'
import { newId } from '../../platform/index.ts'
import { markRun } from '../runs/testing/chosen.ts'
import { markWaiting } from '../runs/testing/turns.ts'
import { bench } from './testing/bench.ts'
import { makes } from './testing/makes.ts'
import { toolsOf } from './testing/tools.ts'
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

test('what a main chat has counted stays when a sub-agent or the chat itself is deleted', async () => {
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
  assert.deepEqual(await given(), [1])
})

test('what a main chat was told of a sub-agent goes with the chat of that sub-agent, its deletion takes that place, and all of it goes with the main chat', async () => {
  const s = await bench()
  const { main, session, subs, specs, wakes } = await family(s, 2)
  await s.done(main)
  for (const spec of specs) await s.done(spec)
  await s.drain()
  const [wake] = await wakes()
  const told = async () => (await s.platform.db.query<{ run: string; what: string; turn: string }>('select sub_run as run, what, told_in as turn from subagents_told where account_id = $1 and main_session = $2 order by sub_run', [s.me, session])).rows
  const result = (run: string) => ({ run, what: 'done', turn: wake!.id })
  assert.deepEqual(await told(), subs.map(({ run }) => result(run)))
  await s.write('agentSessions', subs[0]!.session, null)
  await s.drain()
  assert.deepEqual(await told(), [{ run: `gone_${subs[0]!.session}`, what: 'stopped', turn: wake!.id }, result(subs[1]!.run)])
  await s.write('agentSessions', session, null)
  await s.drain()
  assert.deepEqual(await told(), [])
})

test('why a turn of another person waits is said neither to the main chat nor to the owner', async () => {
  const s = await bench()
  const { main, session, subs, specs, wakes } = await family(s, 1)
  await s.done(main)
  await s.done(specs[0]!, { text: 'One.' })
  const other = await s.runs.start(s.me, { sessionId: subs[0]!.session, requestId: 'other', message: 'Mine', startedBy: s.me })
  await markRun(s.platform.db, other.id, { startedBy: newId('acct') })
  const why = '“Laptop of Mai” is offline.'
  await markWaiting(s.platform.db, other.id, 'chosen_offline', why)
  s.platform.clock.advance(4 * 60_000)
  await s.platform.db.tx(tx => s.platform.outbox.add(tx, 'runs.changed.subagents', 'look-again', { accountId: s.me, sessionId: session }))
  await s.drain()
  const said = JSON.stringify([await wakes(), await s.subagents.waits(s.me, s.me, session)])
  assert.match(said, /cant_start/)
  assert.doesNotMatch(said, /Mai/)
})

test('why a turn of another person failed is said neither in the next turn of the main chat nor by check_subagents', async () => {
  const s = await bench()
  const { main, subs, specs, wakes } = await family(s, 2)
  await s.done(main)
  const ends = { type: 'failed', error: 'Raw words', reason: 'account_signed_out' }
  await s.report(specs[1]!, [ends])
  await s.done(specs[0]!, { text: 'One.' })
  const other = await s.runs.start(s.me, { sessionId: subs[0]!.session, requestId: 'other', message: 'Mine', startedBy: s.me })
  await s.report(await s.works(other.id), [ends])
  await markRun(s.platform.db, other.id, { startedBy: newId('acct') })
  await s.drain()
  const [wake] = await wakes()
  assert.match(wake!.prompt, /A1 “Part 1” failed\. Its last turn belongs to another person/)
  assert.match(wake!.prompt, /A2 “Part 2” failed, because its AI is signed out/)
  await s.works(wake!.id)
  const checked = await (await toolsOf(s, wake!.id)).says('check_subagents')
  assert.match(checked, /A1 “Part 1”: failed\. /)
  assert.match(checked, /A2 “Part 2”: failed, because its AI is signed out/)
  for (const text of [checked, wake!.prompt]) assert.doesNotMatch(text, /Raw words/)
})

test('the time when a plan limit ends is told to the owner only for a turn of their own', async () => {
  const s = await bench()
  const { main, session, specs } = await family(s, 2)
  await s.done(main)
  const resetsAt = '2027-01-01T14:30:00.000Z'
  for (const spec of specs) await s.report(spec, [{ type: 'failed', error: 'Raw words', reason: 'plan_limit', limit: { window: 'five_hour', resetsAt } }])
  await markRun(s.platform.db, specs[0]!.id, { startedBy: newId('acct') })
  const waits = await s.subagents.waits(s.me, s.me, session)
  assert.deepEqual(waits?.subagents.map(({ name, state, until }) => [name, state, until]), [['A1', 'ended', undefined], ['A2', 'ended', resetsAt]])
})
