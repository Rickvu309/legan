import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunId } from '../../platform/index.ts'
import { blocksOf, withoutBlocks } from '../runs/testing/blocks.ts'
import { bench, type Bench } from './testing/bench.ts'
import { family } from './testing/turns.ts'

const page = (id: string, more: object = {}) => ({ title: `Document ${id}`, blocks: [{ id: `${id}-1`, type: 'paragraph', text: 'Own' }], ...more })
const issue = { title: 'An issue', description: 'Own', project: null }
const mark = (s: Bench, collection: 'documents' | 'issues', id: string) => s.platform.db.tx(tx => s.records.markInPlace(tx, s.me, collection, [id]))

async function answered(asks: object, before: (s: Bench) => Promise<unknown> = async () => {}) {
  const s = await bench()
  await s.write('documents', 'B', page('B'))
  await s.write('issues', 'ISS', issue)
  await before(s)
  const f = await family(s, 1)
  await s.done(f.main)
  await s.done(f.specs[0]!, { text: 'Nothing yet.' })
  await s.drain()
  await s.done(await s.works((await f.wakes())[0]!.id))
  await s.drain()
  const own = await s.runs.start(s.me, { sessionId: f.subs[0]!.session, requestId: 'read-b', message: 'Read B', startedBy: s.me, ...asks })
  assert.deepEqual([own.mode, own.web], ['work', true])
  await s.done(await s.works(own.id), { text: 'Words of B.' })
  return { s, ...f, own }
}

for (const [name, asks, change] of [
  ['document', { sources: ['B'] }, (s: Bench) => mark(s, 'documents', 'B')],
  ['issue', { issueId: 'ISS' }, (s: Bench) => mark(s, 'issues', 'ISS')],
] as const) test(`a run counts by how the ${name} it read is judged now: its words come without the web, between marks`, async () => {
  const { s, write, turns, wakes, own } = await answered(asks)
  await change(s)
  assert.deepEqual([...await s.runs.chats.outsideNow(s.me, [own.id])], [own.id])
  const carried = await s.runs.start(s.me, { sessionId: 'other', requestId: 'carry', message: 'Go on', startedBy: s.me, carries: [own.id] })
  assert.deepEqual([carried.mode, carried.web], ['outside', false])
  await s.runs.stop(s.me, carried.id)
  const message = await write()
  const first = (await turns()).at(-1)!
  assert.deepEqual([first.mode, first.web], ['work', true])
  assert.doesNotMatch(first.prompt, /Words of B/)
  await s.done(await s.works(message.id))
  await s.drain()
  const wake = (await wakes()).at(-1)!
  assert.deepEqual([wake.mode, wake.web], ['outside', false])
  assert.ok(blocksOf(wake.prompt).some(block => block?.includes('Words of B.')))
  assert.ok(!withoutBlocks(wake.prompt).includes('Words of B.'))
})

test('a chat that had such words loses the web when the document is judged differently later', async () => {
  const { s, write, turns } = await answered({ sources: ['B'] })
  const message = await write()
  assert.match((await turns()).at(-1)!.prompt, /Words of B/)
  await s.done(await s.works(message.id))
  await mark(s, 'documents', 'B')
  await write('And now?')
  const next = (await turns()).at(-1)!
  assert.deepEqual([next.mode, next.web], ['outside', false])
})

test('a person’s own document that only belongs to an outside issue counts as their own, as in its own chat', async () => {
  const { s, own, write, turns } = await answered({ sources: ['OWN'] }, async on => {
    await on.write('issues', 'MAIL', { ...issue, outside: true })
    await on.write('documents', 'OWN', page('OWN', { issue: 'MAIL' }))
  })
  assert.deepEqual([...await s.runs.chats.outsideNow(s.me, [own.id as RunId])], [])
  await write()
  const turn = (await turns()).at(-1)!
  assert.deepEqual([turn.mode, turn.web], ['work', true])
  assert.match(turn.prompt, /Words of B/)
})

test('a title that a chat wrote before its document counted as outside stands between the marks after that', async () => {
  const s = await bench()
  await s.write('documents', 'B', page('B'))
  const f = await family(s, 0, { sources: ['B'] })
  const sub = await s.started(f.main.id, { title: 'Title from B' })
  const spec = await s.works(sub.run)
  await s.done(await s.works(f.main.id))
  await mark(s, 'documents', 'B')
  await s.done(spec, { text: 'Read.' })
  await s.drain()
  const { prompt } = (await f.wakes())[0]!
  const [, lines] = prompt.split('About your sub-agents.')
  assert.match(lines!, /A1 is done\./)
  assert.doesNotMatch(prompt, /A1 “Title from B”/)
  assert.ok(blocksOf(prompt).some(block => block?.includes('Title from B')))
})
