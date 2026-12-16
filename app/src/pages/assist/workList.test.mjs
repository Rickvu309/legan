// The Work sidebar's list: project groups, nesting, Running and Done, the way Linear's Workbench lists sessions.
import assert from 'node:assert/strict'
import test from 'node:test'
import { addActivity, addRun, applyEvent, createSession } from './agentSession.js'
import { workList } from './workList.js'

const NOW = '2026-12-16T09:00:00.000Z'
const projects = [{ id: 'q1', name: 'Q1 launch' }]
const base = (id, fields = {}) => ({ ...createSession({ id, title: id, now: NOW }), ...fields })
const running = (id, fields) => applyEvent(addRun(base(id, fields), id + '-r', { now: NOW }), id + '-r', { type: 'started' }, NOW)
const finished = (id, fields) => applyEvent(running(id, fields), id + '-r', { type: 'done', text: 'Done it.' }, NOW)
const asking = (id, fields) => addActivity(base(id, fields), { id: id + '-q', at: NOW, type: 'elicitation', body: 'Which date?' })
const ids = items => items.map(i => i.id)

test('open sessions group under their project, the rest follow, and finished ones wait in Done', () => {
  const list = workList({
    projects,
    sessions: [running('a', { project: 'q1' }), asking('b', { document: 'doc-1' }), finished('c', { project: 'q1' })],
    chats: [{ id: 'chat', title: 'Ask', project: 'q1', live: '2 items left' }],
  })
  assert.deepEqual(list.groups.map(g => [g.name, ids(g.items)]), [['Q1 launch', ['a', 'chat']]])
  assert.deepEqual(ids(list.loose), ['b'])
  assert.deepEqual(ids(list.done), ['c'])
  const [a] = list.groups[0].items
  assert.equal(a.status, 'running')
  assert.equal(a.icon, 'server')
  assert.equal(list.groups[0].items[1].icon, 'asChat')
  assert.equal(list.loose[0].status, 'needs-review')
  assert.equal(list.loose[0].icon, 'documents')
  assert.equal(list.loose[0].subtitle, 'Which date?')
  assert.equal(list.done[0].unread, true)
  assert.equal(list.live, 1)
})

test('a session started from another nests under it; without its parent it stays at the top', () => {
  const list = workList({ projects, sessions: [asking('parent'), asking('child', { parent: 'parent' }), asking('orphan', { parent: 'gone' })] })
  assert.deepEqual(ids(list.loose), ['parent', 'orphan'])
  assert.deepEqual(ids(list.loose[0].children), ['child'])
})

test('collapse running work moves live sessions into Running; filters narrow every section', () => {
  const sessions = [running('a', { project: 'q1' }), asking('b'), finished('c')]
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
