import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bench } from './testing/bench.ts'
import { beside, firstThen, holdsIt, lookerOf, settle, writesTurn } from './testing/sideBySide.ts'
import { family } from './testing/turns.ts'

const toldRows = async (s: Awaited<ReturnType<typeof bench>>, what: string) => (await s.platform.db.query('select 1 from subagents_told where account_id = $1 and what = $2', [s.me, what])).rows.length

async function pair(t: { after(fn: () => unknown): void }, count: number) {
  const s = await bench()
  const other = await beside(s)
  t.after(() => other.platform.close())
  return { s, other, ...await family(s, count) }
}

test('two servers that report the end of a chat at one moment say it once', async t => {
  const { s, other, main, specs, session } = await pair(t, 1)
  await s.done(main)
  await s.settings(null, { subagents: { on: false } })
  await s.done(specs[0]!)
  other.platform.clock.now = () => new Date(s.platform.clock.now().getTime() + 1)
  await firstThen(other, holdsIt(s, session), () => lookerOf(other)(s.me, session), () => lookerOf(s)(s.me, session))
  const entry = (await s.records.list(s.me, 'inbox')).find(({ data }) => data?.['session'] === session)
  assert.deepEqual([entry?.data?.['outcome'], entry?.rev], ['done', 1])
})

test('a question that a message of the person has just brought to the main chat is not asked to the person too', async t => {
  const { s, other, main, specs, session, wakes } = await pair(t, 2)
  await s.done(main)
  await s.report(specs[0]!, [{ type: 'failed', error: 'No such file' }])
  await s.drain()
  await s.report(await s.works((await wakes())[0]!.id), [{ type: 'failed', error: 'Broken' }])
  await s.drain()
  await s.report(specs[1]!, [{ type: 'question', text: 'Which of the two files is newer?' }])
  const write = () => other.runs.start(s.me, { sessionId: session, requestId: 'own', message: 'Go on', startedBy: s.me })
  const [own] = await firstThen(other, await writesTurn(s, session), write, () => lookerOf(s)(s.me, session))
  await settle(s, other)
  assert.match((await s.works(own.id)).prompt, /Which of the two files is newer\?/)
  assert.equal(await toldRows(s, 'asked_person'), 0)
})

test('a chat whose newest turn changed while Legan was about to wake it is looked at again, and goes on from the newest one', async () => {
  const s = await bench()
  await s.write('documents', 'NEWER', { title: 'The newer plan', blocks: [{ id: 'b1', type: 'paragraph', text: 'Own' }] })
  const { main, specs, session, wakes, write } = await family(s, 2)
  await s.done(main)
  await s.report(specs[0]!, [{ type: 'failed', error: 'First.' }])
  let isChanged = false
  const start: typeof s.runs.start = async (...given) => {
    if (!isChanged) {
      isChanged = true
      await s.done(await s.works((await write('Use the newer plan', { chosen: 'by the person in the app', sources: ['NEWER'] })).id))
      await s.report(specs[1]!, [{ type: 'failed', error: 'Second.' }])
    }
    return s.runs.start(...given)
  }
  await lookerOf({ ...s, runs: { ...s.runs, start } })(s.me, session)
  assert.equal((await wakes()).length, 0)
  await s.drain()
  const woken = await wakes()
  assert.equal(woken.length, 1)
  assert.deepEqual(woken[0]!.chosen, ['NEWER'])
  assert.match(woken[0]!.prompt, /Second\./)
})

test('a sub-agent whose question the person stops is told to the main chat', async () => {
  const s = await bench()
  const { main, specs, subs, session, wakes } = await family(s, 1)
  await s.done(main)
  await s.report(specs[0]!, [{ type: 'question', text: 'May I use the web for this?' }])
  await s.drain()
  assert.equal((await wakes()).length, 0)
  assert.ok(await s.subagents.stop(s.me, s.me, session, subs[0]!.session, 'person'))
  await s.drain()
  assert.equal((await wakes()).length, 1)
  assert.match((await wakes())[0]!.prompt, /was stopped by the person/)
})

test('a main chat whose computer is away for a moment is still at work: nothing starts, and its sub-agent’s question waits for it', async () => {
  const s = await bench()
  const { main, specs, session, turns } = await family(s, 1)
  await s.report(main, [])
  await s.report(specs[0]!, [{ type: 'question', text: 'Which of the two files is newer?' }])
  for (let i = 0; i < 40; i++) {
    s.platform.clock.advance(5000)
    await s.runs.sweep()
    await s.drain()
  }
  assert.equal((await s.run(main.id)).state, 'lost')
  assert.equal((await turns()).length, 1)
  assert.equal(await toldRows(s, 'asked_person'), 0)
  assert.notEqual((await s.subagents.waits(s.me, s.me, session))?.goesOn, 'with_your_message')
})
