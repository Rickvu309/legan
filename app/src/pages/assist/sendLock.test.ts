import assert from 'node:assert/strict'
import test from 'node:test'
import { holdWhileSending, scriptLocks, sendingNow, watchSending } from './sendLock.ts'

const tick = (ms = 20) => new Promise(resolve => setTimeout(resolve, ms))

test('a watcher hears that a chat is being sent, and that it is over once every sender is done, however it ended', async () => {
  let one = () => {}
  let two = () => {}
  holdWhileSending('ses-a', new Promise<void>(resolve => { one = resolve }))
  holdWhileSending('ses-a', new Promise<void>((_, reject) => { two = () => reject(new Error('offline')) }))
  await tick()
  assert.deepEqual([...await sendingNow()], ['ses-a'])
  const heard: boolean[] = []
  watchSending('ses-a', busy => heard.push(busy), 0)
  await tick()
  one()
  await tick()
  assert.deepEqual(heard, [true])
  two()
  await tick()
  assert.deepEqual(heard, [true, false])
  assert.deepEqual([...await sendingNow()], [])
})

test('a chat nobody is sending is never reported, and a browser with no locks reports nothing and breaks nothing', async t => {
  t.after(() => scriptLocks(undefined))
  const heard: boolean[] = []
  watchSending('ses-b', busy => heard.push(busy), 0)
  await tick()
  scriptLocks(null)
  holdWhileSending('ses-b', Promise.resolve())
  watchSending('ses-b', busy => heard.push(busy), 0)
  await tick()
  assert.deepEqual([heard, (await sendingNow()).size], [[], 0])
})
