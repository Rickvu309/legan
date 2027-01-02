import assert from 'node:assert/strict'
import { test } from 'node:test'
import { newId, type RunId } from '../../platform/index.ts'
import { WRITES_BUILD } from '../factory/testing/readyOrders.ts'
import { setStarter } from '../runs/testing/kept.ts'
import { signIn, sourceOf, turn } from './testing/bench.ts'
import { building } from './testing/builds.ts'
import { beforeQuery, meetAtWrite } from './testing/sideBySide.ts'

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

async function turnThatWaits() {
  const s = await building()
  const blocker = await s.add()
  const order = await s.add({ blockedBy: [blocker.id] })
  const main = await s.chat()
  await s.says(main, 'start_build', { order: order.key })
  const free = () => s.post(`/factory/work-orders/${order.id}/links`, { requestId: 'free', blockedBy: [] })
  const goesOn = async () => {
    await s.done(main)
    await s.drain()
    return s.chat({ sessionId: await s.sessionOf(main), requestId: 'later', message: 'And now?' })
  }
  const stopped = async () => (await s.rows()).map(row => row.stopped_by)
  const isOut = async () => !(await s.orderOf(order.id)).line
  return { ...s, order, main, free, goesOn, stopped, isOut }
}

for (const which of ['the turn that asked for it', 'a later turn'] as const) test(`an order in line never starts once ${which} was stopped, also before that Stop was worked through`, async () => {
  const s = await turnThatWaits()
  const last = which === 'a later turn' ? await s.goesOn() : s.main
  await s.runs.stop(s.me, last.id)
  await s.report(last, [{ type: 'stopped' }])
  assert.equal((await s.run(last.id)).state, 'stopped')
  await s.free()
  await s.look()
  assert.deepEqual([await s.runOf(s.order), await s.isOut(), await s.stopped(), await s.wakes(s.main)], [undefined, true, ['with_main'], []])
  assert.equal((await s.orderOf(s.order.id)).lineEnded ?? null, null)
})

test('an order that starts just before the Stop of its chat is stopped by that Stop', async () => {
  const s = await turnThatWaits()
  await s.free()
  await meetAtWrite(s, WRITES_BUILD, s.look, () => s.runs.stop(s.me, s.main.id))
  await s.drain()
  const run = await s.runOf(s.order)
  assert.ok(run, 'the build was written first')
  const { state, stopRequested } = await s.run(run)
  assert.ok(stopRequested || state === 'stopped', state)
  assert.deepEqual([await s.stopped(), await s.wakes(s.main)], [['with_main'], []])
})

test('the Stop of another person in the same chat holds no order of this person back', async () => {
  const s = await turnThatWaits()
  const later = await s.goesOn()
  await setStarter(s.platform.db, s.me, newId('acct'), { id: later.id as RunId })
  await s.runs.stop(s.me, later.id)
  await s.drain()
  await s.free()
  await s.look()
  assert.ok(await s.runOf(s.order))
})

test('an order in line never starts once its chat was deleted, also before that was worked through', async () => {
  const s = await turnThatWaits()
  await s.done(s.main)
  await s.drain()
  await s.write('agentSessions', await s.sessionOf(s.main), null)
  await s.free()
  await s.look()
  assert.deepEqual([await s.runOf(s.order), await s.isOut(), await s.rows()], [undefined, true, []])
})

test('a default that the person takes away while the build is written is seen before the build starts', async () => {
  const s = await building({ accounts: PAID })
  await s.settings({}, byDefault('codex'))
  const order = await s.add()
  const main = await s.chat()
  const met = beforeQuery(s, /insert into subagents_builds/, () => s.settings({}, byDefault('claude')))
  assert.match(await s.refuses(main, 'start_build', { order: order.key }), /may cost money for each use/)
  assert.equal(met(), 1)
  assert.deepEqual([await s.runOf(order), await s.rows()], [undefined, []])
})

for (const [next, blocked] of [['builds it on the page', false], ['puts it in line again on the page', true]] as const) test(`an order that was not built keeps its reason in the chat when the person ${next}, and the chat is told once`, async () => {
  const s = await inLine()
  await s.settings({}, byDefault('claude'))
  await s.free()
  const [wake] = await s.wakes(s.main)
  await s.done(await s.works(wake!.id))
  await s.drain()
  if (blocked) await s.post(`/factory/work-orders/${s.order.id}/links`, { requestId: 'again', blockedBy: [s.blocker.id] })
  const { press } = await s.post('/factory/presses', { requestId: 'page', project: 'portal', orders: [s.order.id], pick: { source: sourceOf('claude') } }) as { press: { id: string } }
  for (let i = 0; i < 2; i++) {
    await s.again()
    await s.minute()
  }
  assert.equal((await s.told()).length, 1)
  const res = await s.app.request(`/api/subagents/chats/${await s.sessionOf(s.main)}`, { headers: s.person.headers })
  const [row] = (await res.json() as { main: { builds: { line: string; press?: string }[] } }).main.builds
  assert.equal(row?.line, 'refused')
  assert.ok(row.press && row.press !== press.id)
  assert.match(await s.says(await s.chat({ sessionId: await s.sessionOf(s.main), requestId: 'ask' }), 'check_builds'), /no longer the default for builds/)
})
