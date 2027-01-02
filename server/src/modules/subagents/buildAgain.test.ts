import assert from 'node:assert/strict'
import { test } from 'node:test'
import { signIn, sourceOf, turn } from './testing/bench.ts'
import { building } from './testing/builds.ts'

const PAID = [signIn('claude'), signIn('codex', { address: { host: 'ai.example.net', custom: false } })]
const byDefault = (agent: 'claude' | 'codex') => ({ routes: { build: { source: sourceOf(agent) } } })

async function inLine() {
  const s = await building({ accounts: PAID })
  await s.settings({}, byDefault('codex'))
  const blocker = await s.add()
  const order = await s.add({ blockedBy: [blocker.id] })
  const main = await s.chat()
  assert.match(await s.says(main, 'start_build', { order: order.key }), /is in line/)
  await s.done(main)
  await s.drain()
  const free = async () => {
    await s.post(`/factory/work-orders/${order.id}/links`, { requestId: 'free', blockedBy: [] })
    await s.look()
  }
  const again = async () => {
    s.platform.clock.advance(60_000)
    await s.poll(s.desk)
    await s.look()
  }
  const told = async () => (await s.wakes(main)).map(({ prompt }) => prompt.split('About the builds')[1]!)
  const agentOf = async () => {
    const run = await s.runOf(order)
    return run && (await s.run(run)).agent
  }
  return { ...s, blocker, order, main, free, again, told, agentOf }
}

test('an order that a chat put in line builds on the paid AI while that is still the default for builds', async () => {
  const s = await inLine()
  await s.free()
  assert.equal(await s.agentOf(), 'codex')
})

for (const [what, change, says] of [
  ['its paid AI is no longer the default for builds', s => s.settings({}, byDefault('claude')), /Codex \([^)]+\) costs money and is no longer the default for builds, so this was not built\. Press Build to build it\./],
  ['the person turned sub-agents off', s => s.settings(null, byDefault('codex')), /Sub-agents are turned off, so Legan didn’t build this for the chat\. Press Build to build it\./],
  ['sub-agents were switched off for the workspace', async s => turn(s.platform, 'off'), /Sub-agents are turned off/],
] as [string, (s: Awaited<ReturnType<typeof inLine>>) => Promise<unknown>, RegExp][]) test(`when ${what}, an order of a chat leaves the line with the reason and is not built`, async () => {
  const s = await inLine()
  await change(s)
  await s.again()
  assert.equal((await s.orderOf(s.order.id)).line?.why.kind, 'merge', 'it is asked only when it comes out of the line')
  await s.free()
  await s.again()
  const { line, lineEnded, latestAttempt } = await s.orderOf(s.order.id)
  assert.deepEqual([line ?? null, latestAttempt ?? null], [null, null])
  assert.ok(lineEnded?.kind === 'refused')
  assert.match(lineEnded.text, says)
  turn(s.platform, 'on')
  await s.settings({}, byDefault('codex'))
  await s.again()
  await s.again()
  assert.equal(await s.runOf(s.order), undefined)
  await s.post(`/factory/work-orders/${s.order.id}/attempts`, { requestId: 'page', pick: { source: sourceOf('codex') } })
  assert.equal(await s.agentOf(), 'codex')
})

test('the chat hears once that an order was not built because its paid AI is no longer the default', async () => {
  const s = await inLine()
  await s.settings({}, byDefault('claude'))
  await s.free()
  await s.again()
  const [told, ...others] = await s.told()
  assert.deepEqual(others, [])
  assert.match(told!, new RegExp(`${s.order.key} was not built\\. The reason: “Codex .* is no longer the default for builds`))
})

test('an order that the person put in line on the page builds on its own AI, whatever the chats may use', async () => {
  const s = await building({ accounts: PAID })
  const blocker = await s.add()
  const order = await s.add({ blockedBy: [blocker.id] })
  await s.post('/factory/presses', { requestId: 'page', project: 'portal', orders: [order.id], pick: { source: sourceOf('codex') } })
  await s.settings(null, byDefault('claude'))
  await s.post(`/factory/work-orders/${order.id}/links`, { requestId: 'free', blockedBy: [] })
  await s.look()
  assert.equal((await s.run((await s.runOf(order))!)).agent, 'codex')
})

test('an account that is turned off for builds after the order went in line is not used', async () => {
  const s = await building()
  await s.settings({}, byDefault('codex'))
  const blocker = await s.add()
  const order = await s.add({ blockedBy: [blocker.id] })
  await s.says(await s.chat(), 'start_build', { order: order.key })
  await s.settings({ not: [sourceOf('codex')] }, byDefault('claude'))
  await s.post(`/factory/work-orders/${order.id}/links`, { requestId: 'free', blockedBy: [] })
  await s.look()
  const { lineEnded } = await s.orderOf(order.id)
  assert.ok(lineEnded?.kind === 'refused')
  assert.match(lineEnded.text, /is turned off for builds, so this was not built\. Press Build to build it\./)
})
