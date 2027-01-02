import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { HttpError } from '../../platform/index.ts'
import type { ChatGuard, FromLine } from './presses.ts'
import { setupConnection } from './testing/connection.ts'

async function waiting(t: TestContext) {
  const s = await setupConnection(t)
  const askedBy = await s.chat('chat')
  const [ofChat, ofPage] = [await s.add([s.id]), await s.add([s.id])]
  const { press } = await s.builds.startMany({ ...s.page, askedBy }, { requestId: 'chat', project: 'portal', orders: [ofChat], pick: s.pick })
  await s.builds.startMany(s.page, { requestId: 'page', project: 'portal', orders: [ofPage], pick: s.pick })
  const delivery = await s.open()
  const later = async () => {
    s.platform.clock.advance(60_000)
    await s.desk.claim([])
    await s.look()
  }
  const attempts = async () => [(await s.orderOf(ofChat)).data.attempts, (await s.orderOf(ofPage)).data.attempts]
  const ends = async () => (await s.events()).map(({ workOrder, state, reason, isFinal }) => [workOrder, state, reason, isFinal])
  return { ...s, ofChat, ofPage, press, later, attempts, ends, merge: () => s.see(delivery, 'merged') }
}

test('an order of a chat stays in line while nobody is there to ask for it, and an order of the page starts', async t => {
  const s = await waiting(t)
  await s.merge()
  await s.later()
  assert.deepEqual(await s.attempts(), [0, 1])
  assert.ok((await s.orderOf(s.ofChat)).data.line)
  const asked: FromLine[] = []
  s.builds.fromLine(async (_tx, start) => {
    asked.push(start)
    return null
  })
  await s.later()
  assert.deepEqual(await s.attempts(), [1, 1])
  const [{ pick, ...start }, ...others] = asked as [FromLine, ...FromLine[]]
  assert.deepEqual([start.workspace, start.person, start.order, start.press, others], [s.accountId, s.accountId, s.ofChat, s.press.id, []])
  assert.ok(pick.source, 'the AI is the one that was kept')
})

for (const [what, fails, told] of [
  ['a fault', () => new Error('The database is away.'), []],
  ['a no for now', () => new HttpError(409, 'plan_limit', 'Codex is at its plan limit.'), ['plan_limit']],
] as [string, () => Error, string[]][]) test(`an order of a chat stays in line after ${what}, and starts at a later try`, async t => {
  const s = await waiting(t)
  let error: Error | null = fails()
  const guard: ChatGuard = async () => {
    if (error) throw error
    return null
  }
  s.builds.fromLine(guard)
  await s.merge()
  await s.later()
  assert.deepEqual(await s.attempts(), [0, 1])
  assert.ok((await s.orderOf(s.ofChat)).data.line)
  assert.deepEqual(await s.ends(), told.map(reason => [s.ofChat, 'refused', reason, false]))
  error = null
  await s.later()
  assert.deepEqual(await s.attempts(), [1, 1])
})

test('a no to an order of a chat takes it out of the line for good, and is told once', async t => {
  const s = await waiting(t)
  const why = { reason: 'costs', text: 'This was not built. Press Build to build it.' }
  s.builds.fromLine(async () => why)
  await s.merge()
  await s.later()
  await s.later()
  assert.deepEqual(await s.attempts(), [0, 1])
  const { line, lineEnded } = (await s.orderOf(s.ofChat)).data
  assert.deepEqual([line ?? null, lineEnded], [null, { kind: 'refused', ...why }])
  assert.deepEqual(await s.ends(), [[s.ofChat, 'refused', 'costs', true]])
})

test('an order of a chat that is to wait stays in line as it was, and its chat hears nothing', async t => {
  const s = await waiting(t)
  s.builds.fromLine(async () => 'waits')
  const before = (await s.orderOf(s.ofChat)).data.line
  await s.merge()
  await s.later()
  assert.deepEqual(await s.attempts(), [0, 1])
  assert.deepEqual([(await s.orderOf(s.ofChat)).data.line, await s.ends()], [before, []])
})
