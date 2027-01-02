import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { RunMove, WaitingItem } from '../../../../../shared/index.ts'
import type { AccountId, RunId } from '../../../platform/index.ts'
import { waitFor } from '../../../platform/testing/index.ts'
import { endRun, markMoving, markWaiting } from '../../runs/testing/turns.ts'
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
  const next = async (id: string | undefined, cursor: unknown, use: Use = s.full.use) => soon(use('wait', { ...(id && { id }), cursor }))
  return { ...s, poke, ask, answer, from, waiting, next }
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

test('a later message of the chat is not followed from a run that had ended', async t => {
  const { chat, runs, place, from } = await setup(t)
  const first = await chat('ses-one', { issueId: 'A-1' })
  await runs.stop(place, first)
  const later = await chat('ses-one', { issueId: 'A-1' })
  const told = await from(first)
  assert.deepEqual([told['id'], told['after'], told['status']], [first, undefined, 'stopped'])
  assert.equal((await from('ses-one'))['id'], later)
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
  assert.ok(String(cursor).length < 130)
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

const move = (state: RunMove['state'], more: Partial<RunMove> = {}): RunMove => ({ state, machine: 'm2', computer: 'Laptop', agent: 'claude', ...more })
const LATE = { why: 'no_word', text: 'Desk hasn’t handed over the unfinished code yet.' } as const
const outside = (text: string) => ({ text, outside: true })
const idsOf = (told: Data) => (told['items'] as { id: string }[]).map(({ id }) => id)
const due = (n: number, dueDate: string): [string, string, Data] => ['issues', `D-${n}`, { ...issue('launch'), dueDate }]
const message = (n: number, state: WaitingItem['state'], more: Partial<WaitingItem> = {}): WaitingItem => ({ id: `wait-${n}`, requestId: `r-${n}`, at: '2026-12-10T08:00:00.000Z', state, ...more })

test('a run on the move says where it moves and why it waits, and the wait follows it to the next run', async t => {
  const { c, chat, from, next } = await setup(t)
  const run = await chat('ses-one', { issueId: 'A-1' })
  await markMoving(c.db, run, 'running', null)
  let { cursor } = await from(run)
  for (const [state, moving, words] of [
    ['stopping', move('stopping'), 'Moving to Laptop.'],
    ['stopped', move('starting', { waits: LATE }), `Waiting to move to Laptop. ${LATE.text}`],
    ['stopped', move('starting'), 'Moving to Laptop.'],
  ] as const) {
    await markMoving(c.db, run, state, moving)
    const told = factOf(await next(run, cursor))
    assert.deepEqual([told['changed'], told['id'], told['status'], told['move']], [true, run, 'stopping', outside(words)])
    cursor = told['cursor']
  }
  await markMoving(c.db, run, 'stopped', null)
  const later = await chat('ses-one', { issueId: 'A-1' })
  await markMoving(c.db, run, 'stopped', move('moved', { next: later }))
  const told = factOf(await next(run, cursor))
  assert.deepEqual([told['id'], told['after'], told['status'], told['move']], [later, run, 'queued', undefined])
})

test('wait, read and find tell the same state of a run that moves', async t => {
  const { c, chat, from, readOne, full } = await setup(t)
  const run = await chat('ses-one', { issueId: 'A-1' })
  for (const [state, moving] of [['stopping', move('stopping')], ['stopped', move('starting')]] as const) {
    await markMoving(c.db, run, state, moving)
    const { items } = factOf(await full.use('find', { kind: 'run', status: 'stopping' })) as { items: Data[] }
    assert.deepEqual([(await from(run))['status'], (await readOne(run))['status'], items.map(one => [one['id'], one['status']])], ['stopping', 'stopping', [[run, 'stopping']]])
  }
})

test('a move that was refused is told with its reason', async t => {
  const { c, chat, from, next } = await setup(t)
  const run = await chat('ses-one', { issueId: 'A-1' })
  await markMoving(c.db, run, 'stopped', move('starting'))
  const { cursor } = await from(run)
  await markMoving(c.db, run, 'stopped', move('refused', { text: 'Laptop has no place.' }))
  const told = factOf(await next(run, cursor))
  assert.deepEqual([told['status'], told['move']], ['stopped', outside('This didn’t move to Laptop, and the work has stopped. Laptop has no place.')])
})

test('an attempt and its work order say that the build moves', async t => {
  const { c, plan, build, save, chat, from, next } = await setup(t)
  const { order } = await plan('launch')
  const attempt = await build('launch', order)
  const run = await chat('ses-build')
  await endRun(c.db, run, { state: 'queued', work: { action: 'build', order: order.id, attempt: 1 } })
  await save('patch', 'workOrders', order.id, { stage: 'running' })
  for (const [state, moving, words] of [
    ['stopping', move('starting', { waits: LATE }), `Waiting to move to Laptop. ${LATE.text}`],
    ['stopped', move('refused', { text: 'Laptop has no place.' }), 'This didn’t move to Laptop, and the build has stopped. Laptop has no place.'],
  ] as const) {
    const [built, ordered] = [await from(attempt), await from(order.id)]
    await markMoving(c.db, run, 'stopped', moving)
    const told = [factOf(await next(order.id, ordered['cursor']))]
    await save('patch', 'workAttempts', attempt, { state, moving })
    told.push(factOf(await next(attempt, built['cursor'])))
    assert.deepEqual(told.map(one => [one['changed'], one['move']]), [[true, outside(words)], [true, outside(words)]])
    assert.equal(told[1]?.['status'], state)
  }
})

test('a new reason for the wait ends it also when the cause is the same, and fewer jobs ahead do not', async t => {
  const { c, plan, build, finish, save, chat, poke, from, next, waiting } = await setup(t)
  const { order } = await plan('launch')
  const attempt = await build('launch', order)
  const { delivery } = await finish(order, 'launch')
  const run = await chat('ses-one', { issueId: 'A-1' })
  await endRun(c.db, run, { state: 'queued', work: { action: 'build', order: order.id, attempt: 1 } })
  await save('patch', 'workOrders', order.id, { stage: 'queued' })
  await save('patch', 'workAttempts', attempt, { state: 'queued' })
  await save('patch', 'workDeliveries', delivery, { state: 'queued', run })
  await markWaiting(c.db, run, 'chosen_offline', '“Desk” is offline.')
  const ids = [run, order.id, attempt, delivery]
  const before = await Promise.all(ids.map(id => from(id)))
  await markWaiting(c.db, run, 'chosen_offline', '“Laptop” is offline.')
  for (const [n, id] of ids.entries()) {
    const told = factOf(await next(id, before[n]!['cursor']))
    assert.deepEqual([told['changed'], told['waits']], [true, outside('“Laptop” is offline.')], id)
  }
  await markWaiting(c.db, run, 'computer_full', 'Waiting for “Desk”. 2 jobs are ahead.')
  const { sent, isOver } = await waiting(run)
  await markWaiting(c.db, run, 'computer_full', 'Waiting for “Desk”. 1 job is ahead.')
  await poke()
  await pause(1_200)
  assert.equal(isOver(), false)
  await markWaiting(c.db, run, 'chosen_offline', '“Desk” is offline.')
  await poke()
  assert.deepEqual(factOf(await soon(sent))['waits'], outside('“Desk” is offline.'))
})

test('a wait on a work order ends when what it waits for is merged, and when its delivery changes', async t => {
  const { plan, page, build, finish, save, reads, c, owner, full, from, next } = await setup(t)
  const [{ order }, { order: other }] = [await plan('launch'), await plan('launch')]
  await page(`/work-orders/${order.id}/ready`, {})
  await build('launch', other)
  const { delivery } = await finish(other, 'launch')
  await save('patch', 'workOrders', order.id, { blockedBy: [other.id] })
  const revOf = async (id: string) => c.db.tx(async tx => (await reads.list(tx, { ...owner, agent: { id: full.id, name: 'Stand-in' } }, 'work_order', [id]))[0]?.rev)
  const [mine, theirs] = [await from(order.id), await from(other.id)]
  assert.equal(mine['waits'], 'WO-1 waits for WO-2 to be merged.')
  await save('patch', 'workDeliveries', delivery, { pullRequest: { url: 'https://github.com/kestrel/client-portal/pull/7', number: 7, title: 'Reminder', branch: 'legan/wo-2-attempt-1', head: 'b'.repeat(40), state: 'merged', seenAt: '2026-12-10T08:00:00.000Z' } })
  assert.deepEqual([await revOf(order.id), await revOf(other.id)], [mine['rev'], theirs['rev']])
  const told = [factOf(await next(order.id, mine['cursor'])), factOf(await next(other.id, theirs['cursor']))]
  assert.deepEqual(told.map(one => [one['changed'], one['waits']]), [[true, undefined], [true, undefined]])
})

test('without an id a second question of the same attempt ends the wait, and a new date alone does not', async t => {
  const { c, plan, page, build, chat, save, answer, from, waiting, full } = await setup(t)
  const { order } = await plan('launch')
  await page(`/work-orders/${order.id}/ready`, {})
  const attempt = await build('launch', order, { state: 'waiting_input', shown: null })
  const first = await chat(`ses-${order.id}`)
  await endRun(c.db, first, { state: 'waiting_input', question: 'One?' })
  await save('patch', 'workAttempts', attempt, { run: first })
  const before = await from()
  const second = await answer(first)
  await endRun(c.db, second, { state: 'waiting_input', question: 'Two?', work: { action: 'build', order: order.id, attempt: 1 } })
  const { sent, isOver } = await waiting()
  await save('patch', 'workOrders', order.id, { updatedAt: '2030-01-01T00:00:00.000Z' })
  assert.match(JSON.stringify(await full.use('find', { kind: 'waiting' })), /2030-01-01/)
  await pause(1_200)
  assert.equal(isOver(), false)
  await save('patch', 'workAttempts', attempt, { run: second })
  const told = factOf(await soon(sent))
  assert.equal(told['changed'], true)
  assert.deepEqual(idsOf(told), idsOf(before))
})

test('without an id work that goes on is left out, a long list says that it is cut, and a need that is not shown ends the wait too', async t => {
  const { c, chat, put, place, from, next } = await setup(t)
  await markMoving(c.db, await chat('ses-one', { issueId: 'A-1' }), 'running', null)
  assert.equal((await from())['total'], 0)
  await put(place, Array.from({ length: 21 }, (_, n) => due(n, `2020-01-${String(n + 1).padStart(2, '0')}`)))
  const before = await from()
  assert.deepEqual([before['total'], before['cut'], (before['items'] as unknown[]).length], [21, true, 20])
  await put(place, [due(21, '2019-01-01')])
  const sent = await next(undefined, before['cursor'])
  assert.deepEqual([factOf(sent)['changed'], factOf(sent)['total']], [true, 22])
  assert.match(textOf(sent), /Only 20 of them are listed here/)
  assert.doesNotMatch(textOf(sent), /D-21/)
})

test('a chat says that messages wait and that they were paused, without their text, and the chat of somebody else only how many', async t => {
  const { c, owner, connect, from, next } = await setup(t)
  const guest = await c.join(owner, await c.person('Guest'))
  const send = async (session: string, n: number) => {
    const { status, body } = await c.visit(guest, 'POST', '/runs', { requestId: `${session}-${n}`, sessionId: session, agent: 'claude', message: `Saffron ${n}`, issueId: 'A-1', waits: true })
    assert.equal(status, 200, JSON.stringify(body))
    return body
  }
  const { use } = await connect(guest)
  const { run } = await send('ses-guest', 1)
  let { cursor } = await from('ses-guest', use)
  for (const [n, words] of [[2, 'A message waits.'], [3, '2 messages wait.']] as const) {
    assert.ok((await send('ses-guest', n)).waiting)
    const told = await next('ses-guest', cursor, use)
    assert.deepEqual([factOf(told)['changed'], factOf(told)['messages']], [true, outside(words)])
    assert.doesNotMatch(JSON.stringify(told), /Saffron/)
    cursor = factOf(told)['cursor']
  }
  assert.equal((await from(run.id, use))['messages'], undefined)
  assert.equal((await c.visit(guest, 'POST', `/runs/${run.id}/stop`)).status, 200)
  assert.deepEqual(factOf(await next('ses-guest', cursor, use))['messages'], outside('2 messages wait, because the person stopped Legan.'))
  assert.deepEqual((await from('ses-guest'))['messages'], outside('2 messages wait.'))
})

test('a chat says that a message was not sent, why, and that the next ones wait because of it', async t => {
  const { chat, records, place, from, next } = await setup(t)
  await chat('ses-one', { issueId: 'A-1' })
  const { cursor } = await from('ses-one')
  const line = [message(1, 'refused', { reason: 'costs_now', says: 'The AI for this message costs money per use now.' }), message(2, 'paused')]
  const [result] = await records.mutate(place, 'server:runs', [{ mutationId: 'runs:line', collection: 'agentSessions', id: 'ses-one', op: 'patch', data: { line } }])
  assert.equal(result?.status, 'applied')
  assert.deepEqual(factOf(await next('ses-one', cursor))['messages'], outside('A message wasn’t sent. The AI for this message costs money per use now. A message waits, because a message before it wasn’t sent.'))
})

test('a cursor of another record or of the wait without an id starts afresh and says so', async t => {
  const { chat, from, next } = await setup(t)
  const [one, two] = [await chat('ses-one', { issueId: 'A-1' }), await chat('ses-two', { issueId: 'A-1' })]
  for (const [id, other] of [[two, one], [two, undefined], [undefined, one]] as const) {
    const told = await next(id, (await from(other))['cursor'])
    assert.equal(factOf(told)['changed'], undefined)
    assert.match(textOf(told), /^This cursor was for something else\. How it stands now:/)
  }
})

test('a member who sees the project is told nothing of the owner’s Factory', async t => {
  const { c, owner, connect, plan, build, finish, from } = await setup(t)
  const { order } = await plan('launch')
  const attempt = await build('launch', order)
  const { delivery } = await finish(order, 'launch')
  const { use, names } = await connect(await c.join(owner, await c.person('Guest')))
  assert.ok((await names('projects')).includes('The launch'))
  for (const id of [order.id, 'WO-1', attempt, delivery]) {
    const seen = await from(id).catch(() => null)
    assert.ok(seen, 'Owner can follow ' + id)
    assert.equal(seen['changed'], undefined)
    assert.equal(textOf(await use('wait', { id })), MISSING, id)
  }
})

test('many changes elsewhere make a wait look at most twice a second, and with no change it does not look', async t => {
  let looks = 0
  const { chat, poke, waiting } = await setup(t, parts => ({ ...parts, runs: { ...parts.runs, get: async (...asked) => {
    looks++
    return parts.runs.get(...asked)
  } } }))
  const { isOver } = await waiting(await chat('ses-one', { issueId: 'A-1' }))
  await waitFor('the first look', () => looks === 2)
  for (let n = 0; n < 10; n++) {
    await poke()
    await pause(90)
  }
  await pause(700)
  assert.ok(looks >= 3 && looks <= 7, `${looks} looks`)
  const before = looks
  await pause(1_300)
  assert.deepEqual([looks, isOver()], [before, false])
})

test('a look that takes longer than eight seconds ends the wait in words of its own, at a run and at the list of needs', { timeout: 60_000 }, async t => {
  const { chat, full, records } = await setup(t, parts => ({
    ...parts,
    runs: { ...parts.runs, get: async (accountId, id, options) => {
      await options?.tx?.query('select pg_sleep(20)')
      return parts.runs.get(accountId, id, options)
    } },
    needs: { ...parts.needs, list: async (...asked) => {
      await parts.platform.db.query('select pg_sleep(20)')
      return parts.needs.list(...asked)
    } },
  }))
  const run = await chat('ses-one', { issueId: 'A-1' })
  const looks = [{ id: run }, {}].map(given => waitFor('the look to end', full.use('wait', given), { timeoutMs: 12_000 }))
  for (const sent of await Promise.all(looks)) assert.deepEqual([sent.isError, textOf(sent)], [true, 'Legan took too long to look, so this wait has ended. Start it again, with the same cursor if you gave one.'])
  assert.equal(records.listenerCount(), 0)
})
