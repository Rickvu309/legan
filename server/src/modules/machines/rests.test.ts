import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { PlanWindow } from '../../../../shared/index.ts'
import { restsFrom, type LimitEnd } from './rests.ts'

const SOURCE = 'claude/mark/one'
const at = (hours: number) => new Date(Date.UTC(2030, 0, 1, hours))
const NOW = at(12)
const report = (hour: number, over: Partial<PlanWindow> = {}): PlanWindow => ({ window: 'five_hour', used: 100, resetsAt: at(16).toISOString(), reportedAt: at(hour).toISOString(), reached: true, ...over })
const ended = (hour: number, over: Partial<LimitEnd> = {}): LimitEnd => ({ source: SOURCE, window: 'five_hour', resetsAt: at(16).toISOString(), at: at(hour), ...over })
const unsaid = (hour: number, used: number): PlanWindow => {
  const { reached: _reached, ...said } = report(hour, { used })
  return said
}

const CASES: { name: string; windows?: PlanWindow[]; ends?: LimitEnd[]; until: number | null }[] = [
  { name: 'the program says that the limit is reached, and when it ends', windows: [report(11)], until: 16 },
  { name: 'a job ended at the limit, on a computer whose report says nothing of it', ends: [ended(11)], until: 16 },
  { name: 'two limits are reached, and the later one counts', windows: [report(11), report(11, { window: 'seven_day', resetsAt: at(30).toISOString() })], until: 30 },
  { name: 'a length of its own is a limit of the whole plan', windows: [report(11, { window: '90_minutes' })], until: 16 },
  { name: 'never when 100 percent is used and the program goes on', windows: [report(11, { reached: false })], until: null },
  { name: 'never when 100 percent is used and nothing more is said', windows: [unsaid(11, 100)], until: null },
  { name: 'never without a time', windows: [report(11, { resetsAt: null })], until: null },
  { name: 'never when the time has passed', windows: [report(11, { resetsAt: at(12).toISOString() })], ends: [ended(5, { resetsAt: at(10).toISOString() })], until: null },
  { name: 'never for the limit of one model', windows: [report(11, { window: 'seven_day_opus' })], ends: [ended(11, { window: 'seven_day_opus' })], until: null },
  { name: 'never for a limit without a name', ends: [ended(11, { window: null })], until: null },
  { name: 'a later report takes back what a job said', windows: [unsaid(11, 20)], ends: [ended(10)], until: null },
  { name: 'a later report of paid extra use takes it back too', windows: [report(11, { reached: false })], ends: [ended(10)], until: null },
  { name: 'a later report of 100 percent that says nothing more takes nothing back', windows: [unsaid(11, 100)], ends: [ended(10)], until: 16 },
  { name: 'an earlier report takes nothing back', windows: [unsaid(9, 20)], ends: [ended(10)], until: 16 },
  { name: 'a later report of another limit takes nothing back', windows: [report(11, { window: 'seven_day', used: 40, reached: false })], ends: [ended(10)], until: 16 },
]

for (const { name, windows = [], ends = [], until } of CASES) {
  test(`an account rests: ${name}`, () => {
    const rests = restsFrom({ plans: [{ source: SOURCE, windows }, { source: 'claude/mark/two', windows: [unsaid(11, 10)] }] }, ends, NOW)
    assert.deepEqual([...rests], until === null ? [] : [[SOURCE, at(until).toISOString()]])
  })
}
