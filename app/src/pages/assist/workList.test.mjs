import assert from 'node:assert/strict'
import test from 'node:test'
import { addActivity, addRun, applyEvent, createSession } from '../../lib/agent/agentSession.js'
import { countRows, holdOrder, projectHints, visibleIds, workList } from './workList.js'

const NOW = '2026-12-16T09:00:00.000Z'
const LATER = '2026-12-16T10:00:00.000Z'
const at = minutes => new Date(Date.parse(NOW) + minutes * 60000).toISOString()
const projects = [{ id: 'q1', name: 'Q1 launch' }]
const base = (id, fields = {}) => ({ ...createSession({ id, title: id, now: NOW }), ...fields })
const running = (id, fields) => applyEvent(addRun(base(id, fields), id + '-r', { now: NOW }), id + '-r', { type: 'started' }, NOW)
const finished = (id, fields) => applyEvent(running(id, fields), id + '-r', { type: 'done', text: 'Done it.' }, NOW)
const asking = (id, fields) => addActivity(base(id, fields), { id: id + '-q', at: NOW, type: 'elicitation', body: 'Which date?' })
const ids = items => items.map(i => i.id)
const two = [{ id: 'q1', name: 'Q1 launch' }, { id: 'q2', name: 'Q2 plan' }]
const prompted = (id, minutes, fields) => addActivity(base(id, fields), { id: id + '-p', at: at(minutes), type: 'prompt', body: 'Hi' })

test('open sessions group under their project, the rest follow, and only work marked done waits in Done', () => {
  const list = workList({
    projects,
    sessions: [running('a', { project: 'q1' }), asking('b', { document: 'doc-1' }), finished('c', { project: 'q1' }), finished('d', { doneAt: LATER })],
    chats: [{ id: 'chat', title: 'Ask', project: 'q1', live: '2 items left' }],
  })
  assert.deepEqual(list.groups.map(g => [g.name, ids(g.items)]), [['Q1 launch', ['a', 'c', 'chat']]])
  assert.deepEqual(ids(list.loose), ['b'])
  assert.deepEqual(ids(list.done), ['d'])
  const [a, c, chat] = list.groups[0].items
  assert.equal(a.status, 'running')
  assert.equal(a.icon, 'server')
  assert.equal(c.unread, true)
  assert.equal(chat.icon, null)
  assert.equal(list.loose[0].status, 'needs-review')
  assert.equal(list.loose[0].icon, 'documents')
  assert.equal(list.loose[0].subtitle, 'Which date?')
  assert.equal(list.live, 1)
})

test('a session started from another nests under it; without its parent it stays at the top', () => {
  const list = workList({ projects, sessions: [asking('parent'), asking('child', { parent: 'parent' }), asking('orphan', { parent: 'gone' })] })
  assert.deepEqual(ids(list.loose), ['parent', 'orphan'])
  assert.deepEqual(ids(list.loose[0].children), ['child'])
})

test('collapse running work moves live sessions into Running; filters narrow every section', () => {
  const sessions = [running('a', { project: 'q1' }), asking('b'), finished('c', { doneAt: LATER })]
  const list = workList({ projects, sessions, collapseRunning: true })
  assert.deepEqual(ids(list.running), ['a'])
  assert.deepEqual(list.groups, [])
  assert.deepEqual(ids(workList({ projects, sessions, query: 'B' }).loose), ['b'])
  assert.equal(workList({ projects, sessions, chats: [{ id: 'chat', title: 'Ask' }], show: 'chat' }).total, 1)
})

test('without grouping, open work lists in order with no project headers', () => {
  const list = workList({ projects, grouping: 'none', sessions: [running('a', { project: 'q1' }), asking('b')] })
  assert.deepEqual(list.groups, [])
  assert.deepEqual(ids(list.loose), ['a', 'b'])
})

test('the latest activity comes first, pinned work above it; Created orders by when work began', () => {
  const sessions = [asking('old', { createdAt: at(-90) }), base('new', { createdAt: at(-5) }), base('pin', { createdAt: at(-60), pinned: true })]
  const chats = [{ id: 'chat', title: 'Ask', createdAt: at(-120), updatedAt: at(1) }]
  assert.deepEqual(ids(workList({ projects, sessions, chats }).loose), ['pin', 'chat', 'old', 'new'])
  assert.deepEqual(ids(workList({ projects, sessions, chats, ordering: 'created' }).loose), ['pin', 'new', 'old', 'chat'])
})

test('a reply after Mark as done reopens the work', () => {
  const done = finished('a', { doneAt: LATER })
  assert.deepEqual(ids(workList({ sessions: [done] }).done), ['a'])
  const replied = addActivity(done, { id: 'p2', at: at(120), type: 'prompt', body: 'One more thing' })
  assert.deepEqual(ids(workList({ sessions: [replied] }).loose), ['a'])
  const chat = { id: 'chat', title: 'Ask', doneAt: LATER, askedAt: at(120) }
  assert.deepEqual(ids(workList({ chats: [chat] }).loose), ['chat'])
})

test('snoozed work leaves the list until it needs the person or its time comes', () => {
  const sessions = [running('live', { snooze: 'attention' }), finished('ended', { snooze: 'attention' }), asking('later', { snooze: at(60) }), asking('past', { snooze: at(-1) })]
  assert.deepEqual(ids(workList({ sessions, now: NOW }).loose).sort(), ['ended', 'past'])
})

test('a done child keeps its open parent above it, faded, in Done', () => {
  const sessions = [asking('parent'), finished('child', { parent: 'parent', doneAt: LATER }), asking('open', { parent: 'parent' })]
  const list = workList({ sessions })
  assert.deepEqual(ids(list.loose), ['parent'])
  assert.deepEqual(ids(list.loose[0].children), ['open'])
  assert.equal(list.done[0].id, 'parent')
  assert.equal(list.done[0].faded, true)
  assert.deepEqual(ids(list.done[0].children), ['child'])
})

test('archived work, and done work past the auto-archive time, show only in the archive', () => {
  const sessions = [finished('kept', { doneAt: at(-60) }), finished('old', { doneAt: at(-2 * 24 * 60) }), asking('gone', { archivedAt: NOW })]
  const list = workList({ sessions, autoArchive: '1d', now: NOW })
  assert.deepEqual(ids(list.done), ['kept'])
  assert.deepEqual(ids(list.loose), [])
  assert.deepEqual(ids(workList({ sessions, autoArchive: '1d', archive: true, now: NOW }).loose).sort(), ['gone', 'old'])
})

test('a session on an issue carries the issue status', () => {
  const list = workList({ sessions: [asking('a', { issue: 'MKT-1' })], issues: [{ id: 'MKT-1', status: 'in-progress' }] })
  assert.equal(list.loose[0].issueStatus, 'in-progress')
})

test('a session started without a title is named by its issue, then its first request, and can be found by that name', () => {
  const prompt = (id, body) => addActivity(base(id, { title: '' }), { id: id + '-p', at: NOW, type: 'prompt', body })
  const list = workList({
    sessions: [base('on-issue', { title: ' ', issue: 'MKT-1' }), prompt('asked', 'Add a Next steps section\nwith three bullets'), base('bare', { title: '' })],
    issues: [{ id: 'MKT-1', title: 'Q1 launch brief', status: 'todo' }],
  })
  assert.deepEqual(list.loose.map(i => i.title).sort(), ['Add a Next steps section', 'Q1 launch brief', 'Untitled session'])
  assert.deepEqual(ids(workList({ sessions: [prompt('asked', 'Add a Next steps section')], query: 'next steps' }).loose), ['asked'])
})

test('itemFor describes one session or chat as its row does', async () => {
  const { itemFor } = await import('./workList.js')
  const state = { agentSessions: [finished('a', { doneAt: LATER })], runs: [{ id: 'chat', title: 'Ask', markedUnread: true }], issues: [] }
  assert.equal(itemFor(state, 'a').done, true)
  assert.equal(itemFor(state, 'chat').unread, true)
  assert.equal(itemFor(state, 'nope'), null)
})

test('a run queued for a known reason says what it waits for, without a spinner; one with no reason is still starting', () => {
  const queued = id => addRun(base(id), id + '-r', { now: NOW })
  const agentRuns = [
    { id: 'none-r', queuedCause: 'no_computer', queuedReason: 'No computer is connected yet.' },
    { id: 'ready-r', queuedCause: 'agent_not_ready', queuedReason: 'No online computer has Claude Code ready.' },
    { id: 'later-r', queuedCause: null, queuedReason: null },
  ]
  const list = workList({ sessions: [queued('none'), queued('ready'), queued('later')], agentRuns })
  const by = Object.fromEntries(list.loose.map(i => [i.id, i]))
  assert.deepEqual([by.none.status, by.none.subtitle, by.none.live], ['waiting', 'Waiting for a computer', true])
  assert.deepEqual([by.ready.status, by.ready.subtitle], ['waiting', 'Waiting for Claude Code to be ready'])
  assert.deepEqual([by.later.status, by.later.subtitle], ['running', 'Starting…'])
})

test('Activity order moves a row for a prompt, an answer, a question or an end, never for a step or a thought', () => {
  const step = (s, minutes, type) => addActivity(s, { id: s.id + type + minutes, runId: s.id + '-r', at: at(minutes), type, body: 'x', action: { tool: 'Read', state: 'active' } })
  const older = running('older', { createdAt: at(-30) })
  const newer = addActivity(base('newer', { createdAt: at(-20) }), { id: 'np', at: at(-10), type: 'prompt', body: 'Hi' })
  const order = sessions => ids(workList({ sessions }).loose)
  assert.deepEqual(order([older, newer]), ['newer', 'older'])
  assert.deepEqual(order([step(step(older, 5, 'action'), 6, 'thought'), newer]), ['newer', 'older'])
  assert.deepEqual(order([step(older, 5, 'response'), newer]), ['older', 'newer'])
  assert.deepEqual(order([step(older, 5, 'elicitation'), newer]), ['older', 'newer'])
  assert.deepEqual(order([applyEvent(older, 'older-r', { type: 'done', text: 'Done.' }, at(5)), newer]), ['older', 'newer'])
})

test('a held order keeps rows and groups where they were shown; new rows take their place and gone rows leave', () => {
  const shown = workList({ projects: two, sessions: [prompted('a', 3, { project: 'q1' }), prompted('b', 2, { project: 'q2' }), prompted('c', 1, { project: 'q2' })] })
  assert.deepEqual(shown.groups.map(g => [g.id, ids(g.items)]), [['q1', ['a']], ['q2', ['b', 'c']]])
  const fresh = workList({ projects: two, sessions: [prompted('a', 3, { project: 'q1' }), prompted('c', 9, { project: 'q2' }), prompted('d', 8, { project: 'q2' }), prompted('e', 4)] })
  assert.deepEqual(fresh.groups.map(g => [g.id, ids(g.items)]), [['q2', ['c', 'd']], ['q1', ['a']]])
  const held = holdOrder(fresh, shown)
  assert.deepEqual(held.groups.map(g => [g.id, ids(g.items)]), [['q1', ['a']], ['q2', ['c', 'd']]])
  assert.deepEqual(ids(held.loose), ['e'])
  assert.deepEqual(holdOrder(fresh, fresh), fresh)
})

test('keyboard order walks the rows a person sees, top to bottom: open groups, loose rows, then Running and Done when open', () => {
  const sessions = [
    prompted('a', 9, { project: 'q1' }), prompted('a1', 8, { project: 'q1', parent: 'a' }), prompted('b', 7, { project: 'q2' }), prompted('c', 6),
    running('r'), finished('d', { doneAt: LATER }),
  ]
  const list = workList({ projects: two, sessions, collapseRunning: true })
  assert.deepEqual(visibleIds(list), ['a', 'a1', 'b', 'c', 'd'])
  assert.deepEqual(visibleIds(list, { closedGroups: ['q1'], runningOpen: true, doneOpen: false }), ['b', 'c', 'r'])
})

test('projects that share a name are told apart by team, then by date; a unique name gets no hint', () => {
  const teams = [{ id: 'mkt', key: 'MKT' }, { id: 'fin', key: 'FIN' }]
  const named = [
    { id: 'w1', name: 'Website', team: 'mkt' }, { id: 'w2', name: ' website ', team: 'fin' }, { id: 'solo', name: 'Q1 launch', team: 'mkt' },
  ]
  const sessions = named.map(p => asking('s-' + p.id, { project: p.id }))
  const list = workList({ projects: named, teams, sessions })
  assert.deepEqual(Object.fromEntries(list.groups.map(g => [g.id, g.hint])), { w1: 'MKT', w2: 'FIN', solo: null })
  const twins = [{ id: 'a', name: 'Website', team: 'mkt', target: 'Jan 15' }, { id: 'b', name: 'Website', team: 'mkt', createdAt: '2026-03-02T10:00:00.000Z' }]
  assert.deepEqual([...projectHints(twins, teams)], [['a', 'MKT, Jan 15'], ['b', 'MKT, Mar 2']])
})

test('a start that is still sending has one row under the id its session will have, and the session replaces it', () => {
  const pending = { 'ses-1': { input: { title: 'Weekly stock report', message: 'Write it' }, at: NOW } }
  const alone = workList({ pending })
  assert.deepEqual(alone.loose.map(i => [i.id, i.title, i.subtitle, i.status, i.live]), [['ses-1', 'Weekly stock report', 'Sending…', 'idle', false]])
  const both = workList({ pending, sessions: [base('ses-1', { title: 'Weekly stock report' })] })
  assert.deepEqual(ids(both.loose), ['ses-1'])
  assert.equal(both.loose[0].pending, undefined)
})

test('a stopped run marks its row stopped, not done; fold counts leave out faded parents', () => {
  const stopped = applyEvent(running('s'), 's-r', { type: 'stopped' }, NOW)
  assert.equal(workList({ sessions: [stopped] }).loose[0].status, 'stopped')
  const list = workList({ sessions: [asking('parent'), finished('child', { parent: 'parent', doneAt: LATER }), finished('other', { doneAt: LATER })] })
  assert.equal(countRows(list.done), 2)
})
