import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunId } from '../../platform/index.ts'
import { HOLDS_TURNS, TAKES_TURNS, turnsIn } from '../runs/testing/turns.ts'
import { askRuns, asker, leaves, office, oldChat, question } from './testing/asks.ts'
import { beside, deadlocksIn, meetAtWrite, settle, type Other } from './testing/sideBySide.ts'

const MARKS_QUESTIONS = /update subagents_asks set stopped_by/

const CASES = {
  'Stop all holds the turns': ['stop', HOLDS_TURNS],
  'Stop all has marked the questions': ['stop', MARKS_QUESTIONS],
  'the removal holds the turns': ['removal', TAKES_TURNS],
} as const

for (const [when, [first, moment]] of Object.entries(CASES)) test(`Stop all ends a sub-agent and two questions of one turn while their computer is removed, and nothing blocks when ${when}`, async t => {
  const s = await office()
  for (const chat of ['ses-prices00', 'ses-dates000']) await oldChat(s, chat)
  const main = await asker(s)
  await leaves(question(s, main, 'chat-prices00'))
  const [one] = await askRuns(s, 1)
  const sub = await s.started(main.id)
  await s.report(await s.works(sub.run), [])
  await leaves(question(s, main, 'chat-dates000'))
  const [two] = await askRuns(s, 1)
  for (const copy of [one!, two!]) await s.report(copy, [])
  const other = await beside(s)
  t.after(() => other.platform.close())
  const locks = deadlocksIn(s, other)
  const removes = async (by: Other) => (await by.app.request(`/api/machines/${s.desk.machineId}`, { method: 'DELETE', headers: s.person.headers })).status
  const stops = (by: Other) => by.subagents.stopAll(s.me, s.me, main.sessionId)
  const status = first === 'stop' ? (await meetAtWrite(s, moment, () => stops(s), () => removes(other)))[1] : (await meetAtWrite(s, moment, () => removes(s), () => stops(other)))[0]
  await settle(s, other)
  const asks = await s.runs.asks.read(s.platform.db, s.me, [one!, two!].map(({ id }) => id as RunId))
  const states = [...[...asks.values()].map(({ state }) => state), ...(await turnsIn(s.platform.db, s.me, sub.session)).map(({ state }) => state)]
  assert.deepEqual([locks, status === 204 ? 200 : status, states.length, states.filter(state => state === 'queued' || state === 'running')], [[], 200, 3, []])
})
