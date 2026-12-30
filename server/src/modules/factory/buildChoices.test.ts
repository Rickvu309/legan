import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SourceAnswer } from '../../../../shared/index.ts'
import { sessionOfOrder } from './attempts.ts'
import { setupPresses } from './testing/presses.ts'
import { giveDeskTo, saidBy, somebodyElse } from './testing/twoPeople.ts'

type Choice = 'source' | 'agent' | 'no pick' | 'previous build' | 'named computer'

async function answers(choice: Choice, own: boolean, removed: boolean) {
  const s = await setupPresses()
  const orders = choice === 'previous build' ? await s.review(3) : [await s.add(), await s.add(), await s.add()]
  if (choice === 'previous build') for (const order of orders) assert.equal((await s.decide(order)).status, 200)
  const [id, ...pair] = orders
  assert.ok(id)
  const laptop = own ? await s.computer(s.person, 'Laptop') : null
  if (removed) await s.settle(s.machines.revoke(s.person.accountId, s.desk.machineId))
  else await giveDeskTo(s, somebodyElse())
  const pick = choice === 'source' ? { source: s.pick.source } : choice === 'agent' ? { agent: 'claude' } : choice === 'named computer' ? s.pick : undefined
  const preview = async (kind: 'build' | 'test') => {
    const { status, body } = await s.post<SourceAnswer>('/runs/resolve', { kind, pick, repository: s.REPO, sessionId: sessionOfOrder(id) })
    assert.equal(status, 200)
    const { chosen, refused, waiting } = body
    if (chosen?.machine) assert.equal(chosen.machine, laptop?.machineId)
    return { status, reason: refused?.reason ?? chosen?.reason, text: refused?.text ?? waiting?.text, label: chosen?.label }
  }
  const build = await preview('build')
  const agentTest = await preview('test')
  const attempt = saidBy(await s.post<object>(`/factory/work-orders/${id}/attempts`, { pick }))
  const { status, body: { press } } = await s.pressAll(pair, { pick })
  assert.equal(status, 200)
  assert.equal(press.started.length + press.refused.length, 2)
  return { build, agentTest, attempt, status, started: press.started.length, refused: press.refused.map(({ reason, text }) => ({ reason, text })) }
}

for (const own of [true, false]) for (const choice of ['source', 'agent', 'no pick', 'previous build', 'named computer'] as const) {
  test(`an attempt, a press of two and the previews treat another person’s computer as removed with ${choice} and ${own ? 'a computer of their own' : 'no other computer'}`, async () => {
    assert.deepEqual(await answers(choice, own, false), await answers(choice, own, true))
  })
}

test('a chat preview keeps the refusal for another person’s source', async () => {
  const s = await setupPresses()
  await giveDeskTo(s, somebodyElse())
  const { body } = await s.post<SourceAnswer>('/runs/resolve', { kind: 'chat', pick: s.pick })
  assert.equal(body.refused?.reason, 'not_your_source')
})

const source = 'claude/hub/guest_anna'

async function throughHub(setting: boolean, refused: boolean, removed: boolean) {
  const accounts = new Set<string>()
  const s = await setupPresses({ hub: { mode: 'list', accounts } })
  const { accountId } = s.person
  accounts.add(accountId)
  const beat = (state = 'answers') => s.desk.claim([], { hub: { rev: null, state: null, uses: { mark: 'guest_anna', name: 'Mira', state, forms: [{ form: 'anthropic', kind: 'key' }] } } })
  await beat()
  const id = await s.add()
  const pair = [await s.add(), await s.add()]
  if (setting) {
    const routes = { build: { agent: 'claude' as const, source, model: null } }
    await s.records.mutate(accountId, 'browser', [{ mutationId: 'setting', op: 'put', collection: 'settings', id: 'computer', data: { agent: 'claude', models: {}, routes } }])
  } else {
    for (const order of [id, ...pair]) {
      assert.deepEqual((await s.pressAll([order], { pick: { source, machine: s.desk.machineId } })).body.press.started, [order])
      const [run] = await beat()
      assert.ok(run)
      assert.equal(run.hub?.name, 'Mira')
      assert.equal(await s.done(run), 200)
      assert.equal((await s.decide(order)).status, 200)
    }
  }
  const laptop = await s.computer(s.person, 'Laptop')
  if (refused) await beat('refused')
  if (removed) await s.settle(s.machines.revoke(accountId, s.desk.machineId))
  else await giveDeskTo(s, somebodyElse())
  const sessionId = sessionOfOrder(id)
  const ask = { sessionId, repository: s.REPO }
  const resolve = (kind: 'build' | 'test' | 'chat', extra: object = {}) => s.runs.resolve(accountId, { ...ask, kind, ...extra }, { person: accountId })
  const preview = (answer: SourceAnswer) => {
    if (answer.chosen?.machine) assert.equal(answer.chosen.machine, laptop.machineId)
    return [answer.chosen?.reason, answer.chosen?.label, answer.refused?.reason, answer.refused?.text, answer.waiting?.text]
  }
  const check = async () => {
    const { status, body } = await s.post<SourceAnswer>('/runs/resolve', { kind: 'build', ...ask })
    assert.equal(status, 200)
    const build = preview(body)
    const agentTest = preview(await resolve('test'))
    const attempt = saidBy(await s.post<object>(`/factory/work-orders/${id}/attempts`))
    const { status: pressed, body: { press } } = await s.pressAll(pair, { pick: undefined })
    return { build, agentTest, attempt, pressed, started: press.started.length, refused: press.refused.map(({ reason, text }) => ({ reason, text })) }
  }
  return { check, resolve, machine: laptop.machineId }
}

for (const setting of [false, true]) test(`a hub named by ${setting ? 'the build setting' : 'an earlier build'} counts for the starter’s computers`, async () => {
  const theirs = await (await throughHub(setting, false, false)).check()
  const gone = await (await throughHub(setting, false, true)).check()
  assert.equal(gone.attempt.status, 200)
  assert.equal(gone.started, 2)
  assert.deepEqual(theirs, gone)
})

const messages = async (removed: boolean) => {
  const { resolve, machine } = await throughHub(false, true, removed)
  const waiting = await resolve('build', { machine })
  const refusal = await resolve('build', { machine, pick: { agent: 'claude' } })
  assert.ok(waiting.waiting)
  assert.ok(refusal.refused)
  return [waiting.waiting.text, refusal.refused.text]
}

test('a hub that refused another person’s computer stays unnamed in waiting and refusal messages', async () => {
  const theirs = await messages(false)
  assert.deepEqual(theirs, await messages(true))
  assert.doesNotMatch(theirs.join(' '), /Mira|guest_anna/)
})

test('a chat uses the starter’s hub names in the preview', async () => {
  const theirs = await throughHub(false, true, false)
  const gone = await throughHub(false, true, true)
  assert.deepEqual((await theirs.resolve('chat')).waiting, (await gone.resolve('chat')).waiting)
})
