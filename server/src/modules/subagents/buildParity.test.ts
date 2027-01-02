import assert from 'node:assert/strict'
import { test } from 'node:test'
import { building, evidence } from './testing/builds.ts'
import { shared } from './testing/shared.ts'

const REPORT = 'The words of the builder.'

async function built(isShared: boolean) {
  const s = await building()
  if (isShared) await shared(s)
  const order = await s.add()
  const main = await s.chat()
  await s.says(main, 'start_build', { order: order.key })
  const reports = async () => {
    const spec = await s.specOf(order)
    await s.report(spec, [{ type: 'done', text: REPORT, evidence: evidence(spec.work?.action === 'build' ? spec.work.branch ?? '' : '') }])
  }
  const page = async () => {
    const res = await s.app.request(`/api/factory/attempts/${order.id}:1`, { headers: s.person.headers })
    return { status: res.status, hasReport: (await res.text()).includes(REPORT) }
  }
  const listed = async () => {
    const res = await s.app.request(`/api/subagents/chats/${await s.sessionOf(main)}`, { headers: s.person.headers })
    return res.ok ? (await res.json() as { main: { builds?: { order: string }[] } }).main.builds?.map(one => one.order) ?? [] : []
  }
  return { ...s, order, main, page, listed, reports }
}

for (const isShared of [true, false]) test(`a build tool shows of a deleted project what the page shows, in a ${isShared ? 'shared workspace' : 'workspace of one person'}`, async () => {
  const s = await built(isShared)
  await s.built(s.order, REPORT)
  assert.match(await s.says(s.main, 'check_builds', { order: s.order.key }), new RegExp(REPORT))
  assert.match(await s.says(s.main, 'check_builds'), new RegExp(s.order.key))
  assert.deepEqual([await s.page(), await s.listed()], [{ status: 200, hasReport: true }, [s.order.id]])

  await s.write('projects', 'portal', null)
  const { status, hasReport } = await s.page()
  assert.equal(status, isShared ? 404 : 200)
  const { text, refused } = await s.use(s.main, 'check_builds', { order: s.order.key })
  assert.deepEqual([text.includes(REPORT), refused], [hasReport, !hasReport])
  if (isShared) for (const name of ['check_builds', 'start_build', 'stop_build', 'list_build_computers']) assert.match(await s.refuses(s.main, name, { order: s.order.key }), /This project has no work order "WO-1"/)
  assert.deepEqual([await s.says(s.main, 'check_builds'), await s.listed()], ['This chat has started no builds.', []])
})

for (const isShared of [true, false]) test(`a chat whose project was deleted ${isShared ? 'is not woken by its build in a shared workspace' : 'hears what the page still shows, in a workspace of one person'}`, async () => {
  const s = await built(isShared)
  await s.done(s.main)
  await s.reports()
  await s.write('projects', 'portal', null)
  await s.drain()
  assert.equal((await s.page()).hasReport, !isShared)
  assert.deepEqual((await s.wakes(s.main)).map(({ prompt }) => prompt.includes(REPORT)), isShared ? [] : [true])
})

test('a chat hears of a build whose work order is gone without its key, its title and its report', async () => {
  const s = await built(false)
  const { key, title } = await s.orderOf(s.order.id)
  await s.built(s.order, REPORT)
  const [gone] = await s.records.mutate(s.me, 'server:factory', [{ mutationId: 'factory:gone', collection: 'workOrders', id: s.order.id, op: 'delete' }])
  assert.equal(gone?.status, 'applied')
  await s.done(s.main)
  await s.drain()
  const told = (await s.wakes(s.main)).map(({ prompt }) => prompt.split('About the builds')[1]!)
  assert.equal(told.length, 1)
  assert.match(told[0]!, /A deleted work order is built\. This chat can’t get what it brought\./)
  assert.ok(![key, title, REPORT].some(words => told[0]!.includes(words)), told[0])
  assert.deepEqual(await s.listed(), [])
})
