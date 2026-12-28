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
