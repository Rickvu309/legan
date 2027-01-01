import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunId } from '../../platform/index.ts'
import { markOutside } from '../runs/testing/turns.ts'
import { bench, type Bench } from './testing/bench.ts'
import { makes } from './testing/makes.ts'
import { beforeQuery } from './testing/sideBySide.ts'
import { family } from './testing/turns.ts'
import { calm } from './testing/work.ts'

const NEWS = /was deleted by the person, so there will be no result\./g
const HAD = /SECRET RESULT/
const TELLS = /^\s*insert into subagents_told/

const removes = async (s: Bench, session: string) => {
  await s.write('agentSessions', session, null)
  await calm(s)
}
const told = (prompt: string) => [prompt.match(NEWS)?.length ?? 0, HAD.test(prompt), /Two\./.test(prompt)]
const taken = async (s: Bench, id: string) => (await s.poll(s.desk)).find(spec => spec.id === id) ?? s.works(id)

async function waiting(more: object = {}) {
  const s = await bench()
  const f = await family(s, 2)
  await s.done(f.main)
  await s.done(f.specs[1]!, { text: 'Two.' })
  await s.done(f.specs[0]!, { text: 'SECRET RESULT', ...more })
  await calm(s)
  const [wake] = await f.wakes()
  assert.deepEqual([wake!.state, told(wake!.prompt)], ['queued', [0, true, true]])
  return { s, f, wake: wake!, sub: f.subs[0]!.session }
}

test('a turn that waits has no text of a sub-agent that the person deletes, says so once, and keeps the other result', async () => {
  const { s, f, wake, sub } = await waiting()
  await removes(s, sub)
  const spec = await taken(s, wake.id)
  assert.deepEqual(told(spec.prompt), [1, false, true])
  await s.done(spec)
  await calm(s)
  assert.equal((await f.wakes()).length, 1)
  await f.write()
  assert.deepEqual(told((await f.turns()).at(-1)!.prompt), [0, false, false])
})

test('the message of the person that took a result along says it too', async () => {
  const s = await bench()
  const f = await family(s, 2)
  await s.done(f.specs[0]!, { text: 'SECRET RESULT' })
  await s.done(f.specs[1]!, { text: 'Two.' })
  await s.done(f.main)
  await f.write('What did they find?')
  await calm(s)
  const last = (await f.turns()).at(-1)!
  const had = told(last.prompt)
  await removes(s, f.subs[0]!.session)
  const { prompt } = await taken(s, last.id)
  assert.deepEqual([had[1], told(prompt).slice(0, 2)], [true, [1, false]])
  assert.match(prompt, /What did they find\?/)
})

test('both sub-agents of a waiting turn are deleted, one after the other', async () => {
  const { s, f, wake, sub } = await waiting()
  await removes(s, sub)
  await removes(s, f.subs[1]!.session)
  const spec = await taken(s, wake.id)
  assert.deepEqual(told(spec.prompt), [2, false, false])
})

test('a file of the deleted sub-agent goes with its text', async () => {
  const s = await bench()
  const f = await family(s, 2)
  await s.done(f.main)
  await s.done(f.specs[1]!, { text: 'Two.' })
  await s.done(f.specs[0]!, { text: 'SECRET RESULT', files: [await makes(s, f.specs[0]!, 'out/note.md', 'note')] })
  await calm(s)
  const [wake] = await f.wakes()
  const { inputs } = await s.run(wake!.id)
  assert.deepEqual(inputs.map(({ path }) => path), ['A1/note.md'])
  await removes(s, f.subs[0]!.session)
  const spec = await taken(s, wake!.id)
  assert.deepEqual([told(spec.prompt), spec.inputs], [[1, false, true], []])
})

for (const when of ['before the deletion', 'after it'] as const) test(`a result with text from someone else, marked ${when}: the waiting turn starts without it`, async () => {
  const { s, f, wake, sub } = await waiting()
  const marks = () => markOutside(s.platform.db, f.subs[0]!.run as RunId, true)
  if (when === 'before the deletion') await marks()
  await removes(s, sub)
  if (when === 'after it') await marks()
  assert.deepEqual(told((await taken(s, wake.id)).prompt), [1, false, true])
})

test('a question of the deleted sub-agent goes from the waiting turn too, and the deletion is told there and nowhere else', async () => {
  const s = await bench()
  const f = await family(s, 2)
  await s.done(f.main)
  await s.report(f.specs[0]!, [{ type: 'question', text: 'Is it the SECRET RESULT?' }])
  await calm(s)
  const [wake] = await f.wakes()
  assert.deepEqual([wake!.state, told(wake!.prompt)], ['queued', [0, true, false]])
  await removes(s, f.subs[0]!.session)
  const spec = await taken(s, wake!.id)
  assert.deepEqual(told(spec.prompt), [1, false, false])
  await s.done(spec)
  await calm(s)
  assert.equal((await f.wakes()).length, 1)
  await s.done(f.specs[1]!, { text: 'Two.' })
  await calm(s)
  assert.deepEqual(told((await f.wakes()).at(-1)!.prompt), [0, false, true])
})

test('a computer takes the turn while the sub-agent is deleted: the news comes with the next turn', async () => {
  const { s, f, wake, sub } = await waiting()
  let spec: Awaited<ReturnType<Bench['works']>> | undefined
  beforeQuery(s, TELLS, async () => { spec = await s.works(wake.id) })
  await removes(s, sub)
  assert.deepEqual(told(spec!.prompt), [0, true, true])
  await s.done(spec!)
  await calm(s)
  const [, next, ...more] = await f.wakes()
  assert.deepEqual([told(next!.prompt), more.length], [[1, false, false], 0])
  await s.done(await taken(s, next!.id))
  await calm(s)
  assert.equal((await f.wakes()).length, 2)
})
