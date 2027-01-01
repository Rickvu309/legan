import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunId } from '../../platform/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { markOutside } from '../runs/testing/turns.ts'
import { deckIdOf, s, toolsOf } from './testing/deckRuns.ts'

const MINE = 'ses-mine'

const opened = async (spec: RunSpec) => s.call(toolsOf(spec), 'airdesign_execute', { deck: await deckIdOf(toolsOf(spec)), script: 'get({ target: "s:4" })' })

async function waiting(name: string) {
  const [mine, other] = [`${MINE}-${name}`, `ses-other-${name}`]
  const made = await s.start('Make slides', { sessionId: mine })
  const first = await s.claim()
  await s.title(toolsOf(first), 'Early title')
  await s.finish(first)
  await s.start('Change it', { sessionId: other, documentId: `deck-${made.id}` })
  const changing = await s.claim()
  const run = await s.start('And now mine', { sessionId: mine })
  assert.deepEqual([run.mode, run.web], ['work', true])
  const change = async (from: 'someone else' | 'the person') => {
    if (from === 'someone else') await markOutside(s.platform.db, changing.id as RunId, true)
    await s.title(toolsOf(changing), 'Late title')
    await s.finish(changing)
  }
  return { run, change }
}

test('a turn that opens a deck goes out without the web when the deck got text from someone else while it waited', async () => {
  const { run, change } = await waiting('waits')
  await change('someone else')
  assert.deepEqual(await s.poll(), [])
  const spec = await s.claim()
  assert.deepEqual([spec.id, spec.mode, spec.web], [run.id, 'outside', false])
  assert.match(await opened(spec), /Late title/)
  await s.finish(spec)
})

test('a turn that opens a deck keeps the web when only the person’s own chat changed it', async () => {
  const { run, change } = await waiting('own')
  await change('the person')
  const spec = await s.claim()
  assert.deepEqual([spec.id, spec.mode, spec.web], [run.id, 'work', true])
  assert.match(await opened(spec), /Late title/)
  await s.finish(spec)
})

test('a deck that changes between the look at it and the start is not opened in that turn with the web', async t => {
  const { run, change } = await waiting('between')
  const { anyOutside } = s.records
  let isFirst = true
  t.mock.method(s.records, 'anyOutside', async (...asked: Parameters<typeof anyOutside>) => {
    const answer = await anyOutside(...asked)
    if (isFirst) {
      isFirst = false
      await change('someone else')
    }
    return answer
  })
  assert.deepEqual(await s.poll(), [])
  assert.deepEqual(await s.poll(), [])
  const spec = await s.claim()
  assert.deepEqual([spec.id, spec.mode, spec.web], [run.id, 'outside', false])
  assert.match(await opened(spec), /Late title/)
  await s.finish(spec)
})
