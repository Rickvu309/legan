import assert from 'node:assert/strict'
import { test } from 'node:test'
import { newId, type AccountId } from '../../platform/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { markRun, runsByStarter } from '../runs/testing/chosen.ts'
import { createOrderPresses } from './presses.ts'
import { evidence, REPO, setupBuilds } from './testing/builds.ts'
import { factoryMember } from './testing/twoPeople.ts'
import { BODY, CRITERIA } from './testing/bench.ts'

type Bench = Awaited<ReturnType<typeof setupBuilds>>
type Desk = Bench['desk']
const claim = async (desk: Desk) => {
  const [run] = await desk.claim()
  assert.ok(run)
  return run
}

const again = async (legacy: boolean, routing: boolean) => {
  const s = await setupBuilds({}, { router: routing })
  await s.press('first')
  const first = await claim(s.desk)
  await s.desk.report(first, [{ seq: 1, type: 'question', text: 'When?' }])
  await s.settle(s.runs.stop(s.person.accountId, first.id))
  if (legacy) await markRun(s.platform.db, first.id, { startedBy: null })
  const second = (await s.press('second', { answer: 'Tomorrow' })).body.attempt
  const run = await claim(s.desk)
  assert.equal((await s.runs.get(s.person.accountId, run.id))?.requestId, `attempt:${s.id}:2`)
  assert.equal(second.session, `wo-${s.id}`)
  return run.prompt
}

async function people(router: boolean) {
  const s = await setupBuilds({}, { router })
  const { accountId } = s.person
  const person = await factoryMember(s)
  const laptop = await s.computer(s.person, 'Laptop', undefined, person)
  const { starts, store, platform } = s.parts
  const pick = { source: `${laptop.account}/1`, machine: laptop.machineId, model: 'haiku' }
  const build = async (answer?: string) => {
    const prepared = await starts.prepare(accountId, s.id)
    return s.settle(store.once(accountId, newId('req'), tx => starts.start(tx, accountId, person, s.id, { pick, answer }, prepared)))
  }
  const stop = async (desk: Desk, run: RunSpec) => {
    await s.settle(s.runs.stop(accountId, run.id))
    await desk.report(run, [{ seq: 1, type: 'stopped' }])
  }
  const add = async (blockedBy: string[] = []) => {
    const made = await s.call<{ workOrder: { id: string } }>(s.person, 'POST', '/factory/work-orders', { requestId: newId('req'), project: 'portal', blueprint: s.blueprint.id, title: 'Another job', body: BODY, criteria: CRITERIA, repository: REPO, blockedBy })
    const id = made.body.workOrder.id
    assert.equal((await s.call(s.person, 'POST', `/factory/work-orders/${id}/ready`, { requestId: newId('req') })).status, 200)
    return id
  }
  const press = async (orders: string[]) => {
    const lane = createOrderPresses({ ...s.parts, platform: { ...platform, every: () => {}, outbox: { ...platform.outbox, atMost: () => {}, on: () => {} } } })
    const input = { project: 'portal', orders, pick, requestId: newId('req') }
    const prepared = await lane.prepareAll(accountId, input)
    return s.settle(store.once(accountId, input.requestId, tx => lane.press(tx, accountId, person, input, pick, prepared)))
  }
  const owner = async (id: string, starter: AccountId, session: string) => {
    assert.deepEqual((await runsByStarter(s.platform.db, starter)).find(run => run.id === id), { id, session })
  }
  return { ...s, accountId, laptop, build, stop, add, pressAsOther: press, owner, other: person }
}

for (const router of [true, false]) {
  const rule = router ? 'the rule on' : 'ROUTER=off'
  test(`${rule}: each starter’s builds get the answers that starter sent`, async () => {
    const s = await people(router)
    const first = (await s.press('first')).body.attempt
    const run = await claim(s.desk)
    await s.desk.report(run, [{ seq: 1, type: 'question', text: 'First private question?' }])
    await s.settle(s.runs.stop(s.accountId, run.id))
    const second = await s.build('Second private answer')
    assert.notEqual(second.session, first.session)
    assert.deepEqual(second.answers, [{ attempt: 1, question: '', answer: 'Second private answer', withNextBuild: true }])
    const next = await claim(s.laptop)
    await s.owner(next.id, s.other, second.session)
    assert.doesNotMatch(next.prompt, /First private/)
    await s.stop(s.laptop, next)
    const third = (await s.press('third')).body.attempt
    assert.equal(third.session, first.session)
    const own = await claim(s.desk)
    assert.doesNotMatch(own.prompt, /Second private/)
    assert.doesNotMatch(JSON.stringify(await s.record(s.person, 'agentSessions', first.session)), /Second private/)
    await s.stop(s.desk, own)
    assert.equal((await s.build()).session, second.session)
    assert.match((await claim(s.laptop)).prompt, /Second private answer/)
  })

  test(`${rule}: a review and the order’s report go to both starters while each keeps their earlier answers`, async () => {
    const s = await people(router)
    await s.press('first')
    const run = await claim(s.desk)
    await s.desk.report(run, [{ seq: 1, type: 'question', text: 'First private question?' }])
    await assert.rejects(s.runs.answer(s.accountId, run.id, { startedBy: s.accountId, text: 'Only A', sources: ['private-document'] }), { code: 'build_takes_no_sources' })
    await assert.rejects(s.runs.answer(s.accountId, run.id, { startedBy: s.accountId, text: 'Only A', inputs: [{ fileId: newId('file'), path: 'private-file' }] }), { code: 'build_takes_no_files' })
    await s.settle(s.runs.answer(s.accountId, run.id, { startedBy: s.accountId, text: 'First private answer' }))
    await s.desk.report(await claim(s.desk), [{ seq: 1, type: 'done', text: 'Shared report', evidence: evidence() }])
    await s.inTx(tx => s.orders.record(tx, s.accountId, { review: {
      id: 'review-1', order: s.id, attempt: `${s.id}:1`, n: 1, decision: 'changes_requested', findings: ['defect'], note: 'Shared note', criteria: [{ id: 'c1', verdict: 'unmet', note: 'Shared result' }],
      unproved: [], proposal: null, guidance: null, at: '2026-01-01T00:00:00.000Z', by: 'an',
    } }))
    await s.build()
    const next = await claim(s.laptop)
    assert.doesNotMatch(next.prompt, /First private|private-file|private-document/)
    assert.deepEqual(next.inputs, [])
    for (const text of ['Add the reminder job', 'Shared note', 'Shared result', 'Shared report']) assert.ok(next.prompt.includes(text), text)
    assert.equal((await s.attempt(1)).summary, 'Shared report')
    await s.stop(s.laptop, next)
    await s.press('third')
    const own = await claim(s.desk)
    assert.match(own.prompt, /First private question/)
    assert.match(own.prompt, /First private answer/)
  })

  test(`${rule}: two simultaneous presses keep one build conversation per order for their starter`, async () => {
    const s = await people(router)
    await s.press('first')
    await s.stop(s.desk, await claim(s.desk))
    const second = await s.add()
    const orders = [s.id, second]
    const results = await Promise.all([s.pressAsOther(orders), s.pressAsOther(orders)])
    assert.deepEqual(results.flatMap(one => one.started).toSorted(), [...orders].toSorted())
    const attempt = await s.attempt(2)
    assert.notEqual(attempt.session, `wo-${s.id}`)
    await s.owner(attempt.run, s.other, attempt.session)
    const rows = await runsByStarter(s.platform.db, s.other)
    assert.deepEqual([...new Set(rows.map(row => row.session))].toSorted(), [attempt.session, `wo-${second}`].toSorted())
  })

  test(`${rule}: an order waiting in a press starts for the person who pressed it`, async () => {
    const s = await people(router)
    const id = s.id
    const first = (await s.press('first')).body.attempt
    await s.stop(s.desk, await claim(s.desk))
    const blocker = await s.add()
    const blocked = await s.settle(s.call(s.person, 'POST', `/factory/work-orders/${id}/links`, { requestId: 'block', blockedBy: [blocker] }))
    assert.equal(blocked.status, 200)
    assert.deepEqual((await s.pressAsOther([id])).waiting, [id])
    const linked = await s.settle(s.call(s.person, 'POST', `/factory/work-orders/${id}/links`, { requestId: 'free', blockedBy: [] }))
    assert.equal(linked.status, 200)
    const run = await claim(s.laptop)
    assert.notEqual((await s.attempt(2)).session, first.session)
    await s.owner(run.id, s.other, (await s.attempt(2)).session)
  })

  test(`${rule}: the next build of an order keeps its conversation, request and whole prompt`, async () => {
    assert.equal(await again(true, router), await again(false, router))
  })
}

for (const router of [true, false]) {
  const rule = router ? 'the rule on' : 'ROUTER=off'
  for (const together of [false, true]) {
    const how = together ? 'a press' : 'one order'
    test(`${rule}, ${how}: a build that lost contact ends when a new build of its work order starts`, async () => {
      const s = await people(router)
      const another = together ? await s.add() : null
      await s.press('first')
      const first = await claim(s.desk)
      const proxy = first.work?.action === 'build' && first.work.proxy
      assert.ok(proxy)
      await s.desk.report(first, [{ seq: 1, type: 'started' }])
      const notices: string[] = []
      const notify = s.records.notify
      s.records.notify = (id, origin, write, options) => {
        if (write.notice.run === first.id) notices.push(write.notice.outcome)
        return notify(id, origin, write, options)
      }
      await s.lose()
      assert.equal((await s.attempt(1)).state, 'lost')
      assert.equal(notices.length, 1)
      await s.laptop.claim()
      if (another) assert.deepEqual((await s.pressAsOther([s.id, another])).started, [s.id, another])
      else await s.build()
      const second = await s.attempt(2)
      assert.deepEqual([(await s.order()).latestAttempt, (await s.order()).stage, second.state], [second.id, 'queued', 'queued'])
      assert.equal(await s.desk.report(first, [{ seq: 2, type: 'text', text: 'Back.' }]), 409)
      const ended = await s.attempt(1)
      const sentence = 'This build ended because a new build of this work order started.'
      assert.deepEqual([ended.state, ended.error, notices.length], ['failed', sentence, 1])
      assert.ok(ended.endedAt)
      const chat = await s.record(s.person, 'agentSessions', first.sessionId)
      assert.ok(JSON.stringify(chat?.data).includes(sentence))
      const grant = await s.request('/api/runner/grants/open', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${s.desk.token}` }, body: JSON.stringify({ grant: proxy.grant, address: null }) })
      assert.equal(grant.status, 403)
      assert.equal(((await grant.json()) as { error: { message: string } }).error.message, 'The run has ended in Legan.')
      const stopped = await s.settle(s.call<{ stopped: string[] }>(s.person, 'POST', '/factory/projects/portal/stop-all', { requestId: 'stop' }))
      assert.deepEqual(stopped.body.stopped.toSorted(), (another ? [s.id, another] : [s.id]).toSorted())
      assert.equal((await s.attempt(2)).state, 'stopped')
      assert.deepEqual(await s.desk.claim(), [])
      assert.deepEqual(await s.laptop.claim(), [])
    })

    test(`${rule}, ${how}: a build that waits for an answer stays with its starter`, async () => {
      const s = await people(router)
      await s.press('first')
      const first = await claim(s.desk)
      await s.desk.report(first, [{ seq: 1, type: 'question', text: 'Which day?' }])
      const before = await s.attempt(1)
      if (together) assert.equal((await s.pressAsOther([s.id, await s.add()])).refused[0]?.reason, 'work_order_building')
      else await assert.rejects(s.build(), { code: 'work_order_building' })
      assert.equal((await s.runs.get(s.accountId, first.id))?.state, 'waiting_input')
      assert.deepEqual(await s.attempt(1), before)
      assert.equal((await s.order()).attempts, 1)
    })
  }

  test(`${rule}: an order that two people press is built once`, async () => {
    const s = await people(router)
    const pick = { source: `${s.desk.account}/1`, machine: s.desk.machineId, model: 'haiku' }
    const mine = s.call<{ press: { started: string[] } }>(s.person, 'POST', '/factory/presses', { requestId: 'mine', project: 'portal', orders: [s.id], pick })
    const [a, b] = await Promise.all([mine, s.pressAsOther([s.id])])
    assert.deepEqual([...a.body.press.started, ...b.started], [s.id])
    assert.equal((await s.order()).attempts, 1)
    assert.equal((await s.desk.claim()).length + (await s.laptop.claim()).length, 1)
  })
}

async function back(router: boolean, asks: boolean, together = false) {
  const s = await people(router)
  const otherOrder = together ? await s.add() : null
  await s.press('first')
  const first = await claim(s.desk)
  await s.desk.report(first, [{ seq: 1, type: 'started' }])
  await s.lose()
  const event = asks ? { type: 'question', text: 'Which day?' } : { type: 'text', text: 'Back.' }
  const response = await s.request(`/api/runner/runs/${first.id}/events`, {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${s.desk.token}` },
    body: JSON.stringify({ leaseToken: first.leaseToken, events: [{ seq: 2, ...event }] }),
  })
  assert.equal(response.status, 200)
  await s.laptop.claim()
  assert.equal((await s.runs.get(s.accountId, first.id))?.state, asks ? 'waiting_input' : 'running')
  assert.equal((await s.order()).stage, 'failed')
  assert.equal((await s.attempt(1)).state, 'lost')
  return { s, first, otherOrder }
}

for (const router of [true, false]) {
  const rule = router ? 'the rule on' : 'ROUTER=off'
  for (const together of [false, true]) {
    for (const asks of [false, true]) {
      test(`${rule}, ${together ? 'a press' : 'one order'}: a build that ${asks ? 'asks a question' : 'continues'} after contact returns keeps its place`, async () => {
        const { s, first, otherOrder } = await back(router, asks, together)
        if (otherOrder) {
          const result = await s.pressAsOther([s.id, otherOrder])
          assert.deepEqual(result.refused.map(item => [item.order, item.reason]), [[s.id, 'session_busy']])
          assert.deepEqual(result.started, [otherOrder])
        } else await assert.rejects(s.build(), { code: 'session_busy' })
        assert.equal((await s.order()).attempts, 1)
        assert.equal((await s.runs.get(s.accountId, first.id))?.state, asks ? 'waiting_input' : 'running')
      })
    }
  }

  test(`${rule}: Stop all ends a build when contact returns`, async () => {
    const { s, first } = await back(router, false)
    const result = await s.call(s.person, 'POST', '/factory/projects/portal/stop-all', { requestId: 'stop' })
    assert.equal(result.status, 200)
    assert.equal((await s.runs.get(s.accountId, first.id))?.state, 'stopping')
    await assert.rejects(s.build(), { code: 'session_busy' })
    assert.equal(await s.desk.report(first, [{ seq: 3, type: 'stopped' }]), 200)
    assert.equal(await s.desk.report(first, [{ seq: 4, type: 'text', text: 'Back again.' }]), 409)
    assert.equal((await s.attempt(1)).state, 'stopped')
    assert.equal((await s.order()).attempts, 1)
    assert.deepEqual(await s.desk.claim(), [])
    assert.deepEqual(await s.laptop.claim(), [])
  })
}
