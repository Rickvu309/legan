import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import type { AgentSession, RunState, WaitingItem } from '../../../../shared/index.ts'
import { update } from '../../lib/store.ts'
import { letGo, type LetGo } from './letGo.ts'

const CHAT = 'chat-let-go'
const AT = '2027-01-01T09:00:00.000Z'
const handed: WaitingItem = { id: 'wait-1', requestId: 'req-1', at: AT, state: 'handed', run: 'run-1', leaving: true }

const show = (state: RunState, line: WaitingItem[] = [handed]) =>
  update({ agentSessions: [{ id: CHAT, runs: [{ id: 'run-1', state, startedAt: AT, agent: 'claude' }], activities: [], line } as unknown as AgentSession] })

function start(t: TestContext, state: RunState, online = () => true) {
  t.after(() => update({ agentSessions: [] }))
  t.mock.timers.enable({ apis: ['setInterval'] })
  show(state)
  const said: LetGo[] = []
  void letGo(CHAT, 'req-1', online).then(answer => said.push(answer))
  const pass = async (seconds: number) => {
    for (let i = 0; i < seconds; i++) t.mock.timers.tick(1000)
    await Promise.resolve()
    return said
  }
  return pass
}

test('a message is awaited for as long as its work goes on, and the answer is where it went', async t => {
  const pass = start(t, 'running')
  assert.deepEqual(await pass(600), [])
  show('running', [])
  assert.deepEqual(await pass(0), [{ item: undefined }])
})

test('a computer that is lost, work that has ended and a page without a connection end the wait', async t => {
  for (const [state, online, stuck] of [['lost', true, 'lost'], ['done', true, 'ended'], ['running', false, 'unreachable']] as const) {
    await t.test(stuck, async one => {
      const pass = start(one, state, () => online)
      assert.deepEqual(await pass(2), [])
      assert.deepEqual(await pass(1), [{ stuck }])
    })
  }
})

test('a short break does not end the wait', async t => {
  let isOnline = false
  const pass = start(t, 'running', () => isOnline)
  await pass(2)
  isOnline = true
  await pass(1)
  isOnline = false
  assert.deepEqual(await pass(2), [])
  show('done', [{ ...handed, state: 'unclear' }])
  assert.deepEqual((await pass(0)).map(({ item }) => item?.state), ['unclear'])
})
