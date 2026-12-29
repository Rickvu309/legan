import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AppState } from '../../lib/store.ts'
import { entry, issueOf, need, NOW, sessionOf } from './testing/day.ts'
import { cardPlaces, itemWork, nowRows, workChanged, workFor, type WorkState } from './work.ts'
import { dayOf, heldWhy, recapOf } from './words.ts'

const STATES: WorkState[] = ['Needs you', 'Failed', 'Working', 'Queued', 'Finished', 'Stopped']

test('a card shows the state of the newest work on its item', () => {
  for (const state of STATES) {
    const made = { id: 'EVT-1', title: 'Book the room', state }
    assert.equal(itemWork('EVT-1', [issueOf(made)], [sessionOf(made)]).state, state)
  }
  const old = { ...sessionOf({ id: 'EVT-1', title: '', state: 'Failed' }), createdAt: '2026-01-01T00:00:00.000Z' }
  const made = { id: 'EVT-1', title: 'Book the room', state: 'Working' as const }
  assert.equal(itemWork('EVT-1', [issueOf(made)], [sessionOf(made), old]).state, 'Working')
})

test('an item the person cannot open has no link', () => {
  assert.deepEqual(itemWork('EVT-9', [], []), { id: 'EVT-9', title: 'EVT-9', state: null, to: null })
})

test('only the newest entry about an item carries its card', () => {
  const [a, b, c] = [entry({ at: NOW, itemId: 'EVT-1' }), entry({ at: NOW, itemId: 'EVT-2' }), entry({ at: NOW, itemId: 'EVT-1' })]
  assert.deepEqual([...cardPlaces([a, b, c])], [['EVT-1', c.id], ['EVT-2', b.id]])
  assert.deepEqual([a, b, c].map(workFor([a, b, c], [], [])).map(work => work?.id), [undefined, 'EVT-2', 'EVT-1'])
  assert.deepEqual([a, c].map(workFor([a, c], [], [])).map(work => work?.id), [undefined, 'EVT-1'])
})

test('work cards keep the first matching issue and the first equally recent session with runs', () => {
  const entries = [entry({ at: NOW }), ...['EVT-1', 'EVT-2', 'EVT-3', 'EVT-4'].map(itemId => entry({ at: NOW, itemId }))]
  const made = { id: 'EVT-1', title: ' Book the room ', state: 'Working' as const }
  const issue = issueOf(made)
  const working = sessionOf(made)
  const failed = sessionOf({ ...made, state: 'Failed' })
  const issues = [issue, { ...issue, title: 'Second' }, { ...issue, id: 'EVT-2', title: ' ', status: 'done' as const }, { ...issue, id: 'EVT-3' }]
  const sessions = [
    { ...failed, createdAt: '2025-01-01' }, working, failed, { ...failed, createdAt: '2027-01-01', runs: [] },
    { ...working, issue: 'EVT-4' }, { ...working, issue: null },
  ]
  assert.deepEqual(entries.map(workFor(entries, issues, sessions)), [
    null,
    { id: 'EVT-1', title: 'Book the room', state: 'Working', to: '/issue/EVT-1' },
    { id: 'EVT-2', title: 'Untitled', state: 'Finished', to: '/issue/EVT-2' },
    { id: 'EVT-3', title: 'Book the room', state: null, to: '/issue/EVT-3' },
    { id: 'EVT-4', title: 'EVT-4', state: null, to: null },
  ])
})

test('Now puts what needs the person first and tells waiting work from running work', () => {
  const rows = nowRows([need('a', 'A', 'finished'), need('b', 'B', 'working', 'Starting'), need('c', 'C', 'working', 'Reading'), need('d', 'D', 'failed'), need('e', 'E', 'waiting')])
  assert.deepEqual(rows.map(row => row.state), ['Needs you', 'Failed', 'Working', 'Queued', 'Finished'])
})

test('words arriving in running work do not count as changed work, a new state does', () => {
  const session = sessionOf({ id: 'EVT-1', title: 'Book the room', state: 'Working' })
  const run = { id: 'r', state: 'running' }
  const before = { agentSessions: [session], agentRuns: [run] } as unknown as Partial<AppState>
  const typed = { agentSessions: [{ ...session, activities: [{ id: 'x', at: '', type: 'thought', body: 'Reading' }] }], agentRuns: [{ ...run, words: 'x' }] } as unknown as Partial<AppState>
  assert.equal(workChanged(before, typed), false)
  assert.equal(workChanged(before, { ...typed, agentRuns: [{ ...run, state: 'succeeded' }] } as unknown as Partial<AppState>), true)
  assert.equal(workChanged(before, { ...before, issues: [] }), true)
})

test('days, held notices and the recap read as plain words', () => {
  const at = (day: number) => new Date(2026, 4, day, 23, 50).toISOString()
  assert.deepEqual([21, 20, 18, 10].map(day => dayOf(at(day), NOW)), ['Today', 'Yesterday', 'Monday', 'May 10'])
  assert.equal(heldWhy({ heldBack: 'daily_limit', channel: 'telegram' }), 'Not sent to Telegram: the daily limit is reached.')
  assert.equal(heldWhy({ heldBack: 'not_readable', channel: 'telegram' }), 'Not sent to Telegram: I can’t open what it was about.')
  assert.equal(heldWhy({ heldBack: 'lost_contact', channel: 'email' }), 'This may not have reached Email: I lost contact while sending.')
  assert.equal(heldWhy({ heldBack: 'lost_contact', channel: 'telegram' }), 'This may not have reached Telegram: I lost contact while sending.')
  assert.equal(heldWhy({ heldBack: 'lost_contact', channel: 'app' }), 'This may not have arrived: I lost contact while sending.')
  assert.equal(heldWhy({ heldBack: 'something_new', channel: 'app' }), 'Not sent.')
  assert.equal(recapOf(at(18), [need('a', 'A', 'finished'), need('b', 'B', 'waiting')], NOW), 'Since Monday: 1 finished, 1 needs you.')
  assert.equal(recapOf(at(20), [need('a', 'A', 'finished')], NOW), null)
})

test('work for a reason this page does not know needs the person', () => {
  assert.deepEqual(nowRows([need('a', 'A', 'finished'), need('b', 'B', 'newer_reason' as never)]).map(row => [row.id, row.state]), [['b', 'Needs you'], ['a', 'Finished']])
})
