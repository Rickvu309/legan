import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import type { AgentSession, SessionRun } from '../../../../shared/index.ts'
import { DOING, STATE_LABEL, addRun, applyEvent, createSession, runSeconds, sessionState, stateLine, statusLine } from '../../lib/agent/agentSession.ts'

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

test('a queued run is Starting everywhere, and waiting has its own word', () => {
  assert.equal(STATE_LABEL.pending, 'Starting')
  assert.equal(DOING.pending, 'is starting')
  assert.equal(STATE_LABEL.waiting, 'Waiting')
  assert.equal(DOING.waiting, 'is waiting')
})

test('the in-flight line is the state word with an ellipsis', () => {
  assert.equal(stateLine('pending'), 'Starting…')
  assert.equal(stateLine('active'), 'Working…')
  assert.equal(stateLine('stopping'), 'Stopping…')
})

test('the thread, the card and the chat spell no state word of their own', () => {
  for (const file of ['./SessionView.tsx', './chat.tsx', '../../lib/agent/agentSession.ts']) {
    const source = read(file)
    for (const word of ['Thinking…', 'Starting…', 'Stopping…', 'Working…', 'Legan is starting', 'Legan is working', '>Waiting<']) {
      assert.ok(!source.includes(word), `${file} spells "${word}"`)
    }
  }
})

test('the session reply keeps one placeholder whatever the run is doing', () => {
  const source = read('./SessionView.tsx')
  const reply = source.slice(source.indexOf('export function SessionReply'), source.indexOf('export function SessionCard'))
  assert.match(reply, /placeholder=\{placeholder\}/)
})

const timed = (run: Omit<SessionRun, 'id' | 'agent'>) => run as SessionRun
const AT = '2026-12-18T19:00:00.000Z'
const later = (s: number) => new Date(Date.parse(AT) + s * 1000).toISOString()
const lostSession = (): AgentSession => ({
  ...createSession({ id: 'ses-lost', title: 'Đếm hàng tồn kho', now: AT }),
  runs: [{ id: 'r1', state: 'lost', startedAt: AT, claimedAt: later(2), lostAt: later(44), agent: 'claude' }],
  activities: [
    { id: 'r1-ask', runId: 'r1', at: AT, type: 'prompt', body: 'Đếm hàng tồn kho tuần này' },
    { id: 'r1:t1', runId: 'r1', at: later(5), type: 'thought', body: 'Working on it.' },
  ],
})

test('a lost run is called lost, by its own word', () => {
  const session = lostSession()
  assert.equal(sessionState(session), 'lost')
  assert.equal(STATE_LABEL.lost, 'Lost contact')
  assert.equal(DOING.lost, 'lost contact')
  assert.equal(statusLine(session), 'Lost contact')
})

test('worked time: the server duration shows and stays frozen', () => {
  assert.equal(runSeconds(timed({ state: 'done', startedAt: AT, claimedAt: later(1), endedAt: later(30), durationMs: 8000 }), Date.parse(later(900))), 8)
})

test('worked time: a running run counts from when a computer took it, not from when it was asked', () => {
  assert.equal(runSeconds(timed({ state: 'running', startedAt: AT, claimedAt: later(20) }), Date.parse(later(30))), 10)
})

test('worked time: a queued run has none', () => {
  assert.equal(runSeconds(timed({ state: 'queued', startedAt: AT }), Date.parse(later(30))), null)
})

test('worked time: a lost run stops counting at the moment contact was lost', () => {
  assert.equal(runSeconds(lostSession().runs[0]!, Date.parse(later(600))), 42)
  assert.equal(runSeconds(timed({ state: 'lost', startedAt: AT, lostAt: later(12) }), Date.parse(later(600))), 12)
})

test('worked time: a run from before claimedAt existed falls back to its saved and ended times', () => {
  assert.equal(runSeconds(timed({ state: 'done', startedAt: AT, endedAt: later(5) })), 5)
})

test('worked time: the agent’s own number is never shown, so an 8 second run reads 8 seconds', () => {
  assert.equal(runSeconds(timed({ state: 'done', startedAt: AT, claimedAt: later(1), endedAt: later(9), agentDurationMs: 10 })), 8)
})

const stoppedRun = (extra: Partial<SessionRun>): AgentSession => ({
  ...createSession({ id: 'ses-stop', title: 'Đếm hàng tồn kho', now: AT }),
  runs: [{ id: 'r1', state: 'stopped', startedAt: AT, endedAt: later(9), agent: 'claude', ...extra }],
  activities: [{ id: 'r1-ask', runId: 'r1', at: AT, type: 'prompt', body: 'Đếm hàng' }, { id: 'r1-end', runId: 'r1', at: later(9), type: 'response', signal: 'stop', body: 'Stopped before finishing.' }],
})

test('a stop nobody asked for is interrupted, in the Inbox words', () => {
  assert.equal(sessionState(stoppedRun({ interrupted: true })), 'interrupted')
  assert.equal(DOING.interrupted, 'stopped before finishing')
  assert.equal(statusLine(stoppedRun({ interrupted: true })), 'Stopped before finishing')
})

test('a stop the person asked for stays plain Stopped', () => {
  assert.equal(sessionState(stoppedRun({})), 'stopped')
  assert.equal(statusLine(stoppedRun({})), 'Stopped')
})

test('a stop the person asked for says so in its note', () => {
  let session = addRun(createSession({ id: 'ses-own', title: 'Đếm hàng', now: AT }), 'r1', { now: AT })
  session = applyEvent(session, 'r1', { type: 'started', sessionId: 's-1' }, AT)
  session = applyEvent(session, 'r1', { type: 'stopped' }, later(2))
  assert.equal(session.activities.at(-1)!.body, 'You stopped this run.')
})
