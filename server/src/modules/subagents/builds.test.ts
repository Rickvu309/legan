import assert from 'node:assert/strict'
import { test } from 'node:test'
import { building } from './testing/builds.ts'

test('a build that a chat starts wakes the chat with its result, once', async () => {
  const s = await building()
  const order = await s.add()
  const main = await s.chat()
  const said = await s.says(main, 'start_build', { order: order.key })
  assert.match(said, new RegExp(`^${order.key} is being built: Claude Code.*, on “Desk”\\.`))
  assert.match(said, /End your turn now/)
  assert.match(await s.says(main, 'start_build', { order: order.key }), /nothing new started/)
  await s.done(main)
  await s.drain()
  assert.deepEqual(await s.wakes(main), [])
  await s.built(order)
  const [wake, ...others] = await s.wakes(main)
  assert.ok(wake)
  assert.deepEqual(others, [])
  assert.match(wake.message, /build that you started is done/)
  for (const part of [/About the builds that you started/, new RegExp(order.key), /The result waits for the person/, /“Unit tests”: passed/, /The reminder is there\./, /src\/remind\.ts/]) assert.match(wake.prompt, part)
  assert.doesNotMatch(wake.prompt, /sub-agent/)
})

test('a build that fails wakes the chat, and the next build of the order is a new one', async () => {
  const s = await building()
  const order = await s.add()
  const main = await s.chat()
  await s.says(main, 'start_build', { order: order.key })
  await s.done(main)
  await s.ends(await s.specOf(order), [{ type: 'failed', error: 'Broken' }])
  const [wake] = await s.wakes(main)
  assert.match(wake!.message, /There is news about the builds/)
  assert.match(wake!.prompt, /failed/)
  const next = await s.works(wake!.id)
  assert.match(await s.says(next, 'check_builds'), new RegExp(`${order.key} “Add the reminder job”: `))
  assert.match(await s.says(next, 'start_build', { order: order.key }), /is being built/)
  assert.equal((await s.rows()).length, 2)
})
