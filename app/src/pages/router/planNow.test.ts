import assert from 'node:assert/strict'
import test from 'node:test'
import type { HubPlan } from '../../../../shared/index.ts'
import { getState, startStore, update } from '../../lib/store.ts'
import { FORGET_MS, hasEndedHere, hideEnd, newestPlan, planAnswered, planEnded, planNow } from './planNow.ts'

const plan = (id: string, press: number): HubPlan => ({ id, hub: { machine: 'desktop', state: 'turning_on', reason: null }, computers: [], press, askedAt: new Date(Date.UTC(2026, 11, 30, 10, 59 - press)).toISOString(), endsAt: new Date(Date.UTC(2027, 0, 29)).toISOString() })
const news = (told: HubPlan | null, ...ended: string[]) => ({ plan: told, ended, elsewhere: false })

Object.assign(globalThis, { location: { search: '', pathname: '/', hostname: 'localhost' } })
const fresh = () => {
  startStore([])
  update({ hubPlans: [], hubPlanNews: { plan: null, ended: [], elsewhere: false } })
}

test('the newer of the answer and the record counts, in whatever order they arrive and whatever the clocks say', () => {
  const [one, two, other] = [plan('a', 1), plan('a', 2), plan('b', 3)]
  const cases: [string, HubPlan | undefined, HubPlan | null, HubPlan | undefined][] = [
    ['no answer', one, null, one], ['the answer first', undefined, one, one], ['an older record', one, two, two], ['the same press', { ...two }, two, two],
    ['a newer record', two, one, two], ['a record of the plan before', two, other, other], ['a newer plan from elsewhere', other, two, other],
  ]
  for (const [name, record, answer, expected] of cases) assert.deepEqual(newestPlan(record, news(answer)), expected, name)
  assert.equal(newestPlan(one, news(null, 'a')), undefined)
  assert.equal(newestPlan(other, news(null, 'a')), other)
  assert.equal(newestPlan(one, undefined), one)
})

test('an answer goes once its record has been there, so the end of the plan is believed', () => {
  fresh()
  planAnswered(plan('a', 1))
  assert.equal(planNow()?.id, 'a')
  update({ hubPlans: [plan('a', 1)] })
  assert.equal(getState().hubPlanNews?.plan, null)
  update({ hubPlans: [] })
  assert.equal(planNow(), undefined)
})

test('the record that came before the answer ends it at once', () => {
  fresh()
  update({ hubPlans: [plan('a', 1)] })
  planAnswered(plan('a', 1))
  assert.equal(getState().hubPlanNews?.plan, null)
  assert.equal(planNow()?.id, 'a')
})

test('an answer whose record never comes is believed for half a minute', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  fresh()
  planAnswered(plan('a', 1))
  t.mock.timers.tick(FORGET_MS - 1)
  assert.equal(planNow()?.id, 'a')
  t.mock.timers.tick(1)
  assert.equal(planNow(), undefined)
})

test('a plan that ended is gone before its record is, and the page knows who ended it', () => {
  fresh()
  update({ hubPlans: [plan('a', 1)] })
  planEnded('a', false)
  assert.deepEqual([planNow(), hasEndedHere('a'), getState().hubPlanNews?.elsewhere], [undefined, true, false])
  planEnded('a', true)
  assert.deepEqual([planNow(), hasEndedHere('a'), getState().hubPlanNews?.elsewhere], [undefined, false, true])
  hideEnd()
  assert.deepEqual([planNow(), getState().hubPlanNews?.elsewhere], [undefined, false])
  planAnswered(plan('b', 2))
  planEnded('b', false)
  assert.equal(planNow(), undefined)
})
