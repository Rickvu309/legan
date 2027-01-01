import assert from 'node:assert/strict'
import test from 'node:test'
import { addActivity, createSession } from '../../lib/agent/agentSession.ts'
import { startStore, update } from '../../lib/store.ts'
import { panelHistory } from './panelHistory.ts'
import { ownSessions } from './workList.ts'
import type { AgentSession } from '../../../../shared/index.ts'

globalThis.location ??= { pathname: '/', search: '', hash: '' } as Location
startStore([])

const NOW = '2026-12-18T15:00:00.000Z'
type Chat = Parameters<typeof panelHistory>[0]['runs'][number]
type Groups = ReturnType<typeof panelHistory>
const session = (id: string, at: string, fields: Partial<AgentSession> = {}) => ({ ...addActivity(createSession({ id, title: id, now: at }), { id: id + '-r', at, type: 'response', body: 'Done.' }), ...fields })
const chat = (id: string, at: string, fields: Partial<Chat> = {}): Chat => ({ id, kind: 'chat', title: id, messages: [{ id: 'm', role: 'user', text: 'Hi' }], createdAt: at, updatedAt: at, ...fields })
const base = { issues: [], agentRuns: [] }
const labels = (groups: Groups) => groups.map(g => g.label)
const ids = (groups: Groups) => groups.map(g => g.rows.map(r => r.id))

test('a hosted account lists its sessions, grouped by day, newest first', () => {
  const state = { ...base, runs: [], agentSessions: [session('today', '2026-12-18T10:00:00.000Z'), session('yesterday', '2026-12-17T10:00:00.000Z'), session('older', '2026-12-10T10:00:00.000Z'), session('later', '2026-12-18T12:00:00.000Z')] }
  const groups = panelHistory(state, { now: NOW })
  assert.deepEqual(labels(groups), ['Today', 'Yesterday', 'Earlier'])
  assert.deepEqual(ids(groups), [['later', 'today'], ['yesterday'], ['older']])
})

test('on an item only work about it is listed, from sessions and chats alike', () => {
  const state = {
    ...base,
    agentSessions: [session('on-issue', '2026-12-10T10:00:00.000Z', { issue: 'ACC-10' }), session('elsewhere', '2026-12-18T10:00:00.000Z'), session('wrote-doc', '2026-12-11T10:00:00.000Z', { documents: ['doc-1'] })],
    runs: [chat('chat-issue', '2026-12-17T10:00:00.000Z', { issue: 'ACC-10' })],
  }
  const issue = panelHistory(state, { issue: 'ACC-10', now: NOW })
  assert.deepEqual([labels(issue), ids(issue)], [['about'], [['chat-issue', 'on-issue']]])
  assert.deepEqual(ids(panelHistory(state, { document: 'doc-1', now: NOW })), [['wrote-doc']])
  assert.deepEqual(panelHistory(state, { issue: 'ACC-11', now: NOW }), [])
})

test('a project lists its own chats, not those of another project or of none', () => {
  const at = '2026-12-18T10:00:00.000Z'
  const state = { ...base, agentSessions: [session('ours', at, { project: 'one' }), session('theirs', at, { project: 'two' }), session('loose', at)], runs: [] }
  assert.deepEqual(ids(panelHistory(state, { project: 'one', now: NOW })), [['ours']])
})

test('the open conversation, archived work and empty chats stay out', () => {
  const state = { ...base, agentSessions: [session('open', '2026-12-18T10:00:00.000Z'), session('gone', '2026-12-18T09:00:00.000Z', { archivedAt: '2026-12-18T11:00:00.000Z' })], runs: [chat('blank', '2026-12-18T10:00:00.000Z', { messages: [] })] }
  assert.deepEqual(panelHistory(state, { current: 'open', now: NOW }), [])
})

test('unread follows the Work sidebar’s rule', () => {
  const state = { ...base, runs: [chat('marked', '2026-12-18T10:00:00.000Z', { markedUnread: true })], agentSessions: [session('fresh', '2026-12-18T10:00:00.000Z'), session('seen', '2026-12-18T10:00:00.000Z', { seenAt: '2026-12-18T11:00:00.000Z' })] }
  const rows = panelHistory(state, { now: NOW }).flatMap(g => g.rows)
  assert.deepEqual(Object.fromEntries(rows.map(r => [r.id, r.unread])), { marked: true, fresh: true, seen: false })
})

test('Find a chat matches older titles before limiting results and keeps the usual recent list when cleared', () => {
  const recent = Array.from({ length: 12 }, (_, i) => chat('recent-' + i, '2026-12-12T10:00:00.000Z'))
  const older = '2026-12-10T10:00:00.000Z'
  const state = {
    ...base,
    runs: [...recent, chat('old', older, { title: 'Báo cáo tháng' })],
    agentSessions: [session('work', '2026-12-11T10:00:00.000Z', { title: 'Báo cáo tuần' })],
  }
  const options = { now: NOW, query: 'BAO CAO' }
  assert.deepEqual(ids(panelHistory(state, { now: NOW })), [recent.map(r => r.id)])
  assert.deepEqual(ids(panelHistory(state, options)), [['work', 'old']])
  assert.deepEqual(ids(panelHistory(state, { ...options, limit: 1 })), [['work']])
  assert.deepEqual(ids(panelHistory(state, { ...options, query: '' })), [recent.map(r => r.id)])
})

test('Find a chat puts titles with the typed accents first before the limit and keeps each set newest first', () => {
  const state = {
    ...base,
    runs: [
      chat('plain', NOW, { title: 'Bao cao' }),
      chat('accented', '2026-12-17T10:00:00.000Z', { title: 'Báo cáo' }),
      chat('older-plain', '2026-12-11T10:00:00.000Z', { title: 'Bao cao tháng' }),
      chat('older-accented', '2026-12-10T10:00:00.000Z', { title: 'Báo cáo tuần' }),
    ],
    agentSessions: [],
  }
  const matches = (query: string, limit = 12) => ids(panelHistory(state, { now: NOW, query, limit })).flat()
  assert.deepEqual(matches('báo', 1), ['accented'])
  assert.deepEqual(matches('BÁO'.normalize('NFD')), ['accented', 'older-accented', 'plain', 'older-plain'])
  assert.deepEqual(matches('bao'), ['plain', 'older-plain', 'accented', 'older-accented'])
})

test('beside others a colleague’s conversation leaves one’s own lists and stays on its issue, and one with a run of one’s own stays everywhere', () => {
  const at = '2026-12-18T10:00:00.000Z'
  const run = { id: 'r1', state: 'done', startedAt: at, endedAt: at }
  const colleague = { id: 'theirs', issue: 'ACC-10', document: null, project: null, createdAt: at, activities: [], runs: [run] }
  const shared = { ...colleague, id: 'both', runs: [run, { ...run, id: 'r2', agent: 'claude' }] }
  const own = session('mine', at)
  const all = [colleague, shared, own] as unknown as AgentSession[]
  assert.deepEqual(ownSessions(all, true).map(one => one.id), ['both', 'mine'])
  assert.equal(ownSessions(all, false), all)
  const listed = (isShared: boolean, about: object = {}) => {
    update(s => ({ workspace: { ...s.workspace, isShared } }))
    return ids(panelHistory({ ...base, runs: [], agentSessions: all }, { now: NOW, ...about })).flat().sort()
  }
  assert.deepEqual([listed(true), listed(true, { issue: 'ACC-10' }), listed(false)], [['both', 'mine'], ['both', 'theirs'], ['both', 'mine', 'theirs']])
  update(s => ({ workspace: { ...s.workspace, isShared: false } }))
})
