import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { setPollHold } from '../machines/index.ts'
import { open } from './testing/messagesNow.ts'

test('a message in an answer that nobody reads any more reaches the next poll of the same computer after two seconds', async () => {
  const s = await open()
  const spec = await s.begin()
  setPollHold(s.platform, 20_000)
  const polls = [s.gets(spec)]
  await sleep(200)
  polls.push(s.gets(spec))
  await sleep(200)
  await s.writes('One')
  const heard = polls.map((poll, i) => poll.then(said => ({ said, i })))
  const first = await Promise.race(heard)
  assert.deepEqual(first.said, ['say One'])
  const from = s.platform.clock.now().getTime()
  const ticks = setInterval(() => s.platform.clock.advance(50), 50)
  try {
    assert.deepEqual((await heard[1 - first.i]!).said, ['say One'])
  } finally {
    clearInterval(ticks)
  }
  const took = s.platform.clock.now().getTime() - from
  assert.ok(took >= 1900 && took < 3000, `${took} ms`)
})

test('a message that the computer confirmed and the person takes back is asked for every ten seconds, not every two', async () => {
  const s = await open()
  const spec = await s.begin()
  const [one] = await s.handed(spec, 'One')
  await s.says(spec, s.about(one!, 'taken'))
  await s.press('remove', one!)
  assert.deepEqual(await s.gets(spec), ['unsay'])
  await s.says(spec, s.about(one!, 'taken'))
  s.platform.clock.advance(7000)
  assert.deepEqual(await s.gets(spec), [])
  assert.deepEqual(await s.gets(spec), ['unsay'])
})

test('taking a message back before the computer confirmed it goes out at once, and both are said again after two seconds', async () => {
  const s = await open()
  const spec = await s.begin()
  const [one] = await s.handed(spec, 'One')
  s.platform.clock.advance(100)
  await s.press('remove', one!)
  assert.deepEqual(await s.gets(spec), ['say One', 'unsay'])
  assert.deepEqual([await s.gets(spec), await s.gets(spec)], [[], ['say One', 'unsay']])
  await s.says(spec, s.about(one!, 'back'))
  s.platform.clock.advance(10_000)
  assert.deepEqual([await s.gets(spec), await s.states()], [[], []])
})
