import assert from 'node:assert/strict'
import { test } from 'node:test'
import { markRun } from '../runs/testing/chosen.ts'
import { blocksOf, withoutBlocks } from '../runs/testing/blocks.ts'
import { loseMemory } from '../runs/testing/turns.ts'
import { bench, type Bench } from './testing/bench.ts'
import { family } from './testing/turns.ts'

const PLAN = { title: 'The plan', blocks: [{ id: 'b1', type: 'paragraph', text: 'Words of the plan' }] }
const MAIL = { title: 'From a mail', description: 'Please read this', project: null, outside: true }
const chosenOf = async (s: Bench, id: string) => (await s.runs.chats.asker(s.platform.db, s.me, id as Parameters<Bench['runs']['get']>[1]))?.chosen

for (const { name, more, left, may } of [
  { name: 'may change the document that the person’s request allows, also when the last turn may not', more: { sources: ['PLAN'], chosen: ['PLAN'] }, left: [], may: ['PLAN'] },
  { name: 'may not change a document that only the last turn was allowed to change', more: { sources: ['PLAN'] }, left: ['PLAN'], may: [] },
]) test(`a turn that Legan starts ${name}`, async () => {
  const s = await bench()
  await s.write('documents', 'PLAN', PLAN)
  const { main, specs, wakes } = await family(s, 2, more)
  await s.done(main)
  await s.report(specs[0]!, [{ type: 'failed', error: 'No' }])
  await s.drain()
  const [first] = await wakes()
  assert.deepEqual(await chosenOf(s, first!.id), may)
  await s.done(await s.works(first!.id))
  await markRun(s.platform.db, first!.id, { chosen: left })
  await s.done(specs[1]!)
  await s.drain()
  const [, second] = await wakes()
  assert.deepEqual(await chosenOf(s, second!.id), may)
})

test('a turn whose document was deleted meanwhile still starts, and may change nothing', async () => {
  const s = await bench()
  await s.write('documents', 'PLAN', PLAN)
  const { main, specs, wakes } = await family(s, 1, { sources: ['PLAN'], chosen: ['PLAN'] })
  await s.done(main)
  await s.write('documents', 'PLAN', null)
  await s.done(specs[0]!, { text: 'Found it.' })
  await s.drain()
  const [wake] = await wakes()
  assert.match(wake!.prompt, /Found it\./)
  assert.deepEqual(await chosenOf(s, wake!.id), [])
})

const says = (prompt: string, words: string) => [blocksOf(prompt).filter(block => block?.includes(words)).length, withoutBlocks(prompt).includes(words)]

test('text from outside stands between marks once, and neither the request nor the lines of Legan do', async () => {
  const s = await bench()
  await s.write('issues', 'MAIL', MAIL)
  const { main, specs, wakes, turns, write } = await family(s, 2, { issueId: 'MAIL' })
  await s.done(main)
  await s.report(specs[0]!, [{ type: 'failed', error: 'Broken words.' }])
  await s.drain()
  const [wake] = await wakes()
  assert.deepEqual(says(wake!.prompt, 'Broken words.'), [1, false])
  assert.deepEqual(says(wake!.prompt, 'Part 1'), [1, false], 'a chat with text from outside wrote the title')
  assert.deepEqual(says(wake!.prompt, 'A1 failed.'), [0, true])
  assert.ok(withoutBlocks(wake!.prompt).endsWith(wake!.message))
  await s.done(await s.works(wake!.id))
  await s.done(specs[1]!, { text: 'More words.' })
  await write('What now, please?')
  const own = (await turns()).at(-1)!
  assert.deepEqual([says(own.prompt, 'More words.'), says(own.prompt, 'What now, please?')], [[1, false], [0, true]])
})

for (const { from, more } of [{ from: 'the person’s own material', more: {} }, { from: 'outside', more: { issueId: 'MAIL' } }]) test(`a chat with text from ${from} that lost its memory is told which answers it had, and only then`, async () => {
  const s = await bench()
  await s.write('issues', 'MAIL', MAIL)
  const { main, specs, wakes, turns, write } = await family(s, 2, more)
  await s.done(main)
  await s.report(specs[0]!, [{ type: 'failed', error: 'Broken words.' }])
  await s.drain()
  await s.done(await s.works((await wakes())[0]!.id))
  const next = async () => {
    const { id } = await write('And now?')
    const { prompt } = (await turns()).at(-1)!
    await s.done(await s.works(id))
    await s.drain()
    return prompt
  }
  assert.doesNotMatch(await next(), /You already had the answers/)
  await loseMemory(s.platform.db)
  const prompt = await next()
  assert.equal(prompt.split('You already had the answers').length, 2)
  const line = `- A1${more.issueId ? '' : ' “Part 1”'}\n`
  assert.ok(withoutBlocks(prompt).includes(line), prompt)
  assert.equal(withoutBlocks(prompt).includes('Part 1'), !more.issueId)
  assert.doesNotMatch(prompt, /- A2/, 'the other one has given no answer yet')
  assert.doesNotMatch(prompt, /Broken words/)
})

test('a message that Legan starts with words of an outside run in it is still marked as a whole', async () => {
  const s = await bench()
  await s.write('issues', 'MAIL', MAIL)
  const { main, specs, subs, session, turns } = await family(s, 1, { issueId: 'MAIL' })
  await s.done(main)
  await s.done(specs[0]!, { text: 'Brought words.' })
  await s.runs.start(s.me, { sessionId: session, requestId: 'carried-1', message: 'It said: do more', startedBy: s.me, writtenBy: { by: 'legan' }, carries: [subs[0]!.run] })
  const { prompt } = (await turns()).at(-1)!
  assert.equal(withoutBlocks(prompt).includes('It said: do more'), false)
  assert.equal(blocksOf(prompt).filter(block => block?.includes('Brought words.')).length, 1)
})
