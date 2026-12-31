import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { AccountId, RunId } from '../../../platform/index.ts'
import { waitFor } from '../../../platform/testing/index.ts'
import { endRun, markWaiting } from '../../runs/testing/turns.ts'
import type { Sent } from '../answers.ts'
import { MISSING } from '../scope.ts'
import { factoryDesk } from '../testing/factoryDesk.ts'
import { factOf } from '../testing/office.ts'
import type { Parts } from '../types.ts'

type Data = Record<string, unknown>
type Use = (name: string, given?: Data) => Promise<Sent>

const NOWHERE = 'run_01KDVDNA0000000000000000AA'
const CLOSED = { otherChats: 'named' }
const issue = (project: string) => ({ title: `Issue of ${project}`, team: null, status: 'todo', project, labels: [] })
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
const textOf = (sent: Sent) => sent.content[0].text

async function setup(t: TestContext, through?: (parts: Parts) => Parts) {
  const s = await factoryDesk(t, through && { through })
  await s.put(s.place, [['issues', 'A-1', issue('launch')], ['issues', 'A-2', issue('later')]])
  let n = 0
  const poke = () => s.put(s.place, [['issues', `P-${++n}`, issue('later')]])
  const ask = async (run: RunId, question: string) => {
    await endRun(s.c.db, run, { state: 'waiting_input', question })
    await poke()
  }
  const answer = async (run: RunId) => (await s.runs.answer(s.place, run, { startedBy: s.owner.person, text: 'Sunday' })).id
  const from = async (id?: string, use: Use = s.full.use): Promise<Data> => factOf(await use('wait', id ? { id } : {}))
  const waiting = async (id?: string, use: Use = s.full.use) => {
    const { cursor } = await from(id, use)
    let isOver = false
    const sent = use('wait', { ...(id && { id }), cursor }).finally(() => { isOver = true })
    sent.catch(() => {})
    await waitFor('the wait to listen', () => s.records.listenerCount() > 0)
    return { sent, isOver: () => isOver, cursor }
  }
  return { ...s, poke, ask, answer, from, waiting }
}

const soon = <T>(sent: Promise<T>) => waitFor('the wait to answer', sent, { timeoutMs: 5_000 })

test('a run says at once how it stands and what it waits for, and the next answer comes when it changes', async t => {
  const { chat, runs, place, records, waiting, from } = await setup(t)
  const run = await chat('ses-one', { issueId: 'A-1' })
  const now = await from(run)
  assert.deepEqual([now['kind'], now['id'], now['status'], now['next'], now['changed']], ['run', run, 'queued', [run], undefined])
  assert.match(JSON.stringify(now['waits']), /computer/)
  assert.equal(records.listenerCount(), 0)
  const { sent } = await waiting(run)
  await runs.stop(place, run)
  const told = factOf(await soon(sent))
  assert.deepEqual([told['changed'], told['id'], told['status'], told['waits']], [true, run, 'stopped', undefined])
  assert.equal(records.listenerCount(), 0)
})

test('a run that waits in line names the computer, and how many jobs are ahead only to a connection of every project', async t => {
  const { c, chat, from, near } = await setup(t)
  const run = await chat('ses-one', { issueId: 'A-1' })
  for (const ahead of ['This is next.', '1 job is ahead.', '12 jobs are ahead.']) {
    await markWaiting(c.db, run, 'computer_full', `Waiting for “Desk”. ${ahead}`)
    assert.deepEqual((await from(run))['waits'], { text: `Waiting for “Desk”. ${ahead}`, outside: true })
    assert.deepEqual((await from(run, near.use))['waits'], { text: 'Waiting for “Desk”.', outside: true })
  }
})

test('after an answer to a question the wait follows the run that goes on, from the run and from its chat', async t => {
  const { chat, ask, answer, waiting } = await setup(t)
  const first = await chat('ses-one', { issueId: 'A-1' })
  const asked = await waiting(first)
  await ask(first, 'Which saffron day?')
  const question = factOf(await soon(asked.sent))
  assert.deepEqual([question['id'], question['status'], question['waits']], [first, 'waiting_input', 'Waiting for an answer'])
  assert.doesNotMatch(JSON.stringify(question), /saffron/)
  const waits = [await waiting(first), await waiting('ses-one')]
  const next = await answer(first)
  const [byRun, byChat] = await Promise.all(waits.map(({ sent }) => soon(sent)))
  assert.deepEqual([factOf(byRun!)['id'], factOf(byRun!)['after'], factOf(byRun!)['status']], [next, first, 'queued'])
  assert.match(textOf(byRun!), new RegExp(`${first} went on as ${next}`))
  assert.deepEqual([factOf(byChat!)['id'], factOf(byChat!)['after']], [next, undefined])
})

test('the cursor of an answer works with the new id too', async t => {
  const { chat, ask, answer, from, full, runs, place } = await setup(t)
  const first = await chat('ses-one', { issueId: 'A-1' })
  await ask(first, 'Which day?')
  const next = await answer(first)
  const { cursor } = await from(first)
  await runs.stop(place, next)
  const told = factOf(await full.use('wait', { id: next, cursor }))
  assert.deepEqual([told['changed'], told['id'], told['status']], [true, next, 'stopped'])
})

test('an attempt is followed to the next one, and a delivery to the next one', async t => {
  const { plan, build, finish, save, records, place, waiting } = await setup(t)
  const { order } = await plan('launch')
  const attempt = await build('launch', order)
  const { delivery } = await finish(order, 'launch')
  const copy = async (collection: string, id: string, next: string, more: Data) => save('put', collection, next, { ...(await records.get(place, collection, id))?.data as Data, id: next, n: 2, ...more })
  const second = `${order.id}:2`
  const [built, delivered] = [await waiting(attempt), await waiting(delivery)]
  await copy('workAttempts', attempt, second, { state: 'waiting_input' })
  await save('patch', 'workOrders', order.id, { attempts: 2, latestAttempt: second })
  const told = factOf(await soon(built.sent))
  assert.deepEqual([told['kind'], told['id'], told['after'], told['status'], told['waits'], told['next']], ['attempt', second, attempt, 'waiting_input', 'Waiting for an answer', [second]])
  assert.equal(delivered.isOver(), false)
  await copy('workDeliveries', delivery, 'dlv_next', { state: 'delivering' })
  await save('patch', 'workOrders', order.id, { latestDelivery: 'dlv_next' })
  const sent = factOf(await soon(delivered.sent))
  assert.deepEqual([sent['kind'], sent['id'], sent['after'], sent['status']], ['delivery', 'dlv_next', delivery, 'delivering'])
})

test('a work order says why it waits: for a merge, for a review, for a computer or for an answer', async t => {
  const { c, plan, page, save, chat, near, from } = await setup(t)
  const [{ order }, { order: other }, { order: far }] = [await plan('launch'), await plan('launch'), await plan('later')]
  await page(`/work-orders/${order.id}/ready`, {})
  const line = (why: Data) => save('patch', 'workOrders', order.id, { line: { press: 'p', at: '2026-12-10T08:00:00.000Z', why } })
  const waits = async (use?: Use) => (await from('WO-1', use))['waits']
  assert.equal(await waits(), undefined)
  await save('patch', 'workOrders', order.id, { blockedBy: [other.id] })
  await line({ kind: 'merge', orders: [other.id] })
  assert.equal(await waits(), 'WO-1 waits for WO-2 to be merged.')
  await save('patch', 'workOrders', order.id, { blockedBy: [far.id] })
  assert.equal(await waits(), 'WO-1 waits for WO-3 to be merged.')
  assert.doesNotMatch(JSON.stringify(await from('WO-1', near.use)), /WO-3/)
  await save('patch', 'workOrders', order.id, { blockedBy: [] })
  for (const [count, words] of [[2, '2 results wait for your review.'], [1, '1 result waits for your review.'], [0, 'Starts when a build of this project is reviewed.']] as const) {
    await line({ kind: 'reviews', count })
    assert.equal(await waits(), words)
  }
  await line({ kind: 'refused', reason: 'other', text: 'Stand-in may no longer build this.' })
  assert.deepEqual(await waits(), { text: 'Stand-in may no longer build this.', outside: true })
  const run = await chat('ses-build')
  await endRun(c.db, run, { state: 'queued', work: { action: 'build', order: order.id, attempt: 1 } })
  await markWaiting(c.db, run, 'chosen_offline', '“Desk” is offline.')
  await save('patch', 'workOrders', order.id, { line: null, stage: 'queued', attempts: 1, latestAttempt: `${order.id}:1` })
  assert.deepEqual(await waits(), { text: '“Desk” is offline.', outside: true })
  await save('patch', 'workOrders', order.id, { stage: 'needs_input' })
  assert.equal(await waits(), 'Waiting for an answer')
})

test('without an id the wait ends when something new needs the person, inside the scope only', async t => {
  const { chat, ask, near, full, waiting } = await setup(t)
  const [mine, far] = [await chat('ses-one', { issueId: 'A-1' }), await chat('ses-two', { issueId: 'A-2' })]
  const [nearWait, fullWait] = [await waiting(undefined, near.use), await waiting(undefined, full.use)]
  await ask(far, 'Which day?')
  const told = factOf(await soon(fullWait.sent))
  assert.deepEqual([told['kind'], told['changed']], ['waiting', true])
  assert.match(JSON.stringify(told), new RegExp(far))
  await pause(1_200)
  assert.equal(nearWait.isOver(), false)
  await ask(mine, 'Which day?')
  const sent = JSON.stringify(await soon(nearWait.sent))
  assert.ok(sent.includes(mine) && !sent.includes(far) && !sent.includes('A-2'))
})

test('an id outside the scope answers at once like one that does not exist, for every kind and with a cursor too', async t => {
  const { chat, plan, build, finish, from, near, full, records } = await setup(t)
  const run = await chat('ses-two', { issueId: 'A-2' })
  const inside = await chat('ses-one', { issueId: 'A-1' })
  const { order } = await plan('later')
  const attempt = await build('later', order)
  const { delivery } = await finish(order, 'later')
  const { cursor } = await from(inside, near.use)
  for (const id of [run, 'ses-two', order.id, 'WO-1', attempt, 'WO-1:1', delivery]) {
    assert.equal((await from(id, full.use))['changed'], undefined, id)
    for (const given of [{ id }, { id, cursor }]) assert.deepEqual(await near.use('wait', given), { content: [{ type: 'text', text: MISSING }], isError: true }, id)
  }
  for (const id of [NOWHERE, 'ses-none', 'wor_none', 'WO-9', 'WO-9:1', 'dlv_none']) assert.equal(textOf(await near.use('wait', { id, cursor })), MISSING, id)
  assert.equal(records.listenerCount(), 0)
})

test('a change outside the scope and progress inside a run end no wait', async t => {
  const { chat, runs, place, records, poke, near, waiting } = await setup(t)
  const [run, far] = [await chat('ses-one', { issueId: 'A-1' }), await chat('ses-two', { issueId: 'A-2' })]
  const { sent, isOver } = await waiting(run, near.use)
  await runs.stop(place, far)
  await poke()
  await records.mutate<string>(place, 'browser', [{ mutationId: 'named', collection: 'agentSessions', id: 'ses-one', op: 'patch', data: { title: 'Lanterns' } }])
  await pause(1_500)
  assert.equal(isOver(), false)
  await runs.stop(place, run)
  assert.equal(factOf(await soon(sent))['status'], 'stopped')
})

test('with “Your other chats” closed a run and a chat are not told, also when they close during the wait, and an attempt goes on', async t => {
  const { chat, plan, build, put, place, from, full, waiting } = await setup(t)
  const run = await chat('ses-one', { issueId: 'A-1' })
  const attempt = await build('launch', (await plan('launch')).order)
  const { sent } = await waiting(run)
  await put(place, [['settings', 'computer', CLOSED]])
  assert.match(textOf(await soon(sent)), /keeps their other chats closed/)
  const answers = await Promise.all([run, NOWHERE, 'ses-one', 'ses-none'].map(id => full.use('wait', { id })))
  assert.equal(new Set(answers.map(one => JSON.stringify(one))).size, 1)
  assert.equal((await from(attempt))['status'], 'done')
})

test('rights are read again before the answer: a connection that was narrowed hears nothing of the record', async t => {
  const { c, owner, chat, runs, place, full, waiting } = await setup(t)
  const run = await chat('ses-two', { issueId: 'A-2' })
  const { sent } = await waiting(run)
  await c.change(owner, full.id, { level: 'full', projects: 'all', repositories: 'all' }, { level: 'full', projects: ['launch'], repositories: 'all' }, { projects: [{ id: 'launch', name: 'The launch' }], repositories: [] })
  await runs.stop(place, run)
  assert.equal(textOf(await soon(sent)), MISSING)
})

for (const [moment, hook] of [
  ['just before it listens', (parts: Parts, change: () => Promise<unknown>): Parts => ({ ...parts, records: { ...parts.records, subscribe: async (...asked) => { await change(); return parts.records.subscribe(...asked) } } })],
  ['between its look and its rest', (parts: Parts, change: () => Promise<unknown>): Parts => ({ ...parts, runs: { ...parts.runs, get: async (...asked) => { const seen = await parts.runs.get(...asked); await change(); return seen } } })],
] as const) test(`a change is not lost when it comes ${moment}`, async t => {
  const held: { change?: (() => Promise<unknown>) | undefined } = {}
  const { chat, runs, place, from, full, records } = await setup(t, parts => hook(parts, async () => {
    const { change } = held
    held.change = undefined
    await change?.()
  }))
  const run = await chat('ses-one', { issueId: 'A-1' })
  const { cursor } = await from(run)
  let hasChanged = false
  held.change = async () => {
    await runs.stop(place as AccountId, run)
    hasChanged = true
  }
  assert.equal(factOf(await soon(full.use('wait', { id: run, cursor })))['status'], 'stopped')
  assert.deepEqual([hasChanged, records.listenerCount()], [true, 0])
})

test('a wait in which nothing changes ends after 45 seconds, says so, and its cursor goes on', async t => {
  const { chat, runs, place, from, full, records } = await setup(t)
  const run = await chat('ses-one', { issueId: 'A-1' })
  const { cursor } = await from(run)
  const later = globalThis.setTimeout
  let asked = 0
  t.mock.method(globalThis, 'setTimeout', (work: () => void, ms?: number) => {
    if (ms === 45_000) asked++
    return later(work, ms === 45_000 ? 1_000 : ms)
  })
  const told = factOf(await soon(full.use('wait', { id: run, cursor })))
  assert.deepEqual([asked, told['changed'], told['status'], records.listenerCount()], [1, false, 'queued', 0])
  await runs.stop(place, run)
  assert.deepEqual(factOf(await full.use('wait', { id: run, cursor: told['cursor'] }))['changed'], true)
})

test('a cursor of another connection, of another tool or a made up one is refused in words', async t => {
  const { chat, from, near, full, records } = await setup(t)
  const run = await chat('ses-one', { issueId: 'A-1' })
  const { cursor } = await from(run)
  assert.ok(String(cursor).length < 100)
  for (const [use, given] of [[near.use, cursor], [full.use, 'made-up'], [full.use, `${String(cursor)}AAAA`]] as const) assert.match(textOf(await use('wait', { id: run, cursor: given })), /Ask again without a cursor/)
  assert.equal(records.listenerCount(), 0)
})

test('one look asks the database over one connection', async t => {
  const { chat, plan, build, finish, from, secondOf } = await setup(t)
  const run = await chat('ses-one', { issueId: 'A-1' })
  const { order } = await plan('launch')
  const attempt = await build('launch', order)
  const { delivery } = await finish(order, 'launch')
  for (const id of [run, 'ses-one', order.id, attempt, delivery, undefined]) assert.deepEqual(await secondOf(() => from(id)), [], id)
})
