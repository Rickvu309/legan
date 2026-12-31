import assert from 'node:assert/strict'
import test from 'node:test'
import type { HubPlan } from '../../../../../shared/index.ts'
import { hubCalls } from '../hubCalls.ts'
import { getState, startStore, update } from '../../../lib/store.ts'
import { ApiError } from '../../../lib/remote/index.ts'
import { addTo, askedText, leaveOut, startWith } from './planAsking.ts'
import { planList } from './planList.ts'

const minute = (n: number) => new Date(Date.UTC(2026, 11, 30, 10, n)).toISOString()
const planned = (machines: readonly string[], at = 0, left: readonly string[] = [], id = 'plan'): HubPlan => ({
  id, hub: { machine: 'desktop', state: 'on', reason: null }, press: at, askedAt: minute(at), endsAt: minute(59),
  computers: [...machines.map(machine => ({ machine, state: 'joining' as const, reason: null })), ...left.map(machine => ({ machine, state: 'left_out' as const, reason: 'removed' as const }))],
})

type Asked = { plan: string; computers: string[]; leftOut: string[]; answer: (plan: HubPlan | null) => void; fail: (error: Error) => void }

function server() {
  const asked: Asked[] = []
  let newest: HubPlan | undefined
  const list = planList(() => newest, ({ id, hub }, computers, leftOut) => {
    assert.equal(hub.machine, 'desktop')
    return new Promise((done, fail) => { asked.push({ plan: id, computers, leftOut, fail, answer: plan => {
      newest = plan ?? undefined
      done()
    } }) })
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

test('the last word about a computer counts, and the call names the plan that the page showed', async () => {
  const { asked, list, sent } = server()
  const drawn = planned(['studio'], 0, ['laptop'])
  void list.change(drawn, 'laptop', true)
  void list.change(drawn, 'laptop', false)
  await turn()
  assert.deepEqual([sent(), asked[0]!.plan], [[[['studio'], ['laptop']]], 'plan'])
})

test('a press on a setup that was replaced since goes to the one that the page showed', async () => {
  const { asked, list, sent } = server()
  const drawn = planned(['studio'], 0, ['laptop'])
  const first = list.change(drawn, 'laptop', true)
  await turn()
  asked[0]!.answer({ ...planned(['mini'], 1), id: 'another' })
  await first
  void list.change(drawn, 'laptop', true)
  await turn()
  assert.deepEqual([sent()[1], asked[1]!.plan], [[['studio', 'laptop'], []], 'plan'])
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

Object.assign(globalThis, { location: { search: '', pathname: '/', hostname: 'localhost' } })
async function withCalls(calls: Partial<typeof hubCalls>, run: () => Promise<void>) {
  const before = { ...hubCalls }
  startStore([])
  update({ hubPlans: [], hubPlanNews: { plan: null, ended: [], elsewhere: false } })
  Object.assign(hubCalls, calls)
  try {
    await run()
  } finally {
    Object.assign(hubCalls, before)
  }
}
const refused = (code: string) => async (): Promise<never> => { throw new ApiError({ code, message: 'No.', status: 409 }) }

test('starting with a hub that is off turns it on, any other hub is only named, and the page has the answer at once', async () => {
  for (const state of ['off', 'on', 'turning_on'] as const) {
    const asked: unknown[] = []
    const answer: HubPlan = { ...planned(['laptop']), hub: { machine: 'desktop', state, reason: null } }
    await withCalls({
      plan: async (...named) => {
        asked.push(named)
        return answer
      },
      planAgain: async (id, machine) => { asked.push([id, machine]) },
    }, async () => {
      await startWith('desktop', { computers: ['laptop'], leftOut: ['mini'] })
      assert.equal(getState().hubPlanNews?.plan, answer)
    })
    assert.deepEqual(asked, [['desktop', ['laptop'], ['mini']], ...(state === 'off' ? [['plan', 'desktop']] : [])], state)
  }
})

test('a change to a setup that was ended elsewhere changes nothing, and the page says so', async () => {
  const drawn = planned(['studio'], 0, ['laptop'])
  await withCalls({ plan: refused('hub_plan_gone') }, async () => {
    assert.equal(await addTo(drawn, 'laptop'), 'gone')
    assert.equal(getState().hubPlanNews?.elsewhere, true)
    assert.deepEqual(await leaveOut(drawn, 'studio'), { left: false, failed: null })
  })
})

test('a press after the one that finished the setup starts no new one', async () => {
  const drawn = planned(['studio'], 0, ['laptop'])
  const asked: unknown[][] = []
  await withCalls({ plan: async (...named) => {
    asked.push(named)
    return null
  } }, async () => {
    assert.deepEqual(await leaveOut(drawn, 'studio'), { left: true, failed: null })
    assert.equal(await addTo(drawn, 'laptop'), 'settled')
    assert.deepEqual(asked, [['desktop', [], ['studio'], 'plan']])
    assert.equal(getState().hubPlanNews?.elsewhere, false)
  })
})

test('going back while the computer turns its hub on names that computer', async () => {
  await withCalls({}, async () => {
    update({ hubPlans: [planned([])], computers: [{ id: 'desktop', name: 'Desktop' }] as never })
    const say = (code: string) => askedText(new ApiError({ code, message: 'No.', status: 409 }), 'Legan couldn’t go back. Try again.')
    assert.equal(say('hub_turning_on'), 'Desktop is turning on its hub. Wait a moment, then choose again.')
    assert.doesNotMatch(say('other'), /turning on/)
  })
})
