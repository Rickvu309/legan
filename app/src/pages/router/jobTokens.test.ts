import assert from 'node:assert/strict'
import test from 'node:test'
import type { AgentRun, TokenWeek } from '../../../../shared/index.ts'
import { tokenTable, type Grouping } from './hubTokens.ts'
import { JOB_GROUPINGS, jobWeek, spentText } from './jobTokens.ts'

type Row = TokenWeek['rows'][number]
const row = (more: Partial<Row> = {}): Row => ({ day: '2026-12-22', machine: 'desk', agent: 'claude', kind: 'chat', source: 'claude/mark/one', label: 't•••@k•••.com', model: 'opus', fresh: 10, cached: 100, written: 5, output: 1, notCounted: 0, ...more })
const lost = (more: Partial<Row> = {}) => row({ model: null, fresh: 0, cached: 0, written: 0, output: 0, notCounted: 1, ...more })
const week = (rows: Row[], first: string | null = '2026-12-22T09:00:00.000Z') => jobWeek({ from: '2026-12-21', first, rows }, [{ id: 'desk', name: 'Desk' }])
const read = (rows: Row[], by: Grouping) => tokenTable(week(rows), by).rows.map(({ name, numbers, notCounted }) => [name, numbers?.total ?? null, notCounted])

test('a week of jobs adds up in every grouping', () => {
  const rows = [row(), row({ day: '2026-12-23', machine: 'sold', kind: 'build', agent: 'codex', source: 'codex/mark/one', model: 'luna', fresh: 1000 }), row({ kind: 'test', output: 2 }), lost({ kind: 'document' })]
  assert.deepEqual(read(rows, 'day'), [['Tue, Dec 22', 233, 1], ['Wed, Dec 23', 1106, 0]])
  assert.deepEqual(read(rows, 'computer'), [['A computer you removed', 1106, 0], ['Desk', 233, 1]])
  assert.deepEqual(read(rows, 'work'), [['Builds', 1223, 0], ['Issues, chats and tools', 116, 0], ['Documents and decks', null, 1]])
  assert.deepEqual(read(rows, 'account'), [['Codex, t•••@k•••.com', 1106, 0], ['Claude Code, t•••@k•••.com', 233, 1]])
  assert.deepEqual(read(rows, 'model'), [['luna', 1106, 0], ['opus', 233, 0], ['Model not named', null, 1]])
  for (const { value } of JOB_GROUPINGS) assert.deepEqual([tokenTable(week(rows), value).week.numbers?.total, tokenTable(week(rows), value).week.notCounted], [1339, 1], value)
})

test('a job without a named account or model is counted under words that say so', () => {
  assert.deepEqual(read([row({ source: null, label: null, model: '' }), row({ source: 'claude/mark/two', label: null })], 'account'), [['Account not named', 232, 0]])
  assert.deepEqual(read([row({ model: '' })], 'model'), [['Model not named', 116, 0]])
  assert.deepEqual(read([row({ source: null, label: 'API key' }), row({ source: null, label: 'API key', agent: 'codex' })], 'account'), [['Claude Code, API key', 116, 0], ['Codex, API key', 116, 0]])
  assert.deepEqual(read([row({ label: null }), row()], 'account'), [['Claude Code, t•••@k•••.com', 232, 0]])
})

test('a week knows its first count as a day and as a moment', () => {
  const { first, since } = week([], new Date(2026, 11, 22, 0, 10).toISOString())
  assert.deepEqual([first, since], ['2026-12-22', new Date(2026, 11, 22, 0, 10).toISOString()])
  assert.deepEqual([week([], null).first, week([], null).since], [null, null])
})

const SINCE = '2026-12-22T09:00:00.000Z'
const job = (more: Partial<AgentRun> = {}) => ({ agentSessionId: 'talk', endedAt: '2026-12-22T10:00:00.000Z', ...more }) as AgentRun
const used = (cached: number, output = 31) => ({ model: 'opus', fresh: 600, cached, written: 0, output })

test('a job says its tokens over all its models, and the part from the cache only when there is one', () => {
  assert.equal(spentText(job({ tokens: [used(11_000), used(800, 0)] }), SINCE), '13,031 tokens, 11,800 of them from the cache.')
  assert.equal(spentText(job({ tokens: [used(0)] }), null), '631 tokens.')
  assert.equal(spentText(job({ tokens: [{ model: '', fresh: 0, cached: 0, written: 0, output: 1 }] }), SINCE), '1 token.')
})

test('only an AI job that ended after the counting began says that it was not counted', () => {
  assert.equal(spentText(job(), SINCE), 'Tokens not counted.')
  assert.equal(spentText(job({ work: { action: 'build', order: 'o', key: 'WO-1', attempt: 1 } }), SINCE), 'Tokens not counted.')
  assert.equal(spentText(job({ work: { action: 'test', order: 'o', key: 'WO-1', attempt: 1 } }), SINCE), 'Tokens not counted.')
  const silent: [string, Partial<AgentRun>, string | null][] = [
    ['before any count', {}, null], ['ended earlier', { endedAt: '2026-12-22T08:59:59.000Z' }, SINCE], ['still running', { endedAt: null }, SINCE], ['never reached the program', { agentSessionId: null }, SINCE],
    ['a pull request', { work: { action: 'deliver', order: 'o', key: 'WO-1', attempt: 1 } }, SINCE],
    ['checks', { choice: { kind: 'checks', source: null, label: null, reason: 'built_here', computer: 'built_here' } }, SINCE],
  ]
  for (const [what, more, since] of silent) assert.equal(spentText(job(more), since), '', what)
})
