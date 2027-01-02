import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Building } from './testing/builds.ts'
import { building } from './testing/builds.ts'

const many = async (s: Building, count: number) => {
  const orders = []
  for (let i = 0; i < count; i++) orders.push(await s.add())
  return orders
}

test('a build whose blocker is not merged goes into the line, says why, and wakes nobody while it waits', async () => {
  const s = await building()
  const [first] = await many(s, 1)
  const waits = await s.add({ blockedBy: [first!.id] })
  const main = await s.chat()
  assert.match(await s.says(main, 'start_build', { order: waits.key }), /is in line and not started yet\. It waits in line, because work that it needs is not merged yet/)
  assert.match(await s.says(main, 'check_builds'), new RegExp(`${waits.key} .*It waits in line`))
  await s.done(main)
  s.platform.clock.advance(200_000)
  await s.drain()
  await s.subagents.waits(s.me, s.me, await s.sessionOf(main))
  assert.deepEqual(await s.wakes(main), [])
})

test('builds at work and in line count together, and a fourth one is refused until one has ended', async () => {
  const s = await building()
  const [a, b, c, d] = await many(s, 4)
  const waits = await s.add({ blockedBy: [a!.id] })
  const main = await s.chat()
  for (const { key } of [a!, waits, b!]) await s.says(main, 'start_build', { order: key })
  assert.match(await s.refuses(main, 'start_build', { order: c!.key }), /already has 3 builds at work or in line/)
  assert.equal(await s.runOf(c!), undefined)
  assert.equal((await s.rows()).length, 3)
  await s.says(main, 'stop_build', { order: b!.key })
  assert.match(await s.says(main, 'start_build', { order: d!.key }), /is being built/)
})

test('one request of the person starts at most 10 builds, also in the turns that Legan starts', async () => {
  const s = await building()
  const orders = await many(s, 11)
  let turn = await s.chat()
  for (const [i, order] of orders.slice(0, 10).entries()) {
    await s.says(turn, 'start_build', { order: order.key })
    if (i % 3 !== 2) continue
    await s.done(turn)
    for (const one of orders.slice(i - 2, i + 1)) await s.ends(await s.specOf(one), [{ type: 'failed', error: 'Broken' }])
    const wake = (await s.wakes(turn)).at(-1)!
    turn = await s.works(wake.id)
  }
  assert.match(await s.refuses(turn, 'start_build', { order: orders[10]!.key }), /already started 10 builds/)
})

test('two starts of the same order at the same time make one build', async () => {
  const s = await building()
  const order = await s.add()
  const main = await s.chat()
  const said = await Promise.all([1, 2].map(() => s.use(main, 'start_build', { order: order.key })))
  assert.equal(said.filter(({ text }) => /is being built/.test(text)).length >= 1, true, JSON.stringify(said))
  assert.equal((await s.rows()).length, 1)
  assert.equal(await s.runOf(order, 2), undefined)
})

test('three starts beside each other never pass the limit', async () => {
  const s = await building()
  const orders = await many(s, 5)
  const main = await s.chat()
  const said = await Promise.all(orders.map(({ key }) => s.use(main, 'start_build', { order: key })))
  assert.deepEqual([said.filter(({ refused }) => !refused).length, (await s.rows()).length], [3, 3], JSON.stringify(said))
})

test('an order of another project, one that does not exist and one that is not ready are refused with a reason', async () => {
  const s = await building()
  const main = await s.chat()
  assert.match(await s.refuses(main, 'start_build', { order: 'WO-99' }), /has no work order "WO-99"/)
  const order = await s.add()
  const other = await s.chat({ projectId: 'other' })
  assert.match(await s.refuses(other, 'start_build', { order: order.key }), /has no work order/)
  assert.match(await s.refuses(main, 'stop_build', { order: order.key }), /nothing was stopped/)
  assert.match(await s.refuses(main, 'check_builds', { order: order.key }), /has started no build/)
  assert.deepEqual(await s.rows(), [])
})

test('a build that lost its computer and may come back keeps its place until it is stopped', async () => {
  const s = await building()
  const [lost, b, c, d] = await Promise.all(Array.from({ length: 4 }, () => s.add()))
  const main = await s.chat()
  await s.says(main, 'start_build', { order: lost!.key })
  const spec = await s.specOf(lost!)
  await s.ends(spec, [{ type: 'step', label: 'Reading' }])
  await s.done(main)
  s.platform.clock.advance(61_000)
  await s.runs.sweep()
  await s.drain()
  assert.equal((await s.records.get(s.me, 'workAttempts', `${lost!.id}:1`))?.data?.state, 'lost')
  await s.poll(s.desk)
  const next = await s.chat({ sessionId: await s.sessionOf(main), requestId: 'again', message: 'More builds' })
  await s.says(next, 'start_build', { order: b!.key })
  await s.says(next, 'start_build', { order: c!.key })
  assert.match(await s.refuses(next, 'start_build', { order: d!.key }), new RegExp(`already has 3 builds .* ${lost!.key} lost contact with its computer and still counts, because it may go on when the computer is back\\. stop_build frees its place\\.`))
  await s.says(next, 'stop_build', { order: lost!.key })
  await s.says(next, 'start_build', { order: d!.key })
})
