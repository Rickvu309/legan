import assert from 'node:assert/strict'
import { test } from 'node:test'
import { talking } from './testing/talking.ts'

const HOUR = 60 * 60_000
const REQUEST = 'Rút gọn bản ghi nhớ còn nửa trang.'

async function sayYes(c: Awaited<ReturnType<typeof talking>>, hours: number) {
  c.platform.clock.advance(hours * HOUR)
  await c.write('Vâng')
  const turn = await c.turn()
  await turn.use('start_work', { messages: turn.ids })
  await turn.done('Được.')
  await c.settle()
  return (await c.items()).flatMap(item => (item.outside ? [] : [item.description]))
}

for (const hours of [23, 25]) test(`“Vâng” to Legan’s question ${hours} hours later starts no work without the request it agrees to`, async t => {
  const c = await talking(t)
  await c.write(REQUEST)
  await (await c.turn()).done('Tôi sẽ bỏ phần lịch sử.\nLEGAN_ASKS: Như vậy được không?')
  await c.settle()
  const started = await sayYes(c, hours)
  assert.deepEqual(started.filter(text => !String(text).includes(REQUEST)), [])
})

test('“Vâng” to “Start …?” 25 hours later starts no work without the request it agrees to', async t => {
  const c = await talking(t)
  await c.mailed()
  await c.asked(REQUEST)
  assert.match((await c.settle()).at(-1) ?? '', /^Start “.+Answer yes or no\.$/s)
  const started = await sayYes(c, 25)
  assert.deepEqual(started.filter(text => !String(text).includes(REQUEST)), [])
})

test('a yes together with a real request, or added to an open issue, is taken as before', async t => {
  const c = await talking(t)
  await c.write('Vâng')
  await c.write(REQUEST)
  const first = await c.turn()
  assert.match(await first.use('start_work', { messages: first.ids }), /^Noted/)
  await first.done('Được.')
  await c.settle()
  const [run] = await c.work()
  assert.ok(run)
  await c.computer.finish(run, 'Xong.')
  await c.settle()
  c.platform.clock.advance(25 * HOUR)
  await c.write('Vâng')
  const second = await c.turn()
  assert.match(await second.use('continue_work', { item: 'ISS-1', messages: second.ids }), /^Noted/)
})
