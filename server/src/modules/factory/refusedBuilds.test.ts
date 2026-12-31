import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { HttpError, newId, type AccountId } from '../../platform/index.ts'
import type { About, AgentBuilder, Touched } from './actor.ts'
import { REPO } from './testing/builds.ts'
import { setupConnection } from './testing/connection.ts'
import { orderIn } from './testing/presses.ts'

const refused = { status: 403, code: 'not_in_scope', message: 'For the agent only.' }

const place = (order: string) => ({ order, project: 'portal', repository: REPO })
const request = () => ({ requestId: newId('req') })
const names = ({ projects, workOrders = [] }: About = {}) => [projects, workOrders.toSorted()]

async function watched(t: TestContext) {
  const limitHold = new Set<AccountId>()
  const s = await setupConnection(t, { limitHold })
  limitHold.add(s.accountId)
  const asked: object[] = []
  const about: (About | undefined)[] = []
  const told: (readonly Touched[] | null)[] = []
  const by: AgentBuilder = {
    ...s.agent,
    still: async (_tx, given) => void about.push(given),
    mayBuild: async (tx, asks) => {
      asked.push(asks)
      await s.agent.mayBuild(tx, asks)
    },
    done: async (_tx, touched) => void told.push(touched),
  }
  const start = async (id: string) => assert.equal((await s.post(`/factory/work-orders/${id}/attempts`, { pick: s.pick })).status, 200)
  const revOf = async (id: string) => (await s.orderOf(id)).rev
  const clear = () => [asked, about, told].map(list => list.splice(0))
  return { ...s, by, asked, about, told, start, revOf, clear }
}

const held = async (s: Awaited<ReturnType<typeof watched>>) => {
  await s.call(s.person, 'PUT', `/machines/${s.desk.machineId}/at-once`, { atOnce: 1 })
  const orders = [await s.add(), await s.add()]
  assert.deepEqual((await s.pressAll(orders)).body.press.started, orders)
  const [run] = await s.desk.claim()
  await s.desk.report(run!, [{ seq: 1, type: 'failed', error: 'Usage limit reached.', reason: 'plan_limit', limit: { window: 'five_hour' } }])
  const waits = orders.find(id => id !== orderIn(run!))!
  const hold = (await s.attemptOf(waits))?.hold
  assert.ok(hold)
  return { orders, waits, hold: hold.id }
}

test('a caller who may not build an order hears only that, whatever the order is doing, and changes nothing', async t => {
  const s = await watched(t)
  const { waits: limited, hold } = await held(s)
  const [building, canceled, free, inLine] = [await s.add(), await s.add(), await s.add(), await s.add([s.id])]
  await s.start(building)
  await s.post(`/factory/work-orders/${canceled}/cancel`)
  assert.deepEqual((await s.pressAll([inLine])).body.press.waiting, [inLine])
  await s.bar(REPO)
  const before = await Promise.all([building, canceled, free, inLine, limited].map(s.revOf))
  for (const id of [building, canceled, free, inLine]) await assert.rejects(s.builds.start(s.by, id, { ...request(), pick: s.pick }), refused)
  const { press } = await s.builds.startMany(s.by, { ...request(), project: 'portal', orders: [building, canceled, free, inLine], pick: s.pick })
  assert.deepEqual([press.started, press.waiting, press.refused], [[], [], [building, canceled, free, inLine].map(order => ({ order, reason: refused.code, text: refused.message }))])
  await assert.rejects(s.builds.stop(s.by, `${building}:1`, request()), refused)
  await assert.rejects(s.builds.leaveLine(s.by, inLine, request()), refused)
  await assert.rejects(s.builds.goOn(s.by, hold, request()), refused)
  s.clear()
  assert.deepEqual(await s.builds.stopAll(s.by, 'portal', request()), { stopped: [], removed: [], isNew: true })
  assert.deepEqual([s.asked.length, s.told], [3, [[]]])
  assert.deepEqual([(await s.runOf(building))?.state, (await s.attemptOf(limited))?.hold?.id], ['queued', hold])
  assert.deepEqual(await Promise.all([building, canceled, free, inLine, limited].map(s.revOf)), before)
})

test('a stop of everything leaves alone the orders its caller may not build, and tells each order that it stopped or took out of the line', async t => {
  const s = await watched(t)
  const [mine, other, mineInLine, otherInLine] = [await s.add(), await s.add(), await s.add([s.id]), await s.add([s.id])]
  for (const id of [mine, other]) await s.start(id)
  await s.pressAll([mineInLine, otherInLine])
  const may = { ...s.by, mayBuild: async (...[, { order }]: Parameters<AgentBuilder['mayBuild']>) => {
    if (order === other || order === otherInLine) throw new HttpError(refused.status, refused.code, refused.message)
  } }
  await assert.rejects(s.builds.stopAll({ ...s.by, mayBuild: async () => assert.fail('broken') }, 'portal', { requestId: 'broken' }), /broken/)
  s.clear()
  const [rev, before] = [await s.revOf(mine), await s.revOf(mineInLine)]
  assert.deepEqual(await s.builds.stopAll(may, 'portal', { requestId: 'all' }), { stopped: [mine], removed: [mineInLine], isNew: true })
  assert.deepEqual(s.about, [{ projects: ['portal'] }])
  assert.deepEqual(s.told[0]?.toSorted((a, b) => a.id.localeCompare(b.id)), [
    { kind: 'work_order', id: mine, before: rev, after: rev },
    { kind: 'work_order', id: mineInLine, before, after: before + 1 },
  ].toSorted((a, b) => a.id.localeCompare(b.id)))
  assert.deepEqual([(await s.runOf(mine))?.state, (await s.runOf(other))?.state], ['stopped', 'queued'])
  assert.deepEqual([(await s.orderOf(mineInLine)).data.line, !!(await s.orderOf(otherInLine)).data.line], [null, true])
})

test('a stop of the builds of a chat leaves alone those its caller may not build', async t => {
  const s = await watched(t)
  const askedBy = await s.chat('chat')
  const [mine, other, inLine] = [await s.add(), await s.add(), await s.add([s.id])]
  for (const id of [mine, other]) {
    await s.builds.start({ ...s.page, askedBy }, id, { requestId: `go-${id}`, pick: s.pick })
    s.platform.clock.advance(1000)
  }
  await s.builds.startMany({ ...s.page, askedBy }, { requestId: 'wait', project: 'portal', orders: [inLine], pick: s.pick })
  await s.bar(other)
  const rev = await s.revOf(mine)
  const { removed, stopped } = await s.builds.stopChat(s.by, 'chat', { requestId: 'one' })
  assert.deepEqual([stopped, removed, s.asked], [[`${mine}:1`], [inLine], [mine, other, inLine].map(place)])
  assert.deepEqual(s.told[0]?.find(one => one.id === mine), { kind: 'work_order', id: mine, before: rev, after: rev })
  assert.deepEqual([(await s.runOf(mine))?.state, (await s.runOf(other))?.state], ['stopped', 'queued'])
})

test('a stop and a Go on name the orders and the project they are about, before and inside the change, and tell the orders', async t => {
  const s = await watched(t)
  const { orders, waits, hold } = await held(s)
  const heldRev = await s.revOf(waits)
  await s.builds.goOn(s.by, hold, { requestId: 'go' })
  assert.deepEqual([names(s.about[0]), s.asked.length], [[['portal'], orders.toSorted()], 2])
  assert.deepEqual(s.told[0]?.map(({ id, before }) => [id, before]), [[waits, heldRev]])
  s.clear()
  const rev = await s.revOf(waits)
  assert.equal((await s.builds.stop(s.by, `${waits}:1`, { requestId: 'stop' })).stopped, true)
  assert.deepEqual([s.about, s.asked, s.told], [
    [{ workAttempts: [`${waits}:1`], workOrders: [waits], projects: ['portal'] }], [place(waits)], [[{ kind: 'work_order', id: waits, before: rev, after: rev }]],
  ])
  s.clear()
  await assert.rejects(s.builds.stop(s.by, 'nowhere', { requestId: 'none' }), { code: 'not_found' })
  await assert.rejects(s.builds.goOn(s.by, 'nowhere', { requestId: 'none' }), { code: 'not_found' })
  assert.deepEqual([s.about, s.asked, s.told], [[{ workAttempts: ['nowhere'] }, { projects: [], workOrders: [] }], [], []])
})
