import assert from 'node:assert/strict'
import { test } from 'node:test'
import { WRITES_BUILD } from '../factory/testing/readyOrders.ts'
import { building, type Building } from './testing/builds.ts'
import { meetAtWrite } from './testing/sideBySide.ts'

type Answer = { press?: { id: string; started: string[]; waiting: string[]; refused: { order: string; text: string }[] }; attempt?: { id: string }; error?: { code: string; message: string } }

const onPage = async (s: Building, path: string, body: object): Promise<Answer> =>
  await (await s.app.request(`/api/factory${path}`, { method: 'POST', headers: s.person.headers, body: JSON.stringify(body) })).json() as Answer
const press = (s: Building, order: { id: string }, requestId = 'page') => onPage(s, '/presses', { requestId, project: 'portal', orders: [order.id] })
const build = (s: Building, order: { id: string }) => onPage(s, `/work-orders/${order.id}/attempts`, { requestId: 'page' })
const refusalIn = ({ press: pressed, error }: Answer): string | undefined => error?.message ?? pressed?.refused[0]?.text
const attemptsOf = async (s: Building, order: { id: string }) => (await s.records.list(s.me, 'workAttempts')).filter(({ data }) => data?.order === order.id).length

test('at the review limit a chat is told the same as the page, and nothing is built', async () => {
  const s = await building()
  await s.write('projects', 'portal', { id: 'portal', name: 'The portal', reviewLimit: 1 })
  const [done, next] = [await s.add(), await s.add()]
  await build(s, done)
  await s.built(done)
  assert.equal((await s.orderOf(done.id)).stage, 'review')
  const main = await s.chat()
  const { error } = await press(s, next)
  assert.equal(error?.code, 'reviews_waiting')
  assert.equal(await s.refuses(main, 'start_build', { order: next.key }), error.message)
  const { stage, line } = await s.orderOf(next.id)
  assert.deepEqual([stage, line ?? null, await attemptsOf(s, next), await s.rows()], ['ready', null, 0, []])
})

test('for an order whose build is on hold a chat is told the same as the page, and the hold stays as it was', async () => {
  const s = await building()
  const held = s.platform.config.factoryLimitHold as Set<string>
  held.add(s.me)
  const size = await s.app.request(`/api/machines/${s.desk.machineId}/at-once`, { method: 'PUT', headers: s.person.headers, body: JSON.stringify({ atOnce: 2 }) })
  assert.ok(size.ok)
  const main = await s.chat()
  const [stops, waits] = [await s.add(), await s.add()]
  await onPage(s, '/presses', { requestId: 'both', project: 'portal', orders: [stops.id, waits.id] })
  await s.report(await s.specOf(stops), [{ type: 'failed', error: 'Usage limit reached.', reason: 'plan_limit', limit: { window: 'five_hour' } }])
  await s.drain()
  const holdOf = async () => (await s.records.get(s.me, 'workAttempts', `${waits.id}:1`))?.data?.hold
  const hold = await holdOf()
  assert.equal((hold as { waits?: string } | undefined)?.waits, 'go_on')
  const said = refusalIn(await press(s, waits))
  assert.ok(said)
  assert.equal(await s.refuses(main, 'start_build', { order: waits.key }), said)
  assert.deepEqual([await holdOf(), await attemptsOf(s, waits), await s.rows()], [hold, 1, []])
})

for (const [way, ask] of [['Build on the work order', build], ['the press for the list', press]] as const) {
  test(`when ${way} comes just before start_build, the page builds and the chat hears that it is being built`, async () => {
    const s = await building()
    const order = await s.add()
    const main = await s.chat()
    const [page, chat] = await meetAtWrite(s, WRITES_BUILD, () => ask(s, order), () => s.use(main, 'start_build', { order: order.key }))
    assert.equal(page.attempt?.id ?? page.press?.started[0], page.attempt ? `${order.id}:1` : order.id)
    assert.deepEqual(chat, { text: `${order.key} is already being built.`, refused: true })
    assert.deepEqual([await attemptsOf(s, order), await s.rows()], [1, []])
  })

  test(`when start_build comes just before ${way}, the chat builds and the page hears that it is being built`, async () => {
    const s = await building()
    const order = await s.add()
    const main = await s.chat()
    const [chat, page] = await meetAtWrite(s, WRITES_BUILD, () => s.use(main, 'start_build', { order: order.key }), () => ask(s, order))
    assert.match(chat.text, new RegExp(`^${order.key} is being built: `))
    assert.equal(chat.refused, false)
    assert.deepEqual([refusalIn(page), page.attempt, page.press?.started ?? []], [`${order.key} is already being built.`, undefined, []])
    assert.deepEqual([await attemptsOf(s, order), (await s.rows()).length], [1, 1])
  })
}

test('an order built again with another AI and model is a new build, and the chat reads both', async () => {
  const s = await building()
  const order = await s.add()
  const main = await s.chat()
  await s.says(main, 'start_build', { order: order.key })
  await s.done(main)
  await s.built(order, 'The first one sends an email.')
  const [first] = await s.wakes(main)
  await s.done(await s.works(first!.id))
  const { criteria } = await s.orderOf(order.id)
  await s.post(`/factory/attempts/${order.id}:1/review`, { requestId: 'review', after: null, decision: 'changes_requested', changesShown: true, note: 'Try another AI.', criteria: criteria.map(({ id }) => ({ id, verdict: 'unmet' })) })
  const again = await s.chat({ sessionId: await s.sessionOf(main), requestId: 'again', message: 'Build it again with Codex and GPT-5.6 Sol, and say how they differ' })
  assert.match(await s.says(again, 'start_build', { order: order.key, agent: 'Codex', model: 'gpt-5.6-sol' }), /is being built: Codex/)
  await s.done(again)
  const target = (await s.records.get(s.me, 'workAttempts', `${order.id}:2`))?.data?.target as { agent: string; model: string | null }
  assert.deepEqual([await attemptsOf(s, order), target.agent, target.model], [2, 'codex', 'gpt-5.6-sol'])
  await s.built(order, 'The second one sends a text message.', {}, 2)
  const wake = (await s.wakes(main)).at(-1)!
  const next = await s.works(wake.id)
  for (const text of [wake.prompt, await s.says(next, 'check_builds', { order: order.key })]) {
    const [newest, before] = text.split('The build before this one was done.')
    assert.ok(before, text)
    for (const part of [/Built with Codex, gpt-5\.6-sol\./, /The second one sends a text message\./]) assert.match(newest!, part)
    for (const part of [/Built with Claude Code/, /The first one sends an email\./]) assert.match(before, part)
  }
})
