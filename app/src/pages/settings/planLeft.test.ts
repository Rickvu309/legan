import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentAccount, PlanWindow, PlansLeft } from '../../../../shared/index.ts'
import { followLeft, hasPlan, leftLines, planCalls } from './planLeft.ts'

const now = new Date(2026, 11, 24, 13, 30)
const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute).toISOString()
const says = (...windows: Partial<PlanWindow>[]) => leftLines({ plans: [{ source: 'one', windows: windows.map(more => ({ window: 'five_hour', used: 38, resetsAt: at(24, 14), reportedAt: at(24, 13, 20), ...more })) }] }, 'one', now)

test('a window says how much is left, when it resets and how old the number is', () => {
  assert.deepEqual(says({}), ['62% of the five-hour window left. Resets at 2:00 PM. As of 1:20 PM.'])
  assert.deepEqual(says({ resetsAt: null }), ['62% of the five-hour window left. As of 1:20 PM.'])
  assert.deepEqual(says({ window: 'seven_day', used: 100, resetsAt: at(28, 9), reportedAt: at(23, 18, 5) }), ['0% of the weekly window left. Resets on Monday at 9:00 AM. As of yesterday at 6:05 PM.'])
  assert.deepEqual(says({ used: 0, resetsAt: at(25, 9), reportedAt: at(10, 9) }), ['100% of the five-hour window left. Resets tomorrow at 9:00 AM. As of Dec 10 at 9:00 AM.'])
})

test('a window that has reset since the report is never shown as what is left now', () => {
  assert.deepEqual(says({ resetsAt: at(24, 13, 30) }), ['The five-hour window has reset since the last report. It had 62% left as of 1:20 PM.'])
})

test('the windows that came are shown, the short one first, and a name Legan does not know is not made up', () => {
  assert.deepEqual(says({ window: 'something_new' }, { window: '43200_minutes' }, { window: '180_minutes' }, { window: 'seven_day' }, { window: 'seven_day_overage_included' }, {}).map(line => line.split(' left')[0]),
    ['62% of the five-hour window', '62% of the weekly window', '62% of the weekly window for some models', '62% of another window', '62% of the 30-day window', '62% of the 3-hour window'])
})

test('only a sign-in that can have a plan has a line', () => {
  const account = { id: 'a', machine: 'm', agent: 'claude', method: 'claude.ai', plan: null, label: '', state: 'ready', connectedAt: null, checkedAt: null, expiresAt: null } satisfies AgentAccount
  const custom = { host: 'ai.example.net', custom: true }
  for (const [more, has] of [[{}, true], [{ method: 'chatgpt' }, true], [{ method: 'oauth_token' }, true], [{ address: { ...custom, custom: false } }, true],
    [{ method: 'api_key' }, false], [{ method: 'api_key_helper' }, false], [{ method: 'third_party' }, false], [{ method: 'other' }, false], [{ agent: 'grok', method: 'grok.com' }, false], [{ method: 'oauth_token', address: custom }, false]] as const) assert.equal(hasPlan({ ...account, ...more }), has, JSON.stringify(more))
})

test('a sign-in without a report says so, and nothing is said before Legan has answered', () => {
  const nobody = { plans: [{ source: 'other', windows: [] }] }
  assert.deepEqual([leftLines(nobody, 'one', now), leftLines(nobody, null, now), leftLines(null, 'one', now)], [['What is left: not reported.'], ['What is left: not reported.'], []])
})

test('Router keeps the newest plan report when returning to the tab', async t => {
  const page = Object.assign(new EventTarget(), { visibilityState: 'visible' })
  const before = Object.getOwnPropertyDescriptor(globalThis, 'document')
  Object.defineProperty(globalThis, 'document', { configurable: true, value: page })
  const pending: ((report: PlansLeft) => void)[] = []
  t.mock.method(planCalls, 'left', () => new Promise<PlansLeft>(resolve => pending.push(resolve)))
  const shown: (PlansLeft | null)[] = []
  const stop = followLeft(report => shown.push(report))
  t.after(() => {
    stop()
    if (before) Object.defineProperty(globalThis, 'document', before)
    else Reflect.deleteProperty(globalThis, 'document')
  })
  for (const state of ['hidden', 'visible']) {
    page.visibilityState = state
    page.dispatchEvent(new Event('visibilitychange'))
  }
  const latest = { plans: [{ source: 'one', windows: [{ window: 'five_hour', used: 80, reportedAt: at(24, 13), resetsAt: null }] }] }
  pending[1]!(latest)
  await Promise.resolve()
  pending[0]!({ plans: [] })
  await Promise.resolve()
  assert.deepEqual(shown, [latest])
})
