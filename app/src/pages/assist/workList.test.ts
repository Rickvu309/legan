import assert from 'node:assert/strict'
import test from 'node:test'
import { addActivity, addRun, applyEvent, createSession, isUnread } from '../../lib/agent/agentSession.ts'
import { chatCount, holdOrder, projectLabel, projectNames, sessionName, visibleIds, workList } from './workList.ts'
import { withQuote } from './kit/quote.ts'
import { data } from './demo.ts'
import type { AgentSession, MessageWriter, SessionActivity, SessionRun } from '../../../../shared/index.ts'

const NOW = '2026-12-16T09:00:00.000Z'
const LATER = '2026-12-16T10:00:00.000Z'
const at = (minutes: number) => new Date(Date.parse(NOW) + minutes * 60000).toISOString()
const projects = [{ id: 'q1', name: 'Tax alert' }]
const base = (id: string, fields: Partial<AgentSession> = {}) => ({ ...createSession({ id, title: id, now: NOW }), ...fields })
const running = (id: string, fields?: Partial<AgentSession>) => applyEvent(addRun(base(id, fields), id + '-r', { now: NOW }), id + '-r', { type: 'started' }, NOW)
const finished = (id: string, fields?: Partial<AgentSession>) => applyEvent(running(id, fields), id + '-r', { type: 'done', text: 'Done it.' }, NOW)
const asking = (id: string, fields?: Partial<AgentSession>) => addActivity(base(id, fields), { id: id + '-q', at: NOW, type: 'elicitation', body: 'Which date?' })
const ids = (items: readonly { id: string }[]) => items.map(i => i.id)
const two = [{ id: 'q1', name: 'Tax alert' }, { id: 'q2', name: 'Q2 plan' }]
const prompted = (id: string, minutes: number, fields?: Partial<AgentSession>) => addActivity(base(id, fields), { id: id + '-p', at: at(minutes), type: 'prompt', body: 'Hi' })

test('open sessions group under their project, the rest follow, and only work marked done waits in Done', () => {
  const list = workList({
    projects,
    sessions: [running('a', { project: 'q1' }), asking('b', { document: 'doc-1' }), finished('c', { project: 'q1' }), finished('d', { doneAt: LATER })],
    chats: [{ id: 'chat', title: 'Ask', project: 'q1', live: '2 items left' }],
  })
  assert.deepEqual(list.groups.map(g => [g.name, ids(g.items)]), [['Tax alert', ['a', 'c', 'chat']]])
  assert.deepEqual(ids(list.loose), ['b'])
  assert.deepEqual(ids(list.done), ['d'])
  const [a, c, chat] = list.groups[0]!.items
  assert.equal(a!.status, 'running')
  assert.equal(a!.icon, 'server')
  assert.equal(c!.unread, true)
  assert.equal(chat!.icon, null)
  assert.equal(list.loose[0]!.status, 'needs-review')
  assert.equal(list.loose[0]!.icon, 'docRow')
  assert.equal(list.loose[0]!.subtitle, 'Which date?')
  assert.equal(list.live, 1)
})

test('groups follow activity while visible projects with the same name keep their creation order for numbering', () => {
  const projects = ['hidden', 'first', 'second'].map(id => ({ id, name: 'Tax alert' }))
  const sessions = [
    prompted('a', 2, { project: 'first' }), prompted('b', 3, { project: 'second' }),
    prompted('c', 1, { project: 'second' }), prompted('d', 4, { project: 'first', parent: 'b' }),
  ]
  const list = workList({ projects, sessions })
  assert.deepEqual(list.groups.map(g => [g.name, ids(g.items)]), [['Tax alert (2)', ['b', 'c']], ['Tax alert', ['a']]])
  assert.deepEqual(ids(list.groups[0]!.items[0]!.children), ['d'])
})

test('a session started from another nests under it; without its parent it stays at the top', () => {
  const list = workList({ projects, sessions: [asking('parent'), asking('child', { parent: 'parent' }), asking('orphan', { parent: 'gone' })] })
  assert.deepEqual(ids(list.loose), ['parent', 'orphan'])
  assert.deepEqual(ids(list.loose[0]!.children), ['child'])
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

test('a message that Legan reads during its work opens a chat in Done only when it was written after Done', () => {
  const read = (wroteAt?: string) => addActivity(finished('a', { doneAt: LATER }), { id: 'p2', at: at(120), type: 'prompt', body: 'By train', inside: true, ...(wroteAt && { wroteAt }) })
  const heard = read(new Date(Date.parse(LATER) - 1000).toISOString())
  assert.deepEqual(ids(workList({ sessions: [heard] }).done), ['a'])
  assert.deepEqual(ids(workList({ sessions: [read(new Date(Date.parse(LATER) + 1000).toISOString())] }).loose), ['a'])
  assert.deepEqual(ids(workList({ sessions: [read()] }).done), ['a'])
  assert.deepEqual(ids(workList({ sessions: [addActivity(heard, { id: 'p3', at: at(130), type: 'prompt', body: 'One more thing' })] }).loose), ['a'])
})

test('snoozed work leaves the list until it needs the person or its time comes', () => {
  const sessions = [running('live', { snooze: 'attention' }), finished('ended', { snooze: 'attention' }), asking('later', { snooze: at(60) }), asking('past', { snooze: at(-1) })]
  assert.deepEqual(ids(workList({ sessions, now: NOW }).loose).sort(), ['ended', 'past'])
})

test('a done child of an open parent stays under it, and Done gets no copy of the parent', () => {
  const sessions = [asking('parent'), finished('child', { parent: 'parent', doneAt: LATER }), asking('open', { parent: 'parent' })]
  const list = workList({ sessions })
  assert.deepEqual(ids(list.loose), ['parent'])
  assert.deepEqual(ids(list.loose[0]!.children).sort(), ['child', 'open'])
  assert.deepEqual(list.done, [])
})

test('a done child follows its parent into a project group, the running fold, or down a chain', () => {
  const sessions = [
    asking('p', { project: 'q1' }), finished('p1', { parent: 'p', doneAt: LATER }), finished('p2', { parent: 'p1', doneAt: LATER }),
    running('r'), finished('r1', { parent: 'r', doneAt: LATER }),
  ]
  const list = workList({ projects, sessions, collapseRunning: true })
  assert.deepEqual(ids(list.groups[0]!.items), ['p'])
  assert.deepEqual(ids(list.groups[0]!.items[0]!.children), ['p1'])
  assert.deepEqual(ids(list.groups[0]!.items[0]!.children[0]!.children), ['p2'])
  assert.deepEqual(ids(list.running), ['r'])
  assert.deepEqual(ids(list.running[0]!.children), ['r1'])
  assert.deepEqual(list.done, [])
})

test('a done child whose parent is done, or not listed, still goes to Done', () => {
  const sessions = [finished('d', { doneAt: LATER }), finished('d1', { parent: 'd', doneAt: LATER }), asking('hidden', { snooze: at(60) }), finished('h1', { parent: 'hidden', doneAt: LATER })]
  const list = workList({ sessions, now: NOW })
  assert.deepEqual(ids(list.done).sort(), ['d', 'hidden'])
  assert.equal(list.done.find(i => i.id === 'hidden')!.faded, true)
  assert.deepEqual(ids(list.done.find(i => i.id === 'd')!.children), ['d1'])
})

test('archived work, and done work past the auto-archive time, show only in the archive', () => {
  const sessions = [finished('kept', { doneAt: at(-60) }), finished('old', { doneAt: at(-2 * 24 * 60) }), asking('gone', { archivedAt: NOW })]
  const list = workList({ sessions, autoArchive: '1d', now: NOW })
  assert.deepEqual(ids(list.done), ['kept'])
  assert.deepEqual(ids(list.loose), [])
  assert.deepEqual(ids(workList({ sessions, autoArchive: '1d', archive: true, now: NOW }).loose).sort(), ['gone', 'old'])
})

test('a session on an issue carries the issue status', () => {
  const list = workList({ sessions: [asking('a', { issue: 'ADV-1' })], issues: [{ id: 'ADV-1', status: 'in-progress' }] })
  assert.equal(list.loose[0]!.issueStatus, 'in-progress')
})

test('repeated issue and project ids use the first match and missing links leave a loose row', async () => {
  const { itemFor } = await import('./workList.ts')
  const sessions = [
    base('missing', { title: '', project: 'gone', issue: 'gone' }),
    base('linked', { title: '', project: 'q1', issue: 'ADV-1' }),
  ]
  const issues = [{ id: 'ADV-1', title: 'Brief', status: 'todo' }, { id: 'ADV-1', title: 'Other', status: 'done' }] as const
  const list = workList({ sessions, issues, projects: [...projects, { id: 'q1', name: 'Other' }] })
  assert.deepEqual(list.loose.map(i => [i.id, i.title, i.issueStatus]), [['missing', 'Untitled chat', null]])
  assert.deepEqual(list.groups.map(g => g.name), ['Tax alert'])
  const row = list.groups[0]!.items[0]!
  assert.deepEqual([row.title, row.issueStatus], ['Brief', 'todo'])
  assert.deepEqual(row, itemFor({ agentSessions: sessions, issues, runs: [] }, 'linked'))
})

test('a session started without a title is named by its issue, then its first request, and can be found by that name', () => {
  const prompt = (id: string, body: string) => addActivity(base(id, { title: '' }), { id: id + '-p', at: NOW, type: 'prompt', body })
  const list = workList({
    sessions: [base('on-issue', { title: ' ', issue: 'ADV-1' }), prompt('asked', 'Add a Next steps section\nwith three bullets'), base('bare', { title: '' })],
    issues: [{ id: 'ADV-1', title: 'Tax alert brief', status: 'todo' }],
  })
  assert.deepEqual(list.loose.map(i => i.title).sort(), ['Add a Next steps section', 'Tax alert brief', 'Untitled chat'])
  assert.deepEqual(ids(workList({ sessions: [prompt('asked', 'Add a Next steps section')], query: 'next steps' }).loose), ['asked'])
})

test('itemFor describes one session or chat as its row does', async () => {
  const { itemFor } = await import('./workList.ts')
  const state = { agentSessions: [finished('a', { doneAt: LATER })], runs: [{ id: 'chat', title: 'Ask', markedUnread: true }], issues: [] }
  assert.equal(itemFor(state, 'a')!.done, true)
  assert.equal(itemFor(state, 'chat')!.unread, true)
  assert.equal(itemFor(state, 'nope'), null)
})

test('a run queued for a known reason says what it waits for, without a spinner; one with no reason is still starting', () => {
  const queued = (id: string) => addRun(base(id), id + '-r', { now: NOW })
  const agentRuns: Parameters<typeof workList>[0]['agentRuns'] = [
    { id: 'none-r', queuedCause: 'no_computer', queuedReason: 'No computer is connected yet.' },
    { id: 'ready-r', queuedCause: 'agent_not_ready', queuedReason: 'No online computer has Claude Code ready.' },
    { id: 'later-r', queuedCause: null, queuedReason: null },
  ]
  const list = workList({ sessions: [queued('none'), queued('ready'), queued('later')], agentRuns })
  const by = Object.fromEntries(list.loose.map(i => [i.id, i]))
  assert.deepEqual([by['none']!.status, by['none']!.subtitle, by['none']!.live], ['waiting', 'Waiting for a computer', true])
  assert.deepEqual([by['ready']!.status, by['ready']!.subtitle], ['waiting', 'Waiting for Claude Code to be ready'])
  assert.deepEqual([by['later']!.status, by['later']!.subtitle], ['running', 'Starting…'])
})

test('a row calls the file being written what the chat calls it, and leaves a finished answer in its own words', () => {
  const line = (session: AgentSession) => workList({ sessions: [session] }).loose[0]!.subtitle
  const writing = (file: string) => applyEvent(running('a'), 'a-r', { type: 'step', id: 'w1', tool: 'Write', label: `Writing ${file}` }, NOW)
  assert.deepEqual([line(writing('report.md')), line(writing('deck.json')), line(writing('notes.md'))], ['Writing the document', 'Writing the deck', 'Writing notes.md'])
  assert.equal(line(running('a')), 'Working…')
  assert.equal(line(applyEvent(running('a'), 'a-r', { type: 'done', text: 'I saved it as report.md' }, NOW)), 'I saved it as report.md')
})

test('a run its computer has not confirmed reads as starting in its row, like a queued one, until the record says it is confirmed', async () => {
  const { itemFor } = await import('./workList.ts')
  const row = (unconfirmed?: true) => workList({ sessions: [running('a')], agentRuns: [{ id: 'a-r', ...(unconfirmed && { unconfirmed }) }] }).loose[0]!
  assert.deepEqual([row(true).status, row(true).statusLabel, row(true).subtitle], ['running', null, 'Starting…'])
  assert.deepEqual([row().status, row().statusLabel, row().subtitle], ['running', 'Working', 'Working…'])
  assert.equal(itemFor({ agentSessions: [running('a')], runs: [], issues: [], agentRuns: [{ id: 'a-r', unconfirmed: true }] }, 'a')!.subtitle, 'Starting…')
})

test('Activity order moves a row for a prompt, an answer, a question or an end, never for a step or a thought', () => {
  const step = (s: AgentSession, minutes: number, type: SessionActivity['type']) => addActivity(s, { id: s.id + type + minutes, runId: s.id + '-r', at: at(minutes), type, body: 'x', action: { tool: 'Read', label: '', detail: '', state: 'active' } })
  const older = running('older', { createdAt: at(-30) })
  const newer = addActivity(base('newer', { createdAt: at(-20) }), { id: 'np', at: at(-10), type: 'prompt', body: 'Hi' })
  const order = (sessions: AgentSession[]) => ids(workList({ sessions }).loose)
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

const labelsOf = (projects: Parameters<typeof projectNames>[0], teams?: Parameters<typeof projectNames>[1]) => Object.fromEntries([...projectNames(projects, teams)].map(([id, n]) => [id, projectLabel(n.name, n.hint)]))

test('a number that tells twins apart is part of the name, in brackets, not a hint after a comma', () => {
  const twins = [{ id: 'a', name: 'Q1 coffee shop review' }, { id: 'b', name: 'Q1 coffee shop review' }]
  assert.deepEqual([...projectNames(twins)], [['a', { name: 'Q1 coffee shop review', base: 'Q1 coffee shop review', suffix: null, hint: null }], ['b', { name: 'Q1 coffee shop review (2)', base: 'Q1 coffee shop review', suffix: '(2)', hint: null }]])
  const sessions = twins.map(p => asking('s-' + p.id, { project: p.id }))
  const groups = workList({ projects: twins, sessions }).groups
  assert.deepEqual(groups.map(g => projectLabel(g.name, g.hint)).sort(), ['Q1 coffee shop review', 'Q1 coffee shop review (2)'])
})

test('projects that share a name are told apart by team, then by date; a unique name gets no hint', () => {
  const teams = [{ id: 'mkt', key: 'ADV' }, { id: 'fin', key: 'FIN' }]
  const named = [
    { id: 'w1', name: 'Website', team: 'mkt' }, { id: 'w2', name: ' website ', team: 'fin' }, { id: 'solo', name: 'Tax alert', team: 'mkt' },
  ]
  const sessions = named.map(p => asking('s-' + p.id, { project: p.id }))
  const list = workList({ projects: named, teams, sessions })
  assert.deepEqual(Object.fromEntries(list.groups.map(g => [g.id, g.hint])), { w1: 'ADV', w2: 'FIN', solo: null })
  const twins = [{ id: 'a', name: 'Website', team: 'mkt', target: 'Jan 15' }, { id: 'b', name: 'Website', team: 'mkt', target: '2026-03-02T10:00:00.000Z' }]
  assert.deepEqual(labelsOf(twins, teams), { a: 'Website, Jan 15', b: 'Website, Mar 2' })
})

test('same-name projects with no team and no dates still get labels of their own, by client and then by a number', () => {
  const bare = [
    { id: 'p3', name: 'Due diligence', status: 'active', description: '', files: [] },
    { id: 'p1', name: 'Due diligence', status: 'active', description: '', files: [] },
    { id: 'p2', name: 'due diligence ', status: 'active', description: '', files: [] },
  ]
  assert.deepEqual(labelsOf(bare), { p3: 'Due diligence', p1: 'Due diligence (2)', p2: 'due diligence (3)' })
  const clients = bare.map((p, i) => ({ ...p, client: ['Lotus Hotels', '', 'Lotus Hotels'][i] }))
  assert.deepEqual(labelsOf(clients), { p3: 'Due diligence, Lotus Hotels', p1: 'Due diligence', p2: 'due diligence (2), Lotus Hotels' })
})

test('same-name projects in one team with empty targets get labels of their own', () => {
  const teams = [{ id: 'mkt', key: 'ADV' }]
  const made = [{ id: 'b', name: 'Website', team: 'mkt', target: '' }, { id: 'a', name: 'Website', team: 'mkt', target: '' }]
  assert.deepEqual(labelsOf(made, teams), { b: 'Website', a: 'Website (2)' })
  const sessions = made.map(p => asking('s-' + p.id, { project: p.id }))
  const labels = workList({ projects: made, teams, sessions }).groups.map(g => projectLabel(g.name, g.hint))
  assert.deepEqual(labels.sort(), ['Website', 'Website (2)'])
})

test('twins are numbered in the order they were made, so a new twin never takes an older one\'s label', () => {
  const zebra = [{ id: 'zebra', name: 'Zebra' }, { id: 'project-aaa', name: 'Zebra' }]
  assert.deepEqual(labelsOf(zebra), { zebra: 'Zebra', 'project-aaa': 'Zebra (2)' })
  const three = [...zebra, { id: 'project-000', name: 'Zebra' }]
  assert.deepEqual(labelsOf(three), { zebra: 'Zebra', 'project-aaa': 'Zebra (2)', 'project-000': 'Zebra (3)' })
  const sessions = three.map(p => asking('s-' + p.id, { project: p.id }))
  const groups = workList({ projects: three, sessions }).groups
  assert.deepEqual(Object.fromEntries(groups.map(g => [g.id, [g.name, g.hint]])), { zebra: ['Zebra', null], 'project-aaa': ['Zebra (2)', null], 'project-000': ['Zebra (3)', null] })
})

test('for any mix of same-name projects, every group in the list has its own label', () => {
  const teams = [{ id: 'mkt', key: 'ADV' }, { id: 'fin', key: 'FIN' }]
  const pick = <T,>(seed: number, list: readonly T[]): T => list[seed % list.length]!
  for (let seed = 1; seed < 400; seed++) {
    let r = seed
    const next = () => (r = (r * 1103515245 + 12345) % 2147483648)
    const count = 2 + next() % 6
    const projects = Array.from({ length: count }, (_, i) => ({
      id: 'p' + next() % 1000 + '-' + i,
      name: pick(next(), ['Website', 'website ', 'Tax alert']),
      team: pick(next(), [undefined, '', 'mkt', 'fin', 'ops']),
      target: pick(next(), [undefined, '', 'Jan 15', '2026-01-15T00:00:00.000Z', 'Mar 2']),
      client: pick(next(), [undefined, '', 'Lotus Hotels', '2', 'ADV']),
    }))
    const sessions = projects.map(p => asking('s-' + p.id, { project: p.id }))
    const groups = workList({ projects, teams, sessions }).groups
    const labels = groups.map(g => (g.name.trim().toLowerCase() + '|' + (g.hint ?? '')))
    assert.equal(new Set(labels).size, labels.length, JSON.stringify(projects))
    const key = (id: string) => projects.find(p => p.id === id)!.name.trim().toLowerCase()
    for (const g of groups) if (groups.filter(o => key(o.id) === key(g.id)).length < 2) assert.deepEqual([g.name, g.hint], [projects.find(p => p.id === g.id)!.name, null])
  }
})

test('a start that is still sending has one row under the id its session will have, and the session replaces it', () => {
  const pending = { 'ses-1': { input: { title: 'Weekly stock report', message: 'Write it' }, at: NOW } }
  const alone = workList({ pending })
  assert.deepEqual(alone.loose.map(i => [i.id, i.title, i.subtitle, i.live]), [['ses-1', 'Weekly stock report', 'Sending…', false]])
  assert.equal(workList({ pending: { 'ses-1': { ...pending['ses-1'], waitingForFirst: true } } }).loose[0]!.subtitle, 'Waiting')
  const started = addRun(base('ses-1', { title: 'Weekly stock report' }), 'ses-1-r', { now: NOW })
  const both = workList({ pending, sessions: [started] })
  assert.deepEqual(ids(both.loose), ['ses-1'])
  assert.equal(both.loose[0]!.pending, undefined)
  assert.deepEqual([alone.loose[0]!.status, alone.loose[0]!.icon], [both.loose[0]!.status, both.loose[0]!.icon])
})

test('a stopped run marks its row stopped, not done', () => {
  const stopped = applyEvent(running('s'), 's-r', { type: 'stopped' }, NOW)
  assert.equal(workList({ sessions: [stopped] }).loose[0]!.status, 'stopped')
})

test('a fold counts its chats and subthreads, not the faded parents shown for context', () => {
  const sessions = [
    prompted('a', 9, { snooze: at(60) }), finished('a1', { parent: 'a', doneAt: LATER }), finished('b', { doneAt: LATER }), finished('b1', { parent: 'b', doneAt: LATER }),
  ]
  const list = workList({ sessions, now: NOW })
  assert.equal(chatCount(list.done), 3)
  assert.equal(list.done.some(i => i.faded), true)
  assert.equal(chatCount([]), 0)
})

test('a twin keeps its number apart from its name, so the name can shorten and the number stays whole', () => {
  const twins = [{ id: 'a', name: 'Q1 coffee shop review ' }, { id: 'b', name: 'Q1 coffee shop review' }]
  const sessions = twins.map(p => asking('s-' + p.id, { project: p.id }))
  const groups = workList({ projects: twins, sessions }).groups
  assert.deepEqual(Object.fromEntries(groups.map(g => [g.id, [g.name, g.base, g.suffix]])), {
    a: ['Q1 coffee shop review ', 'Q1 coffee shop review ', null],
    b: ['Q1 coffee shop review (2)', 'Q1 coffee shop review', '(2)'],
  })
})

test('a stopping run marks its row stopping, says Stopping…, and stays live until it ends', () => {
  const live = running('s')
  const stopping: AgentSession = { ...live, runs: live.runs.map(r => ({ ...r, state: 'stopping' })) }
  const [row] = workList({ sessions: [stopping] }).loose
  assert.deepEqual([row!.status, row!.subtitle, row!.live], ['stopping', 'Stopping…', true])
})

test('work started with a quoted part is named by the message, not the quote header', () => {
  const asked = withQuote({ label: 'Introduction', text: 'We open two kiosks in March.' }, 'Make this shorter\nand warmer')
  const session = addActivity(base('quoted', { title: '' }), { id: 'quoted-p', at: NOW, type: 'prompt', body: asked })
  assert.equal(sessionName(session), 'Make this shorter')
  const pending = workList({ sessions: [], pending: { 'ses-new': { input: { title: '', message: asked }, at: NOW, error: null } } })
  assert.deepEqual(pending.loose.map(i => i.title), ['Make this shorter'])
  const chats = workList({ sessions: [], chats: [{ id: 'run-q', kind: 'chat', title: 'Make this shorter', messages: [{ id: 'm1', role: 'user', text: asked }], createdAt: NOW }], show: 'chat' })
  const shown: { id: string; subtitle?: string }[] = [...chats.loose, ...Object.values(chats.groups ?? {}).flat()]
  assert.deepEqual(shown.map(i => i.subtitle).filter(Boolean), ['Make this shorter'])
})

test('a run that lost its computer gets its own mark, and one interrupted without Stop takes the stopped mark, each named by its state label', () => {
  const run = (id: string, fields: Partial<SessionRun>, activities: SessionActivity[]): AgentSession => ({ ...base(id), runs: [{ id: id + '-r', state: 'done', startedAt: NOW, agent: 'claude', ...fields }], activities })
  const said: SessionActivity = { id: 'x', runId: 'x-r', at: NOW, type: 'response', body: 'Part of it.', signal: 'stop' }
  const sessions = [
    run('lost', { state: 'lost' }, []),
    run('cut', { interrupted: true }, [{ ...said, runId: 'cut-r' }]),
    run('halted', {}, [{ ...said, runId: 'halted-r' }]),
    asking('ask'),
  ]
  const rows = Object.fromEntries(workList({ sessions }).loose.map(i => [i.id, [i.status, i.statusLabel, i.subtitle]]))
  assert.deepEqual(rows['lost'], ['lost', 'Lost contact', 'Lost contact'])
  assert.deepEqual(rows['cut']!.slice(0, 2), ['stopped', 'Stopped before finishing'])
  assert.deepEqual(rows['halted']!.slice(0, 2), ['stopped', 'Stopped'])
  assert.deepEqual(rows['ask']!.slice(0, 2), ['needs-review', 'Needs input'])
})

test('a session row carries its session state, so the sidebar can tell a failed run from a finished one', () => {
  const failed = applyEvent(running('f'), 'f-r', { type: 'failed', error: 'No.' }, NOW)
  const rows = Object.fromEntries(workList({ sessions: [failed, finished('d'), asking('a')] }).loose.map(i => [i.id, i.state]))
  assert.deepEqual(rows, { f: 'error', d: 'complete', a: 'awaitingInput' })
})

test('a session whose last run is being run again reads as starting until the new run arrives', () => {
  const failed = applyEvent(running('again'), 'again-r', { type: 'failed', error: 'The page could not be built.' }, NOW)
  const row = (rerunning: Parameters<typeof workList>[0]['rerunning']) => [...workList({ sessions: [failed], rerunning, now: NOW }).loose][0]!
  assert.equal(row({}).status, 'failed')
  const pending = row({ again: { from: 'again-r', at: LATER } })
  assert.equal(pending.status, 'running')
  assert.equal(pending.subtitle, 'Starting…')
  assert.equal(pending.live, true)
  assert.equal(row({ again: { from: 'older-run', at: LATER } }).status, 'failed')
})

test('the demo data seeds the same unread rows on every build, never one that is unread by a millisecond', () => {
  const seen = new Set()
  for (let i = 0; i < 2000; i++) seen.add(data().agentSessions.filter(isUnread).map(s => s.id).join(','))
  assert.deepEqual([...seen], ['brief'])
})

test('a thread working on a deck draws a deck, and one on a report draws a document', () => {
  const list = workList({ sessions: [finished('deck', { document: 'deck-1' }), finished('report', { document: 'doc-1' }), finished('plain')], decks: new Map([['deck-1', { id: 'deck-1', kind: 'deck' }]]), now: NOW })
  const icon = (id: string) => [...list.loose, ...list.done].find(i => i.id === id)!.icon
  assert.deepEqual([icon('deck'), icon('report'), icon('plain')], ['deck', 'docRow', 'server'])
})

test('a running session whose computer is offline waits without a spinner, and runs again once it is back', () => {
  const session = running('a')
  const agentRuns = [{ id: 'a-r', machine: 'm-quay', state: 'running' }]
  const away = workList({ sessions: [session], agentRuns, computers: [{ id: 'm-quay', name: 'Máy quầy', status: 'offline' }] }).loose[0]!
  assert.equal(away.status, 'waiting')
  assert.equal(away.subtitle, 'Waiting for Máy quầy')
  const back = workList({ sessions: [session], agentRuns, computers: [{ id: 'm-quay', name: 'Máy quầy', status: 'online' }] }).loose[0]!
  assert.equal(back.status, 'running')
  assert.notEqual(back.subtitle, 'Waiting for Máy quầy')
})

test('a thread is named by its own document when it has one, and by the last document to join the thread when not', () => {
  const decks = new Map([['deck-1', { id: 'deck-1', kind: 'deck' }]])
  const list = workList({
    sessions: [
      finished('picked', { document: 'doc-1', documents: ['doc-1', 'deck-1'] }),
      finished('loose', { document: null, documents: ['doc-1', 'deck-1'] }),
      finished('gone', { document: 'doc-9', documents: ['deck-1'] }),
    ],
    decks, now: NOW,
  })
  const icon = (id: string) => [...list.loose, ...list.done].find(i => i.id === id)!.icon
  assert.deepEqual([icon('picked'), icon('loose'), icon('gone')], ['docRow', 'deck', 'deck'])
})

test('a chat is named by the first message of the person, not by one that Legan or an agent wrote', () => {
  const ask = (id: string, body: string, by?: MessageWriter) => ({ id, at: NOW, type: 'prompt' as const, body, ...(by && { by }) })
  const named = (...asks: ReturnType<typeof ask>[]) => sessionName(asks.reduce(addActivity, base('written', { title: '' })))
  assert.equal(named(ask('1', 'Plan the trip'), ask('2', 'Book it')), 'Plan the trip')
  assert.equal(named(ask('1', 'Your sub-agents are done.', { by: 'legan' }), ask('2', 'Plan the trip')), 'Plan the trip')
  assert.equal(named(ask('1', 'Compare the offers', { by: 'agent', chat: 'main' }), ask('2', 'Plan the trip')), 'Plan the trip')
  assert.equal(named(ask('1', 'Compare the offers', { by: 'agent', chat: 'main' })), 'Untitled chat')
})
