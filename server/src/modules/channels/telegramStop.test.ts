import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mailing } from './testing/mailing.ts'
import { talking } from './testing/talking.ts'

const NOTHING = 'Nothing I can stop from here was running. Send /now to see all your work.'
const WHAT_STOP_DOES = /^I haven’t stopped anything\. Send \/stop to stop /

for (const words of ['Stop', 'Dừng lại nhé', 'Please stop']) test(`with the conversation off, “${words}” in Telegram when nothing runs makes no issue and starts nothing`, async t => {
  const c = await mailing(t)
  assert.deepEqual(await c.write(words), [NOTHING])
  assert.deepEqual([await c.items(), await c.computer.claim()], [[], []])
})

test('“Stop” in Telegram while only work asked for by mail runs leaves that work alone and makes no issue', async t => {
  const c = await mailing(t)
  const run = await c.started()
  assert.deepEqual(await c.write('Stop'), [NOTHING])
  assert.equal((await c.seen(run)).state, 'running')
  assert.deepEqual([await c.items(), await c.computer.claim([run.id])], [['ISS-1'], []])
})

test('“Stop” as a reply to the result of finished work in Telegram says what /stop does and starts nothing', async t => {
  const c = await mailing(t)
  await c.write('Soạn hợp đồng thuê')
  await c.computer.finish(await c.claimed(), 'Xong.')
  await c.s.platform.outbox.drain()
  const said = await c.write('Stop', await c.lastOnTelegram())
  assert.equal(said.length, 1)
  assert.match(said[0] ?? '', WHAT_STOP_DOES)
  assert.deepEqual([await c.items(), await c.computer.claim()], [['ISS-1'], []])
})

test('with the conversation on, “Stop” after the work was stopped starts no answer', async t => {
  const c = await talking(t)
  await c.write('/new Viết thư mời')
  await c.settle()
  const [run] = await c.work()
  assert.ok(run)
  await c.write('Stop')
  await c.settle()
  await c.computer.events(run, [{ seq: 1, type: 'stopped' }])
  await c.settle()
  await c.write('Stop')
  assert.deepEqual(await c.settle(), [NOTHING])
  assert.deepEqual(await c.computer.claim(), [])
})
