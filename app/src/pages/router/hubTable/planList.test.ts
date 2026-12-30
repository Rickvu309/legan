import assert from 'node:assert/strict'
import test from 'node:test'
import type { HubPlan } from '../../../../../shared/index.ts'
import { hubCalls } from '../hubCalls.ts'
import { startWith } from './planAsking.ts'
import { planList } from './planList.ts'

const minute = (n: number) => new Date(Date.UTC(2026, 11, 30, 10, n)).toISOString()
const planned = (machines: readonly string[], at = 0, left: readonly string[] = [], id = 'plan'): HubPlan => ({
  id, hub: { machine: 'desktop', state: 'on', reason: null }, askedAt: minute(at), endsAt: minute(59),
  computers: [...machines.map(machine => ({ machine, state: 'joining' as const, reason: null })), ...left.map(machine => ({ machine, state: 'left_out' as const, reason: 'removed' as const }))],
})

function server() {
  const asked: { computers: string[]; leftOut: string[]; answer: (plan: HubPlan | null) => void; fail: (error: Error) => void }[] = []
  const list = planList((hub, computers, leftOut) => {
    assert.equal(hub, 'desktop')
    return new Promise((answer, fail) => { asked.push({ computers, leftOut, answer, fail }) })
  })
  return { asked, list, sent: () => asked.map(({ computers, leftOut }) => [computers, leftOut]) }
}
const turn = () => new Promise(resolve => setTimeout(resolve))

test('two presses at once are one call with both computers', async () => {
  const { asked, list, sent } = server()
  const drawn = planned(['studio'], 0, ['laptop', 'mini'])
  const both = [list.change(drawn, 'laptop', true), list.change(drawn, 'mini', true)]
  await turn()
  assert.deepEqual(sent(), [[['studio', 'laptop', 'mini'], []]])
  asked[0]!.answer(planned(['studio', 'laptop', 'mini'], 1))
  await Promise.all(both)
})

test('a press during a call waits for it and keeps what the call changed, also when the page still draws the old plan', async () => {
  const { asked, list, sent } = server()
  const drawn = planned(['studio', 'mini'], 0, ['laptop'])
  const first = list.change(drawn, 'laptop', true)
  await turn()
  const second = list.change(drawn, 'mini', false)
  await turn()
  assert.equal(asked.length, 1)
  asked[0]!.answer(planned(['studio', 'mini', 'laptop'], 1))
  await first
  await turn()
  assert.deepEqual(sent()[1], [['studio', 'laptop'], ['mini']])
  asked[1]!.answer(planned(['studio', 'laptop'], 2, ['mini']))
  await second
})

test('the last word about a computer counts', async () => {
  const { list, sent } = server()
  const drawn = planned(['studio'], 0, ['laptop'])
  void list.change(drawn, 'laptop', true)
  void list.change(drawn, 'laptop', false)
  await turn()
  assert.deepEqual(sent(), [[['studio'], ['laptop']]])
})

test('a call that failed fails its own presses only', async () => {
  const { asked, list, sent } = server()
  const drawn = planned(['studio'], 0, ['laptop', 'mini'])
  const first = assert.rejects(list.change(drawn, 'laptop', true), /away/)
  await turn()
  const second = list.change(drawn, 'mini', true)
  asked[0]!.fail(new Error('away'))
  await first
  await turn()
  assert.deepEqual(sent()[1], [['studio', 'mini'], []])
  asked[1]!.answer(planned(['studio', 'mini'], 1))
  await second
})

test('a newer plan and another one are believed over the last answer, and the end of a plan keeps its list', async () => {
  const { asked, list, sent } = server()
  const say = async (drawn: HubPlan, machine: string, answer: HubPlan | null) => {
    const pressed = list.change(drawn, machine, true)
    await turn()
    asked.at(-1)!.answer(answer)
    await pressed
    return sent().at(-1)![0]
  }
  assert.deepEqual(await say(planned(['studio']), 'laptop', planned(['studio', 'laptop'], 1)), ['studio', 'laptop'])
  assert.deepEqual(await say(planned(['mini'], 2), 'laptop', null), ['mini', 'laptop'])
  assert.deepEqual(await say(planned(['mini'], 2), 'studio', planned(['mini', 'laptop', 'studio'], 3)), ['mini', 'laptop', 'studio'])
  assert.deepEqual(await say(planned(['mini'], 0, [], 'next'), 'laptop', null), ['mini', 'laptop'])
})

test('starting with a hub that is off turns it on, and any other hub is only named', async () => {
  const before = { ...hubCalls }
  const asked: unknown[] = []
  try {
    for (const state of ['off', 'on', 'turning_on'] as const) {
      Object.assign(hubCalls, {
        plan: async (hub: string, computers: string[], leftOut: string[]) => {
          asked.push([hub, computers, leftOut])
          return { ...planned(['laptop']), hub: { machine: 'desktop', state, reason: null } }
        },
        planAgain: async (id: string, machine: string) => { asked.push([id, machine]) },
      })
      await startWith('desktop', { computers: ['laptop'], leftOut: ['mini'] })
    }
  } finally {
    Object.assign(hubCalls, before)
  }
  const named = ['desktop', ['laptop'], ['mini']]
  assert.deepEqual(asked, [named, ['plan', 'desktop'], named, named])
})
