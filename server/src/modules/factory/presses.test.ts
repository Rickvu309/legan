import assert from 'node:assert/strict'
import { test } from 'node:test'
import { HttpError, intervals, newId, startModules, type ModuleHandle } from '../../platform/index.ts'
import { countAccount, eraseAccount, testPlatform } from '../../platform/testing/index.ts'
import { reviewLimitOf } from './line.ts'
import { keepLeft, keepWhy } from './lineLeft.ts'
import { setup, withFactory } from './testing/bench.ts'
import { REPOS, evidence } from './testing/builds.ts'
import { pullRequest } from './testing/deliveries.ts'
import { orderIn, setupPresses } from './testing/presses.ts'
import { factoryMember } from './testing/twoPeople.ts'

type Bench = Awaited<ReturnType<typeof setupPresses>>

const start = (s: Bench, id: string, extra: Record<string, unknown> = {}) => s.post<{ attempt: { startedBefore?: string[] } }>(`/factory/work-orders/${id}/attempts`, { pick: s.pick, ...extra })
const codeOf = ({ status, body }: { status: number; body: { error?: { code: string } } }) => [status, body.error?.code]
const countTexts = (s: Bench) => {
  const { markdown } = s.documents
  let count = 0
  s.documents.markdown = (accountId, bodies) => {
    count++
    return markdown(accountId, bodies)
  }
  return () => count
}
const messageOf = ({ body }: { body: object }) => (body as { error?: { message: string } }).error?.message
const mergeOf = (...orders: string[]) => ({ kind: 'merge', orders })

test('a work order that waits for another is refused, names it, and starts when the person says anyway', async () => {
  const s = await setupPresses()
  const other = await s.add()
  const id = await s.add([s.id, other])
  const refused = await start(s, id)
  assert.deepEqual(codeOf(refused), [409, 'work_order_waits'])
  assert.equal(messageOf(refused), 'WO-3 waits for WO-1 and WO-2 to be merged.')
  assert.equal((await s.orderOf(id)).data.attempts, 0)
  assert.equal((await start(s, id, { anyway: true })).status, 200)
  assert.deepEqual((await s.attemptOf(id))?.startedBefore, [s.id, other])
  const [run] = await s.desk.claim()
  assert.ok(run)
  await s.done(run)
  assert.deepEqual((await s.attemptOf(id))?.startedBefore, [s.id, other])
  assert.equal((await start(s, other, { anyway: true })).status, 200)
  assert.equal((await s.attemptOf(other))?.startedBefore, undefined)
})

test('a blocker that was canceled, archived or closed on GitHub is not merged, and the refusal says so', async () => {
  const s = await setupPresses()
  const [canceled, archived] = [await s.add(), await s.add()]
  const id = await s.add([s.id, canceled, archived])
  await s.post(`/factory/work-orders/${canceled}/cancel`)
  await s.sync(s.person, { mutationId: 'archive', collection: 'workOrders', id: archived, op: 'patch', data: { archivedAt: '2026-01-01T00:00:00.000Z' } })
  await s.see(await s.open(), 'closed')
  assert.equal(messageOf(await start(s, id)), 'WO-4 waits for WO-1, WO-2, and WO-3, which ended without a merge.')
  const { body } = await s.pressAll([id])
  assert.deepEqual([body.press.waiting, await s.why(id)], [[id], { kind: 'not_merged', order: s.id }])
})

test('one press starts what waits on nothing, puts the rest in line, and says why the others can’t start', async () => {
  const s = await setupPresses()
  const free = await s.add()
  const waits = await s.add([free])
  const draft = (await s.post<{ workOrder: { id: string } }>('/factory/work-orders', { project: 'portal', title: 'Not ready' })).body.workOrder.id
  const { body } = await s.pressAll([waits, free, draft, free])
  assert.deepEqual([body.press.started, body.press.waiting], [[free], [waits]])
  assert.deepEqual(body.press.refused.map(({ order, reason, text }) => [order, reason, text]), [[draft, 'work_order_draft', 'Mark WO-4 ready before you build it.']])
  const { line } = (await s.orderOf(waits)).data
  assert.deepEqual([line?.press, line?.why], [body.press.id, mergeOf(free)])
  assert.deepEqual([(await s.orderOf(free)).data.line ?? null, (await s.orderOf(draft)).data.line ?? null], [null, null])
  assert.equal((await s.desk.claim()).length, 1)
})

test('a press starts the orders whose texts are ready, and says of each other one what is wrong with its texts', async () => {
  const s = await setupPresses()
  const [free, long, changed, waits] = [await s.add(), await s.add(), await s.add(), await s.add([s.id])]
  const { markdown } = s.documents
  let written = 0
  s.documents.markdown = async (accountId, bodies) => {
    written++
    if (written === 2) throw new HttpError(422, 'document_over_limit', 'Too large.')
    const texts = await markdown(accountId, bodies)
    if (written === 3) await s.sync(s.person, { mutationId: 'edit', collection: 'workOrders', id: changed, op: 'patch', data: { body: [{ id: 'b1', type: 'p', text: 'Newer words.' }] } })
    return texts
  }
  const { body } = await s.pressAll([free, long, changed, waits])
  assert.deepEqual([body.press.started, body.press.waiting, written], [[free], [waits], 3])
  assert.deepEqual(body.press.refused.map(({ order, reason, text }) => [order, reason, text]), [
    [long, 'too_much_text', 'WO-3 is too long for one build. Its text is the longest part. Shorten it, or split the work order.'],
    [changed, 'work_order_changed', 'WO-4 changed just now. Build it again.'],
  ])
  s.documents.markdown = markdown
  assert.deepEqual((await s.pressAll([long, changed])).body.press.started, [long, changed])
})

test('a waiting order that took too long to read says why while the next order in the same press starts', async () => {
  const s = await setupPresses()
  const slow = await s.add([s.id], { body: [{ id: 'slow', type: 'p', text: 'Send a reminder.' }] })
  const next = await s.add([s.id])
  assert.deepEqual((await s.pressAll([slow, next])).body.press.waiting, [slow, next])
  const delivery = await s.open()
  const { markdown } = s.documents
  s.documents.markdown = async (accountId, bodies) => {
    if (bodies[0]?.[0]?.id === 'slow') throw new HttpError(503, 'document_open_timeout', 'Document timeout.')
    return markdown(accountId, bodies)
  }
  await s.see(delivery, 'merged')
  assert.deepEqual(await s.why(slow), { kind: 'refused', reason: 'document_open_timeout', text: 'It took too long to read WO-2 with its blueprint and requirements. Try again. If it happens again, make them shorter.' })
  assert.deepEqual([await s.stage(slow), await s.attemptOf(slow)], ['ready', undefined])
  assert.deepEqual([await s.stage(next), (await s.desk.claim()).map(orderIn)], ['queued', [next]])
})

for (const [code, status] of [['document_not_ready', 503], ['work_order_changed', 409]] as const) {
  test(`an order in line whose texts say ${code} keeps its reason, and a look a minute later starts it`, async () => {
    const s = await setupPresses()
    const id = await s.add([s.id])
    await s.pressAll([id])
    const delivery = await s.open()
    const before = await s.why(id)
    const { markdown } = s.documents
    let asked = 0
    s.documents.markdown = () => {
      asked++
      return Promise.reject(new HttpError(status, code, 'Try again.'))
    }
    await s.see(delivery, 'merged')
    s.documents.markdown = markdown
    assert.ok(asked)
    assert.deepEqual([await s.stage(id), await s.why(id)], ['ready', before])
    await s.look()
    assert.equal(await s.stage(id), 'ready')
    await s.minuteLater()
    await s.look()
    assert.deepEqual([await s.stage(id), await s.why(id)], ['queued', null])
  })
}

test('a press or a start that is refused anyway writes no texts, and a press that was answered keeps its answer', async () => {
  const s = await setupPresses()
  const [first, id] = [await s.add(), await s.add()]
  const counted = countTexts(s)
  const answered = { requestId: 'answered' }
  const { body } = await s.pressAll([first], answered)
  assert.deepEqual([body.press.started, counted()], [[first], 1])
  s.mayBuild(s.person, false)
  assert.deepEqual([codeOf(await s.pressAll([id])), codeOf(await start(s, id)), counted()], [[403, 'build_not_open'], [403, 'build_not_open'], 1])
  assert.deepEqual((await s.pressAll([first], answered)).body, body)
  s.mayBuild(s.person, true)
  await s.turn(s.person, false)
  assert.deepEqual([codeOf(await s.pressAll([id])), codeOf(await start(s, id)), counted()], [[403, 'factory_off'], [403, 'factory_off'], 1])
  await s.turn(s.person, true)
  await s.limit(1)
  const [run] = await s.desk.claim()
  assert.ok(run)
  await s.done(run)
  assert.deepEqual([codeOf(await s.pressAll([id])), counted()], [[409, 'reviews_waiting'], 1])
  assert.deepEqual([(await s.pressAll([id], { anyway: true })).body.press.started, counted()], [[id], 2])
})

test('a press or a start sent again while the first one runs writes each text once and gets the same answer', async () => {
  const s = await setupPresses()
  const [one, two, three] = [await s.add(), await s.add(), await s.add()]
  const counted = countTexts(s)
  const presses = await Promise.all([1, 2].map(() => s.pressAll([one, two], { requestId: 'again' })))
  assert.deepEqual([presses[0]?.body.press.started, counted()], [[one, two], 2])
  assert.deepEqual(presses[0]?.body, presses[1]?.body)
  const { markdown } = s.documents
  s.documents.markdown = () => Promise.reject(new HttpError(503, 'document_not_ready', 'Try again.'))
  assert.deepEqual(codeOf(await start(s, three, { requestId: 'again' })), [503, 'document_not_ready'])
  s.documents.markdown = markdown
  const attempts = await Promise.all([1, 2].map(() => start(s, three, { requestId: 'again' })))
  assert.deepEqual([attempts.map(({ status }) => status), counted()], [[200, 200], 3])
  assert.deepEqual(attempts[0]?.body, attempts[1]?.body)
})

test('after the last merge a waiting order starts by itself, once, with the pick of its press', async () => {
  const s = await setupPresses()
  const id = await s.add([s.id])
  await s.pressAll([id])
  const delivery = await s.open()
  assert.deepEqual([await s.stage(id), await s.why(id)], ['ready', mergeOf(s.id)])
  await s.see(delivery, 'merged')
  const order = (await s.orderOf(id)).data
  assert.deepEqual([order.stage, order.line, order.attempts], ['queued', null, 1])
  const attempt = await s.attemptOf(id)
  assert.deepEqual([attempt?.target.account, attempt?.target.model, attempt?.startedBefore], [s.desk.account, 'haiku', undefined])
  await s.look()
  await s.look()
  assert.equal((await s.orderOf(id)).data.attempts, 1)
  assert.ok((await s.pressRows())[0]?.ended_at)
})

test('a merge that Legan finds by asking GitHub itself starts the order that waits for it', async () => {
  const s = await setupPresses()
  const { clock } = s.platform
  await s.deliverAs('delivered', { seenAt: clock.now().toISOString() })
  const waits = await s.add([s.id])
  assert.deepEqual((await s.pressAll([waits])).body.press.waiting, [waits])
  clock.advance(5 * 60_000)
  await s.desk.claim()
  await s.askGitHub()
  const [asks] = await s.desk.claim()
  assert.ok(asks?.work?.action === 'deliver' && asks.work.quiet)
  assert.equal(await s.stage(waits), 'ready')
  await s.settle(s.desk.report(asks, [{ seq: 1, type: 'done', text: '', pullRequest: pullRequest({ state: 'merged', seenAt: clock.now().toISOString() }) }]))
  assert.deepEqual([await s.stage(waits), await s.why(waits), (await s.desk.claim()).map(orderIn)], ['queued', null, [waits]])
})

test('a pull request closed without a merge starts nothing and says so, until the person builds it anyway', async () => {
  const s = await setupPresses()
  const id = await s.add([s.id])
  await s.pressAll([id])
  await s.see(await s.open(), 'closed')
  await s.look()
  assert.deepEqual([await s.stage(id), await s.why(id)], ['ready', { kind: 'not_merged', order: s.id }])
  assert.deepEqual(await s.desk.claim(), [])
  assert.equal((await start(s, id, { anyway: true })).status, 200)
  assert.deepEqual([(await s.orderOf(id)).data.line, (await s.attemptOf(id))?.startedBefore], [null, [s.id]])
})

test('the same press sent twice, or many times at once, starts each order once and answers the same', async () => {
  const s = await setupPresses()
  const all = [await s.add(), await s.add()]
  const waits = await s.add([s.id])
  const answers = await Promise.all(Array.from({ length: 4 }, () => s.call<{ press: { id: string } }>(s.person, 'POST', '/factory/presses', { requestId: 'one', project: 'portal', orders: [...all, waits], pick: s.pick })))
  for (const answer of answers) assert.deepEqual(answer, answers[0])
  assert.equal((await s.pressRows()).length, 1)
  assert.deepEqual(await Promise.all(all.map(async id => (await s.orderOf(id)).data.attempts)), [1, 1])
})

test('a press cut off anywhere leaves nothing behind, and the same press again does all of it', async () => {
  const s = await setupPresses()
  const [free, second] = [await s.add(), await s.add()]
  const waits = await s.add([s.id])
  const before = await s.records.snapshot(s.person.accountId)
  const go = () => s.call<{ press: { started: string[]; waiting: string[] } }>(s.person, 'POST', '/factory/presses', { requestId: 'cut', project: 'portal', orders: [free, waits, second], pick: s.pick })
  for (const at of ['insert into factory_attempts', 'savepoint factory_press', 'insert into factory_presses', 'insert into factory_requests']) {
    assert.equal((await s.crashAt(at, go)).status, 500, at)
    assert.deepEqual(await s.records.snapshot(s.person.accountId), before, at)
    assert.deepEqual(await s.pressRows(), [], at)
  }
  assert.deepEqual((await go()).body.press.started, [free, second])
  assert.equal((await s.desk.claim()).length, 2)
})

test('a server that stops between the merge and the start loses nothing, and two servers that look at once start the order once', async () => {
  const s = await setupPresses()
  const id = await s.add([s.id])
  await s.pressAll([id])
  const delivery = await s.open()
  await s.crashAt('insert into factory_attempts', () => s.see(delivery, 'merged'))
  assert.deepEqual([await s.stage(id), (await s.orderOf(id)).data.attempts], ['ready', 0])
  const other = await s.secondServer()
  await Promise.all([other.look(), s.look(), other.look()])
  assert.deepEqual([await s.stage(id), (await s.orderOf(id)).data.attempts], ['queued', 1])
  assert.equal((await s.desk.claim()).length, 1)
})

test('with three results in review a new press is refused and records nothing, and anyway goes on', async () => {
  const s = await setupPresses()
  await s.review(3)
  const id = await s.add()
  const before = await s.pressRows()
  const refused = await s.pressAll([id])
  assert.deepEqual(codeOf(refused), [409, 'reviews_waiting'])
  assert.match(messageOf(refused) ?? '', /^3 results wait/)
  assert.deepEqual(await s.pressRows(), before)
  assert.deepEqual((await s.pressAll([id], { anyway: true })).body.press.started, [id])
})

test('an order in line holds while three results wait, and starts when one is decided, without a note that it started early', async () => {
  const s = await setupPresses()
  const id = await s.add([s.id])
  await s.pressAll([id], { anyway: true })
  const [first] = await s.review(3)
  await s.see(await s.open(), 'merged')
  assert.deepEqual([await s.stage(id), await s.why(id)], ['ready', { kind: 'reviews', count: 3 }])
  assert.equal((await s.decide(first ?? '')).status, 200)
  assert.equal(await s.stage(id), 'queued')
  assert.equal((await s.attemptOf(id))?.startedBefore, undefined)
})

test('two orders freed by one merge don’t both take the last review place: the one pressed first starts', async () => {
  const s = await setupPresses()
  const [later, sooner] = [await s.add([s.id]), await s.add([s.id])]
  await s.pressAll([sooner, later])
  await s.review(2)
  await s.see(await s.open(), 'merged')
  assert.deepEqual([await s.stage(sooner), await s.stage(later), await s.why(later)], ['queued', 'ready', { kind: 'reviews', count: 2 }])
  const [run] = await s.desk.claim()
  assert.ok(run)
  await s.desk.report(run, [{ seq: 1, type: 'failed', error: 'x' }])
  assert.equal(await s.stage(later), 'queued')
})

test('the project says how many results may wait, from 1 to 20, and anything else means three', async () => {
  assert.deepEqual([undefined, null, 1, 20, 0, 21, 2.5, '5'].map(reviewLimit => reviewLimitOf({ reviewLimit })), [3, 3, 1, 20, 3, 3, 3, 3])
  const s = await setupPresses()
  await s.review(1)
  const id = await s.add()
  await s.limit(1)
  assert.deepEqual(codeOf(await s.pressAll([id])), [409, 'reviews_waiting'])
  await s.limit(2)
  assert.equal((await s.pressAll([id])).status, 200)
})

test('five orders on a computer that takes two are never more than two at once, and a failed build frees its place', async () => {
  const s = await setupPresses()
  const all: string[] = []
  for (let i = 0; i < 5; i++) all.push(await s.add())
  assert.deepEqual((await s.pressAll(all)).body.press.started, all)
  const running = await s.desk.claim()
  assert.deepEqual(running.map(orderIn), all.slice(0, 2))
  for (const spec of running) await s.desk.report(spec, [{ seq: 1, type: 'started' }])
  assert.deepEqual(await s.desk.claim(running.map(one => one.id)), [])
  const [failing, staying] = running
  assert.ok(failing && staying)
  await s.desk.report(failing, [{ seq: 2, type: 'failed', error: 'x' }])
  const third = await s.desk.claim([staying.id])
  assert.deepEqual(third.map(orderIn), [all[2]])
  assert.deepEqual(await s.desk.claim([staying.id, ...third.map(one => one.id)]), [])
})

test('an order whose pick can’t run stays in line with the reason, and trying again writes nothing until the reason changes', async () => {
  const s = await setupPresses()
  const laptop = await s.computer(s.person, 'Laptop')
  const id = await s.add([s.id])
  await s.pressAll([id])
  const delivery = await s.open()
  await s.see(delivery, 'open')
  assert.equal((await s.request(`/api/machines/${s.desk.machineId}/accounts/${s.desk.account}`, { method: 'DELETE', headers: s.person.headers })).status, 204)
  await s.see(delivery, 'merged')
  const held = await s.why(id)
  assert.deepEqual([held?.kind, held?.kind === 'refused' && held.reason], ['refused', 'account_disconnected'])
  const written = async () => (await s.records.snapshot(s.person.accountId)).records.filter(one => one.collection !== 'computers')
  const before = await written()
  for (let i = 0; i < 2; i++) {
    await s.minuteLater()
    assert.ok(await s.countQueries(s.look) > 3)
  }
  assert.deepEqual(await written(), before)
  assert.equal(await s.attemptOf(id), undefined)
  assert.deepEqual(await laptop.claim(), [])
})

const hold = async (s: Bench, id: string) => {
  const { criteria } = (await s.orderOf(id)).data
  const save = async (mutationId: string, next: unknown) => assert.equal((await s.sync(s.person, { mutationId, collection: 'workOrders', id, op: 'patch', data: { criteria: next } }))?.status, 'applied')
  await save(`hold-${id}`, [])
  return () => save(`free-${id}`, criteria)
}

const refusedThenAllowed = async () => {
  const s = await setupPresses()
  const id = await s.add([s.id])
  await s.pressAll([id])
  const delivery = await s.open()
  const free = await hold(s, id)
  await s.see(delivery, 'merged')
  const held = await s.why(id)
  assert.equal(held?.kind === 'refused' && held.reason, 'criteria_required')
  await free()
  return { s, id, delivery }
}

test('the timer tries a refused order once a minute, and leaves the account alone in between', async () => {
  const { s, id } = await refusedThenAllowed()
  s.platform.clock.advance(50_000)
  await s.desk.claim()
  assert.equal(await s.countQueries(s.look), 0)
  assert.equal(await s.stage(id), 'ready')
  s.platform.clock.advance(10_000)
  await s.look()
  assert.equal(await s.stage(id), 'queued')
})

test('a change tries a refused order at once, without the minute', async () => {
  const { s, id, delivery } = await refusedThenAllowed()
  await s.look()
  assert.equal(await s.stage(id), 'ready')
  assert.equal((await s.post(`/factory/deliveries/${delivery}/refresh`)).status, 200)
  assert.equal(await s.stage(id), 'queued')
})

test('the timer asks about an order that still waits once a minute, and ends a press that every order left', async () => {
  const s = await setupPresses()
  const [first, second] = [await s.add([s.id]), await s.add([s.id])]
  await s.pressAll([first, second])
  const later = async (ms: number) => {
    s.platform.clock.advance(ms)
    await s.desk.claim()
    return s.countQueries(s.look)
  }
  assert.ok(await s.countQueries(s.look) > 0)
  for (let i = 0; i < 5; i++) assert.equal(await later(10_000), 0)
  assert.ok(await later(10_000) > 0)
  await s.post(`/factory/work-orders/${first}/leave-line`)
  await later(60_000)
  assert.deepEqual([(await s.pressRows())[0]?.ended_at, await s.why(second)], [null, mergeOf(s.id)])
  assert.equal(await later(10_000), 0)
  await s.post(`/factory/work-orders/${second}/leave-line`)
  await later(50_000)
  assert.ok((await s.pressRows())[0]?.ended_at)
})

test('a merge, a build that fails or is stopped, a review and a changed link are looked at in the same minute as the timer', async () => {
  const s = await setupPresses()
  const [fails, stops, ends, last] = [await s.add([s.id]), await s.add([s.id]), await s.add([s.id]), await s.add([s.id])]
  const linked = await s.add([last])
  await s.limit(1)
  await s.pressAll([fails, stops, ends, last, linked])
  const delivery = await s.open()
  const rest = async () => {
    await s.look()
    assert.equal(await s.countQueries(s.look), 0)
  }
  const claimed = async (id: string) => {
    const [run] = await s.desk.claim()
    assert.ok(run)
    assert.equal(orderIn(run), id)
    return run
  }
  await rest()
  await s.see(delivery, 'merged')
  assert.deepEqual([await s.stage(fails), await s.stage(stops)], ['queued', 'ready'])
  await rest()
  await s.desk.report(await claimed(fails), [{ seq: 1, type: 'failed', error: 'x' }])
  assert.deepEqual([await s.stage(stops), await s.stage(ends)], ['queued', 'ready'])
  await rest()
  assert.equal((await s.post(`/factory/work-orders/${stops}/cancel`)).status, 200)
  assert.deepEqual([await s.stage(ends), await s.stage(last)], ['queued', 'ready'])
  await rest()
  await s.done(await claimed(ends))
  assert.deepEqual([await s.stage(ends), await s.why(last)], ['review', { kind: 'reviews', count: 1 }])
  await rest()
  assert.equal((await s.decide(ends)).status, 200)
  assert.equal(await s.stage(last), 'queued')
  await s.desk.report(await claimed(last), [{ seq: 1, type: 'failed', error: 'x' }])
  assert.deepEqual(await s.why(linked), mergeOf(last))
  await rest()
  assert.equal((await s.post(`/factory/work-orders/${linked}/links`, { blockedBy: [] })).status, 200)
  assert.equal(await s.stage(linked), 'queued')
})

test('a raised review limit frees an order in line within a minute', async () => {
  const s = await setupPresses()
  await s.review(1)
  const id = await s.add([s.id])
  await s.limit(1)
  await s.pressAll([id], { anyway: true })
  await s.see(await s.open(), 'merged')
  assert.deepEqual(await s.why(id), { kind: 'reviews', count: 1 })
  await s.limit(2)
  await s.minuteLater()
  await s.look()
  assert.equal(await s.stage(id), 'queued')
})

test('every later start asks again about the text and the computer', async () => {
  const s = await setupPresses()
  const id = await s.add([s.id])
  await s.pressAll([id])
  const delivery = await s.open()
  const free = await hold(s, id)
  await s.see(delivery, 'merged')
  const reason = async () => {
    await s.minuteLater()
    await s.look()
    const held = await s.why(id)
    return held?.kind === 'refused' && held.reason
  }
  assert.equal(await reason(), 'criteria_required')
  await free()
  await s.machines.setPaused(s.person.accountId, s.desk.machineId, true)
  assert.equal(await reason(), 'machine_paused')
  assert.deepEqual([await s.attemptOf(id), (await s.orderOf(id)).data.attempts], [undefined, 0])
  await s.machines.setPaused(s.person.accountId, s.desk.machineId, false)
  await s.minuteLater()
  await s.look()
  assert.equal(await s.stage(id), 'queued')
})

test('a new press takes over an order in line with its own pick, and leaves the others to the old press', async () => {
  const s = await setupPresses()
  const [taken, left] = [await s.add([s.id]), await s.add([s.id])]
  const first = (await s.pressAll([taken, left])).body.press
  s.platform.clock.advance(1000)
  const second = (await s.pressAll([taken], { pick: { ...s.pick, model: 'opus' } })).body.press
  assert.deepEqual([second.started, second.waiting, second.refused], [[], [taken], []])
  assert.deepEqual([(await s.orderOf(taken)).data.line?.press, (await s.orderOf(left)).data.line?.press], [second.id, first.id])
  await s.see(await s.open(), 'merged')
  assert.deepEqual([(await s.attemptOf(taken))?.target.model, (await s.attemptOf(left))?.target.model], ['opus', 'haiku'])
  assert.deepEqual([(await s.orderOf(taken)).data.attempts, (await s.orderOf(left)).data.attempts], [1, 1])
})

test('a build of a press that waits keeps whether the person picked its account', async () => {
  const s = await setupPresses()
  const [picked, shown] = [await s.add([s.id]), await s.add([s.id])]
  await s.pressAll([picked], { pick: { ...s.pick, pickedAccount: true } })
  await s.pressAll([shown])
  const waiting = (await s.pressRows()).flatMap(row => row.waiting as { order: string; pick: { source: string; pickedAccount?: true } }[])
  assert.deepEqual(waiting.map(one => [one.order, one.pick.pickedAccount]).toSorted(), [[picked, true], [shown, undefined]].toSorted())
})

test('a press without a pick keeps what the rule chose then, also when another source becomes the first choice', async () => {
  const s = await setupPresses()
  const id = await s.add([s.id])
  await s.pressAll([id], { pick: undefined })
  const [row] = await s.pressRows()
  assert.equal(row?.pick, null)
  assert.deepEqual(((row?.waiting ?? []) as { pick: { machine: string } }[]).map(one => one.pick.machine), [s.desk.machineId])
  await s.computer(s.person, 'Laptop')
  const delivery = await s.open()
  const free = await hold(s, id)
  await s.see(delivery, 'merged')
  await s.machines.setPaused(s.person.accountId, s.desk.machineId, true)
  await free()
  await s.minuteLater()
  await s.look()
  const held = await s.why(id)
  assert.equal(held?.kind === 'refused' && held.reason, 'machine_paused')
  await s.machines.setPaused(s.person.accountId, s.desk.machineId, false)
  await s.minuteLater()
  await s.look()
  assert.equal((await s.attemptOf(id))?.target.machineName, 'Desk')
})

test('leaving the line of an order whose build has started is refused with why, and the build goes on', async () => {
  const s = await setupPresses()
  const id = await s.add([s.id])
  await s.pressAll([id])
  await s.see(await s.open(), 'merged')
  assert.equal(await s.stage(id), 'queued')
  const refused = await s.post<{ error: { message: string } }>(`/factory/work-orders/${id}/leave-line`)
  const { key } = (await s.orderOf(id)).data
  assert.deepEqual([...codeOf(refused), refused.body.error.message], [409, 'work_order_building', `${key} is already being built, so it’s no longer in line. To end it, stop the build.`])
  assert.deepEqual([await s.stage(id), (await s.attemptOf(id))?.state], ['queued', 'queued'])
})

test('canceling, archiving, going back to draft and leaving take an order out of the line for good', async () => {
  const s = await setupPresses()
  const ids = [await s.add([s.id]), await s.add([s.id]), await s.add([s.id]), await s.add([s.id])] as const
  const [canceled, draft, archived, leaves] = ids
  await s.pressAll([...ids])
  await s.post(`/factory/work-orders/${canceled}/cancel`)
  await s.post(`/factory/work-orders/${draft}/draft`)
  await s.sync(s.person, { mutationId: 'away', collection: 'workOrders', id: archived, op: 'patch', data: { archivedAt: '2026-01-01T00:00:00.000Z' } })
  const left = await s.post<{ workOrder: { line: null }; left: boolean }>(`/factory/work-orders/${leaves}/leave-line`)
  assert.deepEqual([left.status, left.body.workOrder.line, left.body.left], [200, null, true])
  assert.equal((await s.post<{ left: boolean }>(`/factory/work-orders/${leaves}/leave-line`)).body.left, false)
  for (const id of ids) assert.equal((await s.orderOf(id)).data.line, null, id)
  await s.post(`/factory/work-orders/${canceled}/reopen`)
  await s.post(`/factory/work-orders/${draft}/ready`)
  await s.sync(s.person, { mutationId: 'back', collection: 'workOrders', id: archived, op: 'patch', data: { archivedAt: null } })
  await s.see(await s.open(), 'merged')
  assert.deepEqual(await Promise.all(ids.map(s.stage)), ['ready', 'ready', 'ready', 'ready'])
  assert.ok((await s.pressRows())[0]?.ended_at)
})

test('stop all stops what runs and what is queued, empties the line and leaves a delivery alone', async () => {
  const s = await setupPresses()
  const [running, queued] = [await s.add(), await s.add()]
  const waits = await s.add([s.id])
  await s.pressAll([running, queued, waits])
  const claimed = await s.desk.claim()
  const first = claimed.find(one => orderIn(one) === running)
  assert.ok(first)
  await s.desk.report(first, [{ seq: 1, type: 'started' }])
  await s.deliver('d1')
  const ask = () => s.settle(s.call<{ stopped: string[]; removed: string[] }>(s.person, 'POST', '/factory/projects/portal/stop-all', { requestId: 'stop' }))
  const { status, body } = await ask()
  assert.deepEqual([status, body.stopped.toSorted(), body.removed], [200, [running, queued].toSorted(), [waits]])
  assert.deepEqual([(await s.attemptOf(running))?.state, (await s.orderOf(waits)).data.line], ['stopping', null])
  assert.notEqual((await s.attemptOf(queued))?.state, 'queued')
  assert.deepEqual([(await s.delivery())?.state, await s.stage(s.id)], ['queued', 'delivering'])
  assert.deepEqual((await ask()).body, body)
})

test('the page can’t write a place in the line', async () => {
  const s = await setupPresses()
  const id = await s.add()
  const written = await s.sync(s.person, { mutationId: 'forged', collection: 'workOrders', id, op: 'patch', data: { line: { press: 'prs_1', at: '2026-01-01T00:00:00.000Z', why: mergeOf() } } })
  assert.deepEqual([written?.status, written?.status === 'refused' && written.reason], ['refused', 'server_owned'])
})

test('another person’s order or project is not there, and an order of another project isn’t either', async () => {
  const s = await setupPresses()
  const id = await s.add()
  const other = await s.someone('binh@example.com', 'site')
  assert.deepEqual(codeOf(await s.pressAll([id], {}, other)), [404, 'project_not_found'])
  assert.deepEqual(codeOf(await s.pressAll([id], { project: 'site' }, other)), [404, 'not_found'])
  assert.deepEqual(codeOf(await s.post('/factory/projects/portal/stop-all', {}, other)), [404, 'project_not_found'])
  assert.deepEqual(codeOf(await s.post(`/factory/work-orders/${id}/leave-line`, {}, other)), [404, 'not_found'])
  assert.deepEqual(codeOf(await s.pressAll([id, 'wor_none'])), [404, 'not_found'])
  await s.sync(s.person, { mutationId: 'project-two', collection: 'projects', id: 'two', op: 'put', data: { id: 'two', name: 'Two' } })
  assert.deepEqual(codeOf(await s.pressAll([id], { project: 'two' })), [404, 'not_found'])
  assert.equal((await s.pressRows()).length, 0)
  s.mayBuild(s.person, false)
  assert.deepEqual(codeOf(await s.pressAll([id])), [403, 'build_not_open'])
  assert.equal(await s.stage(id), 'ready')
})

test('an account that is being erased starts nothing from its line, and none of its presses stay', async t => {
  const s = await setupPresses()
  const id = await s.add([s.id])
  await s.pressAll([id])
  const delivery = await s.open()
  const free = await hold(s, id)
  await s.see(delivery, 'merged')
  await free()
  await s.minuteLater()
  const own = await testPlatform({ database: s.platform.database })
  t.after(() => own.close())
  const handles = startModules(withFactory(), own)
  const { accountId } = s.person
  let tries: unknown
  const looks: ModuleHandle = { erase: { async stop() {
    await s.look()
    tries = (await s.records.get(accountId, 'workOrders', id))?.data?.attempts
  } } }
  await eraseAccount({ db: own.db, log: own.log, files: s.platform.files }, [...handles, looks], accountId, { settleMs: 0, stopMs: 0 })
  await s.look()
  assert.equal(tries, 0)
  assert.equal((await countAccount(own, handles, accountId)).rows['factory_presses'], undefined)
})

test('why an order left the line stays when a person is erased who took out another one, and goes with the account', async t => {
  const s = await setupPresses()
  const { accountId } = s.person
  const person = newId('acct')
  const now = s.platform.clock.now()
  await s.inTx(async tx => {
    await keepWhy(tx, accountId, 'press', 'refused', now, { kind: 'refused', reason: 'costs', text: 'This was not built.' })
    await keepLeft(tx, { workspace: accountId, person }, 'press', 'theirs', now)
  })
  const own = await testPlatform({ database: s.platform.database })
  t.after(() => own.close())
  const handles = startModules(withFactory(), own)
  const kept = async () => (await own.db.query<{ of: string }>('select work_order as of from factory_line_left order by work_order')).rows.map(row => row.of)
  const erases = (who: typeof person) => eraseAccount({ db: own.db, log: own.log, files: s.platform.files }, handles, who, { settleMs: 0, stopMs: 0 })
  assert.deepEqual(await kept(), ['refused', 'theirs'])
  await erases(person)
  assert.deepEqual(await kept(), ['refused'])
  await erases(accountId)
  assert.deepEqual(await kept(), [])
})

const TURNED_OFF = { kind: 'refused', reason: 'factory_off', text: 'The Factory was turned off, so the rest of this press was not built. To build this, press Build again.' }

const freedNotStarted = async () => {
  const s = await setupPresses()
  const id = await s.add([s.id])
  await s.pressAll([id])
  const delivery = await s.open()
  await s.crashAt('insert into factory_attempts', () => s.see(delivery, 'merged'))
  assert.equal(await s.stage(id), 'ready')
  return { s, id }
}

const weekLater = async (s: Bench) => {
  s.platform.clock.advance(7 * 24 * 60 * 60_000)
  await s.desk.claim()
}

const ended = async (s: Bench) => (await s.pressRows()).map(row => !!row.ended_at)

const whenItStarts = async (s: Bench, id: string, meanwhile: () => Promise<unknown>, work: () => Promise<unknown>) => {
  const { db } = s.platform
  const { query } = db
  let met = false
  db.query = (async (sql: string, params?: unknown[]) => {
    if (!met && sql.includes('factory_requests') && String(params?.[1]).startsWith('line:') && String(params?.[1]).endsWith(id)) {
      met = true
      await meanwhile()
    }
    return query.call(db, sql, params)
  }) as typeof db.query
  try {
    await work()
  } finally {
    db.query = query
  }
  assert.ok(met)
}

test('a press ends when the Factory is off, says so on its orders, and starts nothing when it is on again', async () => {
  const { s, id } = await freedNotStarted()
  await s.turn(s.person, false)
  await s.look()
  assert.deepEqual([await s.why(id), await ended(s)], [TURNED_OFF, [true]])
  await weekLater(s)
  await s.turn(s.person, true)
  await s.look()
  await s.minuteLater()
  await s.look()
  assert.deepEqual([await s.stage(id), await s.why(id), await s.desk.claim()], ['ready', TURNED_OFF, []])
  assert.deepEqual((await s.pressAll([id])).body.press.started, [id])
  assert.equal((await s.orderOf(id)).data.line, null)
})

test('a press ends when the Factory was off and on again between two looks, a week or a moment apart', async () => {
  for (const wait of [weekLater, async () => {}]) {
    const { s, id } = await freedNotStarted()
    await s.turn(s.person, false)
    await wait(s)
    await s.turn(s.person, true)
    await s.look()
    assert.deepEqual([await s.stage(id), await s.why(id), await ended(s), await s.desk.claim()], ['ready', TURNED_OFF, [true], []])
  }
})

const saveTheme = (s: Bench, theme: string) => s.sync(s.person, { mutationId: `theme-${theme}`, collection: 'storeValues', id: 'settings', op: 'put', data: { value: { theme, features: { factory: { enabled: true } } } } })

test('settings that were deleted and saved again count as off, and any other change of them leaves the line alone', async () => {
  const changed = await freedNotStarted()
  for (const theme of ['dark', 'light']) assert.equal((await saveTheme(changed.s, theme))?.status, 'applied')
  await changed.s.look()
  assert.equal(await changed.s.stage(changed.id), 'queued')
  const { s, id } = await freedNotStarted()
  assert.equal((await s.sync(s.person, { mutationId: 'gone', collection: 'storeValues', id: 'settings', op: 'delete' }))?.status, 'applied')
  assert.equal((await saveTheme(s, 'dark'))?.status, 'applied')
  await s.look()
  assert.deepEqual([await s.stage(id), await s.why(id)], ['ready', TURNED_OFF])
})

test('a Factory turned off and on while an order is about to start stops that start', async () => {
  const { s, id } = await freedNotStarted()
  await whenItStarts(s, id, async () => {
    await s.turn(s.person, false)
    await s.turn(s.person, true)
  }, s.look)
  assert.deepEqual([await s.stage(id), (await s.orderOf(id)).data.attempts, await s.desk.claim()], ['ready', 0, []])
  await s.look()
  assert.deepEqual([await s.why(id), await ended(s)], [TURNED_OFF, [true]])
})

test('a new press after the Factory is on again builds, and the older press leaves its order alone', async () => {
  const s = await setupPresses()
  const [again, left] = [await s.add([s.id]), await s.add([s.id])]
  await s.pressAll([again, left])
  await s.turn(s.person, false)
  await s.turn(s.person, true)
  s.platform.clock.advance(1000)
  await s.pressAll([again])
  await s.see(await s.open(), 'merged')
  assert.deepEqual([await s.stage(again), await s.stage(left), await s.why(left)], ['queued', 'ready', TURNED_OFF])
})

test('an order can leave the line, and stop all empties it, while the Factory is off', async () => {
  const s = await setupPresses()
  const [leaves, stays] = [await s.add([s.id]), await s.add([s.id])]
  await s.pressAll([leaves, stays])
  await s.turn(s.person, false)
  assert.equal((await s.post(`/factory/work-orders/${leaves}/leave-line`)).status, 200)
  assert.deepEqual([await s.why(leaves), await s.why(stays)], [null, mergeOf(s.id)])
  const { status, body } = await s.post<{ removed: string[] }>('/factory/projects/portal/stop-all')
  assert.deepEqual([status, body.removed, await s.why(stays)], [200, [stays], null])
  await s.look()
  assert.deepEqual([await s.why(leaves), await s.why(stays), await ended(s)], [null, null, [true]])
})

test('an order waits when another server gives the last review place away just before it starts', async () => {
  const s = await setupPresses()
  const blocker = await s.add()
  const [first, second] = [await s.add([blocker]), await s.add([s.id])]
  await s.pressAll([first, second])
  await s.review(2)
  const other = await s.secondServer()
  const delivery = await s.open()
  await whenItStarts(s, second, async () => {
    await s.records.mutate(s.person.accountId, 'server:factory', [{ mutationId: 'factory:merged', collection: 'workOrders', id: blocker, op: 'patch', data: { latestDelivery: delivery } }])
    await other.look()
    assert.equal(await s.stage(first), 'queued')
  }, () => s.see(delivery, 'merged'))
  assert.deepEqual([await s.stage(second), (await s.orderOf(second)).data.attempts], ['ready', 0])
  await s.minuteLater()
  await s.look()
  assert.deepEqual(await s.why(second), { kind: 'reviews', count: 2 })
})

const CLOSED = { kind: 'refused', reason: 'build_not_open', text: 'Building was closed for your account, so the rest of this press was not built. When it is open again, press Build again.' }

test('a press ends when the account may not build, says so on its orders, and starts nothing when it may again', async () => {
  const { s, id } = await freedNotStarted()
  s.mayBuild(s.person, false)
  await s.look()
  assert.deepEqual([await s.why(id), await ended(s)], [CLOSED, [true]])
  assert.equal(await s.countQueries(s.look), 0)
  s.mayBuild(s.person, true)
  await weekLater(s)
  await s.look()
  assert.deepEqual([await s.stage(id), await s.why(id), await s.desk.claim()], ['ready', CLOSED, []])
  assert.deepEqual((await s.pressAll([id])).body.press.started, [id])
})

test('a press ends when the account may no longer build at the moment an order starts', async () => {
  const s = await setupPresses()
  const [first, second] = [await s.add([s.id]), await s.add([s.id])]
  await s.pressAll([first, second])
  const delivery = await s.open()
  await whenItStarts(s, first, async () => s.mayBuild(s.person, false), () => s.see(delivery, 'merged'))
  s.mayBuild(s.person, true)
  await s.look()
  assert.deepEqual([await s.stage(first), await s.why(first), await s.stage(second), await s.why(second), await ended(s)], ['ready', CLOSED, 'ready', CLOSED, [true]])
})

test('a press that one server ends is not started by another that is about to', async () => {
  const { s, id } = await freedNotStarted()
  const other = await s.secondServer()
  other.mayBuild(s.person, false)
  await whenItStarts(s, id, other.look, s.look)
  assert.deepEqual([await s.stage(id), (await s.orderOf(id)).data.attempts, await s.why(id), await ended(s)], ['ready', 0, CLOSED, [true]])
})

test('a server looks at the open presses as soon as it starts', async t => {
  const { s, id } = await freedNotStarted()
  const stopped = new AbortController()
  t.after(() => stopped.abort())
  const at = Date.now()
  await setup(undefined, { database: s.platform.database, every: intervals(stopped.signal, s.platform.log) })
  while (!(await ended(s))[0]) {
    assert.ok(Date.now() - at < 5000, 'no look within five seconds')
    await new Promise(resolve => setTimeout(resolve, 20))
  }
  assert.deepEqual(await s.why(id), CLOSED)
})

test('an order can leave the line, and stop all empties it, while the account may not build', async () => {
  const s = await setupPresses()
  const [leaves, stays] = [await s.add([s.id]), await s.add([s.id])]
  await s.pressAll([leaves, stays])
  s.mayBuild(s.person, false)
  assert.equal((await s.post(`/factory/work-orders/${leaves}/leave-line`)).status, 200)
  const { status, body } = await s.post<{ removed: string[] }>('/factory/projects/portal/stop-all')
  assert.deepEqual([status, body.removed, await s.why(leaves), await s.why(stays)], [200, [stays], null, null])
})

test('a press that ended while the account may not build stays ended when the merge comes after', async () => {
  const s = await setupPresses()
  const id = await s.add([s.id])
  await s.pressAll([id])
  const delivery = await s.open()
  s.mayBuild(s.person, false)
  await s.look()
  s.mayBuild(s.person, true)
  await s.see(delivery, 'merged')
  assert.deepEqual([await s.stage(id), await s.why(id), await ended(s), await s.desk.claim()], ['ready', CLOSED, [true], []])
})

test('a look at the line reads whether the Factory stayed on, and none of the settings', async () => {
  const { s, id } = await freedNotStarted()
  for (const theme of ['first-colors', 'second-colors', 'third-colors']) assert.equal((await saveTheme(s, theme))?.status, 'applied')
  const { db } = s.platform
  const { query, tx } = db
  const read: unknown[][] = []
  const seen = (run: typeof query) => (async (sql: string, params?: unknown[]) => {
    const result = await run(sql, params)
    read.push(result.rows)
    return result
  }) as typeof query
  db.query = seen(query.bind(db))
  db.tx = run => tx.call(db, inner => run({ ...inner, query: seen(inner.query.bind(inner)) })) as ReturnType<typeof run>
  try {
    await s.look()
  } finally {
    Object.assign(db, { query, tx })
  }
  assert.equal(await s.stage(id), 'queued')
  assert.doesNotMatch(JSON.stringify(read), /-colors/)
})

test('one look at the history of the settings answers for every open press', async () => {
  const s = await setupPresses()
  const orders: string[] = []
  for (let i = 0; i < 4; i++) orders.push(await s.add([s.id]))
  for (const [i, id] of orders.entries()) {
    if (i === 2) await s.turn(s.person, false)
    await s.turn(s.person, true)
    await s.pressAll([id])
  }
  const { db } = s.platform
  const { tx } = db
  let walks = 0
  db.tx = run => tx.call(db, inner => run({ ...inner, query: ((sql: string, params?: unknown[]) => {
    if (sql.includes('with recursive walk')) walks++
    return inner.query(sql, params)
  }) as typeof inner.query })) as ReturnType<typeof run>
  try {
    await s.look()
  } finally {
    db.tx = tx
  }
  assert.deepEqual([walks, (await ended(s)).filter(Boolean).length], [1, 2])
  assert.deepEqual((await Promise.all(orders.map(s.why))).map(why => why?.kind), ['refused', 'refused', 'merge', 'merge'])
})

test('a press that knows a later change of the settings than the one that is kept ends, because nobody can say the Factory stayed on', async () => {
  const s = await setupPresses()
  const id = await s.add([s.id])
  await s.pressAll([id])
  await s.platform.db.query('update factory_presses set switch_rev = switch_rev + 1000 where account_id = $1', [s.person.accountId])
  await s.look()
  assert.deepEqual([await ended(s), (await s.why(id))?.kind], [[true], 'refused'])
})

test('an account whose line can’t be read now keeps no other account waiting', async () => {
  const s = await setupPresses()
  const other = await s.someone('binh@example.com', 'site')
  const [first, second] = [s.person.accountId, other.accountId].toSorted()
  assert.ok(first && second)
  const { db } = s.platform
  for (const accountId of [first, second]) await db.query(`insert into factory_presses (account_id, id, project, who, orders, waiting, created_at) values ($1, 'prs_open', 'portal', $1, '[]', '[]', $2)`, [accountId, s.platform.clock.now()])
  const { query } = db
  db.query = ((sql: string, params?: unknown[]) => sql.includes('waiting') && params?.[0] === first ? Promise.reject(new Error('not now')) : query.call(db, sql, params)) as typeof query
  try {
    await s.look()
  } finally {
    db.query = query
  }
  const open = async () => (await db.query<{ account_id: string }>('select account_id from factory_presses where ended_at is null')).rows.map(row => row.account_id)
  assert.deepEqual(await open(), [first])
  await s.look()
  assert.deepEqual(await open(), [])
})

test('a repeated press starts one build, in a conversation of its own', async () => {
  const s = await setupPresses()
  const id = await s.add()
  const requestId = `attempt:${id}:1`
  const chat = await s.runs.start(s.person.accountId, { startedBy: s.person.accountId, sessionId: 'chat', requestId, message: 'Plan tomorrow', agent: 'claude', machineId: s.desk.machineId })
  await s.stop(chat.id)
  const press = () => s.pressAll([id], { requestId: 'press-again' })
  const first = await press()
  assert.deepEqual(first.body.press.started, [id])
  assert.deepEqual((await press()).body, first.body)
  const attempt = await s.attemptOf(id)
  assert.ok(attempt)
  assert.notEqual(attempt.run, chat.id)
  assert.equal((await s.orderOf(id)).data.attempts, 1)
  const jobs = await s.desk.claim()
  assert.deepEqual(jobs.map(job => [job.id, orderIn(job)]), [[attempt.run, id]])
  assert.equal((await s.runs.get(s.person.accountId, chat.id))?.requestId, requestId)
  assert.equal((await s.post('/runs', { sessionId: 'notes', requestId: requestId + '/build', message: 'Notes' })).status, 400)
})

test('the Owner’s existing Factory work goes on outside the private team', async () => {
  const s = await setupPresses()
  const { accountId } = s.person
  const member = await factoryMember(s)
  const team = (mutationId: string, members: string[]) => s.sync(s.person, {
    mutationId, collection: 'teams', id: 'studio', op: 'patch', data: { access: 'private', members },
  })
  assert.equal((await team('private', [accountId, member]))?.status, 'applied')
  assert.equal((await s.limit(8))?.status, 'applied')
  const compared = await s.review(2)
  const pull = await s.open()
  const waiting = await s.add([s.id])
  assert.deepEqual((await s.pressAll([waiting])).body.press.waiting, [waiting])
  const moving = await s.add()
  const laptop = await s.computer(s.person, 'Laptop')
  assert.equal((await s.post(`/factory/work-orders/${moving}/attempts`, { pick: s.pick, anyway: true })).status, 200)
  const run = (await s.desk.claim([], { proxy: { address: '100.64.0.9:47810', name: null } })).find(one => orderIn(one) === moving)
  assert.ok(run)
  assert.equal(await s.desk.report(run, [{ seq: 1, type: 'started' }]), 200)
  const move = await s.post(`/factory/attempts/${moving}:1/move`, { pick: { source: `${laptop.account}/1`, machine: laptop.machineId, model: 'haiku' } })
  assert.equal(move.status, 200, JSON.stringify(move.body))
  assert.equal((await team('member-only', [member]))?.status, 'applied')
  assert.equal((await s.post(`/factory/deliveries/${pull}/refresh`)).status, 404)

  assert.equal(await s.desk.report(run, [{ seq: 2, type: 'stopped' }]), 200)
  const finished = await s.request(`/api/runner/runs/${run.id}/unfinished`, {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${s.desk.token}` }, body: JSON.stringify({ leaseToken: run.leaseToken, why: 'nothing' }),
  })
  assert.equal(finished.status, 200)
  await s.platform.outbox.drain()
  const next = (await laptop.claim()).find(one => orderIn(one) === moving)

  s.platform.clock.advance(31 * 60_000)
  const first = await s.desk.claim()
  await s.askGitHub()
  const jobs = [...first, ...await s.desk.claim()]
  const comparison = jobs.find(({ work }) => work?.action === 'compare')?.work

  const [changed] = await s.records.mutate(accountId, 'server:factory', [{ mutationId: 'factory:unblocked', collection: 'workOrders', id: waiting, op: 'patch', data: { blockedBy: [] } }])
  assert.equal(changed?.status, 'applied')
  await s.minuteLater()
  await s.look()

  const pressed = (await s.records.get(accountId, 'workOrders', waiting))?.data
  assert.deepEqual({
    moveStarted: next?.work?.attempt === 2,
    pullChecked: jobs.some(({ work }) => work?.action === 'deliver' && work.order === s.id && work.quiet && work.pullRequest === 7),
    buildsCompared: comparison?.action === 'compare' && compared.every(id => comparison.results.some(result => result.order === id)),
    pressStarted: pressed?.attempts === 1,
  }, { moveStarted: true, pullChecked: true, buildsCompared: true, pressStarted: true }, JSON.stringify(pressed?.line))
})

test('merging outside the default branch keeps dependent work waiting', async () => {
  const s = await setupPresses()
  const id = await s.add([s.id])
  await s.pressAll([id])
  await s.deliverAs('release', { state: 'merged', target: 'release', otherBranch: true })
  await s.look()
  assert.deepEqual([await s.stage(id), await s.why(id)], ['ready', { kind: 'not_merged', order: s.id, target: 'release' }])
  assert.match(messageOf(await start(s, id)) ?? '', /merged into release/)
})

test('an accepted result that is not on GitHub can’t be seen merged, and the line says so until the person builds anyway', async () => {
  const s = await setupPresses()
  const local = 'git.example.com/kestrel/tool'
  const added = { repos: [...REPOS, { ...REPOS[0]!, key: local, name: 'tool', host: 'other' }] }
  await s.desk.claim([], added)
  const blocker = await s.add([], { repository: local })
  await s.pressAll([blocker])
  const [run] = await s.desk.claim([], added)
  assert.ok(run)
  const waits = await s.add([blocker], { repository: local })
  await s.pressAll([waits])
  assert.deepEqual(await s.why(waits), mergeOf(blocker))
  assert.equal(await s.desk.report(run, [{ seq: 1, type: 'done', text: 'Done.', evidence: evidence({ repository: local, branch: 'legan/wo-2-attempt-1' }) }]), 200)
  assert.equal((await s.decide(blocker, { decision: 'accepted', note: '', acceptUnproved: true })).status, 200)
  await s.look()
  assert.deepEqual([await s.stage(waits), await s.why(waits)], ['ready', { kind: 'unseen', orders: [blocker] }])
  const both = await s.add([blocker, s.id], { repository: local })
  await s.pressAll([both], { anyway: true })
  assert.deepEqual(await s.why(both), mergeOf(blocker, s.id))
  await s.desk.claim([], added)
  assert.equal(messageOf(await start(s, waits)), 'Legan can’t see whether WO-2 was merged.')
  assert.equal((await start(s, waits, { anyway: true })).status, 200)
})
