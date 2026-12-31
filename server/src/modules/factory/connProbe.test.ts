import assert from 'node:assert/strict'
import { test } from 'node:test'
import { HttpError, ToolRefused, type Tx } from '../../platform/index.ts'
import type { Touched } from './actor.ts'
import { setupConnection } from './testing/connection.ts'

const outcome = (work: Promise<unknown>) => work.then(answer => ['ok', answer], (error: { status?: number; code?: string; message: string }) => ['refused', error.constructor.name, error.status, error.code, error.message])
const heard: string[] = []
const say = (...parts: unknown[]) => void heard.push(parts.map(part => typeof part === 'string' ? part : JSON.stringify(part)).join(' | '))
`).join('')))

test('A one barred order with a refusal meant for an agent', async t => {
  const s = await setupConnection(t)
  const [barred, free] = [await s.add(), await s.add()]
  for (const [name, error] of [['ToolRefused', new ToolRefused('Not in your projects.')], ['HttpError', new HttpError(403, 'not_in_scope', 'Not in your projects.')]] as const) {
    const by = { ...s.agent, mayBuild: async (_tx: Tx, { order }: { order: string | null }) => { if (order === barred) throw error } }
    const answer = await outcome(s.builds.startMany(by, { requestId: name, project: 'portal', orders: [barred, free], pick: s.pick }))
    say('A', name, answer[0] === 'ok' ? 'press went on without the barred order' : answer, 'attempts of the free order', (await s.orderOf(free)).data.attempts)
  }
})

test('B what a caller is told and asked about a stop and a go on', async t => {
  const s = await setupConnection(t)
  const [id, state] = [await s.add(), await s.add()]
  await s.pressAll([id, state])
  const told: unknown[] = []
  const asked: unknown[] = []
  const by = { ...s.agent, mayBuild: async (_tx: Tx, place: object) => { asked.push(place); throw new HttpError(403, 'not_in_scope', 'No.') }, done: async (_tx: Tx, touched: readonly Touched[] | null) => void told.push(touched) }
  say('B start of a barred order that is being built', await outcome(s.builds.start(by, id, { requestId: 'start', pick: s.pick })), 'asked', asked)
  say('B stop of a barred order', await outcome(s.builds.stop(by, `${id}:1`, { requestId: 'stop' })), 'told', told, 'asked', asked, (await s.runOf(id))?.state)
  told.length = 0
  say('B stop all', (await outcome(s.builds.stopAll(by, 'portal', { requestId: 'all' })))[0]!, 'told', told, 'asked', asked)
})

test('C a connection look-up that refuses instead of answering null', async t => {
  const s = await setupConnection(t)
  const waits = await s.add([s.id])
  await s.builds.startMany(s.agent, { requestId: 'press', project: 'portal', orders: [waits], pick: s.pick })
  const delivery = await s.open()
  let looks = 0
  s.handle.builds.connections(async () => { looks++; throw new HttpError(401, 'connection_ended', 'Ended.') })
  await s.see(delivery, 'merged')
  for (let i = 0; i < 5; i++) { s.platform.clock.advance(60_000); await s.desk.claim(); await s.look() }
  say('C', 'looks', looks, 'line', (await s.orderOf(waits)).data.line, 'press ended', (await s.pressRows()).map(row => !!row.ended_at))
})

const review = (s: Awaited<ReturnType<typeof setupConnection>>, id: string, n: number, decision: string) => s.call(s.person, 'POST', `/factory/attempts/${id}:${n}/review`, { requestId: `rv-${id}-${n}`, after: null, decision, changesShown: true, acceptUnproved: true, note: 'Send one only.' })

test('D the handler runs late and twice, after a new build of the same order', async t => {
  const s = await setupConnection(t)
  const { db } = s.platform
  let nth = 0
  const again = () => db.tx(async tx => { for (const workOrder of made) await s.platform.outbox.add(tx, 'factory.unwanted', `again:${nth++}`, { accountId: s.person.accountId, workOrder }) })
  const made: string[] = []
  const id = await s.add()
  made.push(id)
  await s.builds.start(s.agent, id, { requestId: 'one', pick: s.pick })
  await s.done((await s.desk.claim())[0]!)
  assert.equal((await review(s, id, 1, 'changes_requested')).status, 200)
  await s.builds.start(s.agent, id, { requestId: 'two', pick: s.pick })
  await again(); await s.platform.outbox.drain(); await again(); await s.platform.outbox.drain()
  say('D after changes requested, new build', (await s.runOf(id, 2))?.state)
  const other = await s.add()
  made.push(other)
  await s.builds.start(s.agent, other, { requestId: 'o1', pick: s.pick })
  await s.handle.plan.moveWorkOrder(s.agent, other, 'cancel', { requestId: 'c' })
  await s.handle.plan.moveWorkOrder(s.agent, other, 'reopen', { requestId: 'r' })
  say('D start before the handlers ran', await outcome(s.builds.start(s.agent, other, { requestId: 'o2-early', pick: s.pick })))
  await s.platform.outbox.drain()
  await s.builds.start(s.agent, other, { requestId: 'o2', pick: s.pick })
  await s.platform.outbox.drain(); await again(); await s.platform.outbox.drain()
  say('D after cancel, reopen, new build', (await s.orderOf(other)).data.stage, (await s.runOf(other, 1))?.state, (await s.runOf(other, 2))?.state)
  await s.handle.plan.moveWorkOrder(s.agent, other, 'cancel', { requestId: 'c' })
  await s.platform.outbox.drain()
  say('D repeat of the first cancel', (await s.orderOf(other)).data.stage, (await s.runOf(other, 2))?.state)
})

test('E cancel of a waiting, answered and lost build by an agent, with the computer coming back', async t => {
  for (const state of ['waiting', 'answered', 'lost', 'claimed'] as const) {
    const s = await setupConnection(t)
    const id = await s.add()
    await s.builds.start(s.agent, id, { requestId: 'one', pick: s.pick })
    const [spec] = await s.desk.claim()
    if (state === 'waiting' || state === 'answered') await s.desk.report(spec!, [{ seq: 1, type: 'question', text: 'Which?' }])
    if (state === 'lost') { await s.desk.report(spec!, [{ seq: 1, type: 'started' }]); await s.lose() }
    if (state === 'answered') await s.call(s.person, 'POST', `/runs/${spec!.id}/answer`, { requestId: 'answer', text: 'One.' })
    await s.handle.plan.moveWorkOrder(s.agent, id, 'cancel', { requestId: 'c' })
    const now = async () => { const run = await s.runOf(id); return [run?.state, run?.stopRequested] }
    const atOnce = await now()
    await s.platform.outbox.drain()
    const claimed = (await s.desk.claim(state === 'lost' || state === 'claimed' ? [spec!.id] : [])).length
    say('E', state, atOnce, 'after', await now(), 'claimed', claimed, await s.stage(id))
  }
})

test('F two ends at once, both orders, against a claim', async t => {
  const s = await setupConnection(t)
  s.register()
  const ends = { cancel: (id: string, k: string) => s.handle.plan.moveWorkOrder(s.agent, id, 'cancel', { requestId: k }), stop: (id: string, k: string) => s.builds.stop(s.agent, `${id}:1`, { requestId: k }), all: (_: string, k: string) => s.builds.stopAll(s.agent, 'portal', { requestId: k }), disconnect: () => s.disconnect(), off: () => s.turn(s.person, false) }
  for (const [a, one] of Object.entries(ends)) for (const [b, two] of Object.entries(ends)) {
    if (a === b) continue
    await s.platform.db.query('update connection set open = true')
    await s.turn(s.person, true)
    const [id, waits] = [await s.add(), await s.add([s.id])]
    const pressed = await s.builds.startMany(s.agent, { requestId: `go-${a}-${b}`, project: 'portal', orders: [id, waits], pick: s.pick })
    const results = await Promise.allSettled([one(id, `${a}-${b}-1`), s.desk.claim(), two(id, `${a}-${b}-2`)])
    await s.platform.outbox.drain()
    for (let i = 0; i < 2; i++) { s.platform.clock.advance(61_000); await s.look() }
    say('F', `${a} + ${b}`, results.map(result => result.status === 'fulfilled' ? 'ok' : (result.reason as Error & { code?: string }).code ?? String(result.reason)), await s.stage(id), (await s.orderOf(id)).data.attempts ? (await s.runOf(id))?.state : pressed, 'waits', (await s.orderOf(waits)).data.line)
    await s.call(s.person, 'POST', '/factory/projects/portal/stop-all', { requestId: `end-${a}-${b}` })
    await s.platform.outbox.drain()
  }
})

test('shows what was seen', () => {
  process.stdout.write(heard.map(line => `PROBE ${line}\n`).join(''))
  assert.fail('shown')
})
