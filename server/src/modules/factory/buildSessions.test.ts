import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import { newId } from '../../platform/index.ts'
import { fixtureMember, membersFor } from '../identity/testing/members.ts'
import { REPO, setupBuilds } from './testing/builds.ts'

type Bench = Awaited<ReturnType<typeof setupBuilds>>

async function conversation(s: Bench, other: boolean, state: 'queued' | 'running' | 'done' | 'waiting_input', sessionId = `wo-${s.id}`) {
  const { accountId } = s.person
  const startedBy = other ? newId('acct') : accountId
  if (other) {
    await membersFor(s.platform.db, accountId).allowSeveral()
    await fixtureMember(s.platform.db, accountId, startedBy)
  }
  const on = other ? await s.computer(s.person, 'Laptop', undefined, startedBy) : s.desk
  const run = await s.runs.start(accountId, { sessionId, requestId: 'conversation', message: 'Plan tomorrow', startedBy, machineId: on.machineId, agent: 'claude' })
  if (state !== 'queued') {
    const [spec] = await on.claim()
    assert.ok(spec && spec.id === run.id)
    const event = state === 'running' ? { type: 'started' } : state === 'done' ? { type: 'done', text: 'Ready.' } : { type: 'question', text: 'Which time zone?' }
    assert.equal(await on.report(spec, [{ seq: 1, ...event }]), 200)
  }
  const assertState = async () => assert.equal((await s.runs.get(accountId, run.id))?.state, state)
  const check = async () => {
    await assertState()
    if (state === 'waiting_input') {
      const next = await s.runs.answer(accountId, run.id, { startedBy, text: 'UTC' })
      assert.equal(next.sessionId, sessionId)
    }
  }
  await assertState()
  return { sessionId, check }
}

for (const router of [true, false]) {
  for (const other of [false, true]) {
    const who = `${router ? 'the rule on' : 'ROUTER=off'}, ${other ? 'another person' : 'the same person'}`
    for (const state of ['waiting_input', 'queued', 'running', 'done'] as const) {
      test(`${who}: a build has a conversation of its own, also beside a ${state} one`, async () => {
        const s = await setupBuilds({}, { router })
        const chat = await conversation(s, other, state)
        const result = await s.press('first')
        assert.equal(result.status, 200)
        const attempt = await s.attempt(1)
        assert.notEqual(attempt.session, chat.sessionId)
        assert.equal(attempt.state, 'queued')
        if (state === 'waiting_input') {
          const [build] = await s.desk.claim()
          assert.equal(build?.id, attempt.run)
        }
        await chat.check()
      })
    }

    test(`${who}: a press keeps each build in its own conversation`, async () => {
      const s = await setupBuilds({}, { router })
      const id = newId('wor')
      const chat = await conversation(s, other, 'waiting_input', `wo-${id}`)
      const data = { ...await s.order(), id, key: 'WO-2' }
      await s.records.mutate(s.person.accountId, 'server:factory', [{ mutationId: 'factory:second', collection: 'workOrders', id, op: 'put', data }])
      const pick = { source: `${s.desk.account}/1`, machine: s.desk.machineId, model: 'haiku' }
      const result = await s.call<{ press: { started: string[] } }>(s.person, 'POST', '/factory/presses', { requestId: 'both', project: 'portal', orders: [s.id, id], pick })
      assert.deepEqual(result.body.press.started, [s.id, id])
      assert.equal((await s.attempt(1)).session, `wo-${s.id}`)
      const second = (await s.record(s.person, 'workAttempts', `${id}:1`))?.data
      assert.ok(second)
      assert.notEqual(second['session'], chat.sessionId)
      await chat.check()
    })

    test(`${who}: a build answer and the next attempt after lost contact keep the build conversation`, async () => {
      const s = await setupBuilds({}, { router })
      const chat = await conversation(s, other, 'done')
      const { session } = (await s.press('first')).body.attempt
      assert.notEqual(session, chat.sessionId)
      const ordinary = await s.call(s.person, 'POST', '/runs', { sessionId: session, requestId: 'ordinary', message: 'Hello', agent: 'claude', machineId: s.desk.machineId })
      assert.equal(ordinary.body.error?.code, 'work_order_run')
      const [build] = await s.desk.claim()
      assert.ok(build)
      await s.desk.asks(build, 'Which files?')
      const answer = await s.call<{ run: { sessionId: string } }>(s.person, 'POST', `/runs/${build.id}/answer`, { requestId: 'answer', text: 'All' })
      assert.equal(answer.body.run.sessionId, session)
      const [again] = await s.desk.claim()
      assert.ok(again)
      await s.desk.report(again, [{ seq: 1, type: 'started' }])
      await s.lose()
      assert.equal((await s.attempt(1)).state, 'lost')
      await s.desk.claim([again.id])
      assert.equal((await s.press('second')).body.attempt.session, session)
      await chat.check()
    })
  }
}

test('a check leaves an ordinary question for its starter to answer', async () => {
  const s = await setupBuilds()
  const machine = s.desk.machineId
  const id = `try-${createHash('sha256').update(JSON.stringify([machine, REPO])).digest('hex').slice(0, 24)}`
  const chat = await conversation(s, false, 'waiting_input', id)
  const result = await s.call(s.person, 'POST', '/factory/checks', { requestId: 'check', machine, repository: REPO })
  assert.deepEqual([result.status, result.body.error?.code], [409, 'session_busy'])
  assert.equal(await s.record(s.person, 'checkTries', id), undefined)
  await chat.check()
})

test('a build question takes an answer of its own', async () => {
  const s = await setupBuilds()
  await conversation(s, false, 'done', 'chat')
  await s.press('first')
  const [build] = await s.desk.claim()
  assert.ok(build)
  await s.desk.report(build, [{ seq: 1, type: 'question', text: 'Which files?' }])
  const answer = (requestId: string) => s.call<{ run: { id: string } }>(s.person, 'POST', `/runs/${build.id}/answer`, { requestId, text: 'All' })
  assert.equal((await answer('conversation')).status, 404)
  const sent = await answer('req-own')
  assert.equal(sent.status, 200)
  assert.equal((await answer('req-own')).body.run.id, sent.body.run.id)
})
