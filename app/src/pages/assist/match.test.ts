import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { test } from 'node:test'
import type { AppState } from '../../lib/store.ts'

const hooks = registerHooks({
  load(url, context, next) {
    if (url.endsWith('/design-system/index.ts')) return { format: 'module', shortCircuit: true, source: 'export const statusLabel = id => id' }
    return next(url, context)
  },
})
const { minutesSince, searchAll } = await import('./match.ts')
hooks.deregister()

const state = {
  session: { me: 'me', alone: false }, people: [], teams: [{ id: 'a', name: 'Finance' }],
  issues: [
    { id: 'A-1', title: 'First report', team: 'b', project: 'p', created: 'Jan 15' },
    { id: 'A-1', title: 'Second report', team: 'c', project: 'q', created: 'Jan 12' },
    { id: 'A-2', title: 'Closed report', project: 'q', created: 'Jan 13', status: 'done' },
    { id: 'A-3', title: 'Undated report', project: 'q' },
    { id: 'A-4', title: 'Orphan report', project: 'gone', created: 'Jan 15' },
  ],
  projects: [
    { id: 'p', name: 'Report launch', team: 'a' }, { id: 'q', name: 'Report followup' },
    { id: 'p', name: 'Report copy', team: 'c' }, { id: 'empty', name: 'Report plan' },
  ],
  initiatives: [{ id: 'n', name: 'Report', projects: ['p', 'gone', 'q'] }, { id: 'm', name: 'Report', projects: ['empty', 'gone'] }],
  documents: [
    { id: 'd', title: 'Report', project: 'p', issue: 'A-1', team: 'b' },
    { id: 'made', title: 'Report', project: 'p', issue: 'A-1' },
    { id: 'private', title: 'Report', owner: 'other', visibility: 'Only you' },
  ],
  reviews: [{ id: 'r', title: 'Report', issue: 'A-1', owner: 'me', status: 'draft' }, { id: 'other', title: 'Report', owner: 'other' }],
  runs: [{ id: 'chat', title: 'Report', project: 'gone', issue: 'A-1' }],
  agentSessions: [{ id: 's', title: 'Report session', project: 'p', issue: 'A-1', documents: ['made'] }, { id: 'hidden', title: 'Report', creator: 'other' }],
} as unknown as AppState

test('project and initiative dates use the newest known issue age, including completed issues and excluding missing projects', () => {
  const ages = (type: string) => searchAll(state, 'report', { type, done: false, order: 'updated' }).map(hit => [hit.title, hit.updated])
  assert.deepEqual(ages('projects'), [
    ['Report followup', minutesSince('Jan 13')], ['Report launch', minutesSince('Jan 12')], ['Report copy', minutesSince('Jan 12')], ['Report plan', null],
  ])
  assert.deepEqual(ages('initiatives'), [['Report', minutesSince('Jan 13')], ['Report', null]])
})

test('linked results take the first matching issue and project and keep visibility and context precedence', () => {
  const hits = searchAll(state, 'report').filter(hit => ['documents', 'chats', 'reviews'].includes(hit.type))
  assert.deepEqual(hits.map(hit => [hit.id, hit.team, hit.context]), [
    ['r', 'b', undefined], ['d', 'a', 'A-1 First report'], ['made', 'a', 'Report session'], ['chat', 'b', undefined], ['s', 'a', undefined],
  ])
  assert.deepEqual(searchAll(state, 'launch finance', { type: 'documents' }).map(hit => hit.id), ['d', 'made'])
  assert.deepEqual(searchAll(state, 'first', { type: 'reviews' }).map(hit => hit.ref), ['A-1'])
})

test('search tabs keep the same results and ordering as the corresponding global hits', () => {
  const all = searchAll(state, 'report')
  for (const type of ['issues', 'reviews', 'documents', 'chats', 'projects', 'initiatives']) {
    assert.deepEqual(searchAll(state, 'report', { type }), all.filter(hit => hit.type === type), type)
  }
})

test('team filters prefer a linked project and fall back to the document or chat issue team', () => {
  const documents = [...state.documents, { id: 'local', title: 'Report', project: 'gone', team: 'b', owner: 'me' }]
  const ids = (team: string) => searchAll({ ...state, documents }, 'report', { filters: [{ key: 'team', val: team }] })
    .filter(hit => ['documents', 'chats'].includes(hit.type)).map(hit => hit.id)
  assert.deepEqual(ids('a'), ['d', 'made', 's'])
  assert.deepEqual(ids('b'), ['local', 'chat'])
})

test('project search reads issue links a bounded number of times as the project count grows', () => {
  let reads = 0
  const issues = state.issues.map(issue => ({ ...issue, get project() { reads++; return issue.project } }))
  const projects = Array.from({ length: 100 }, (_, i) => ({ ...state.projects[0]!, id: String(i) }))
  assert.equal(searchAll({ ...state, issues, projects }, 'report', { type: 'projects' }).length, projects.length)
  assert.ok(reads <= 5 * issues.length)
})

test('a whole issue key comes first by relevance, however it is typed, and other orders and filters still count', () => {
  const issues = [
    { ...state.issues[0]!, id: 'ADV-10', team: 'a', created: 'Jan 15' },
    { ...state.issues[2]!, id: 'ADV-1', team: 'b', created: 'Jan 12' },
  ]
  const data = { ...state, issues }
  for (const q of ['ADV-1', ' adv-1 ', 'Adv 1', 'adv1']) {
    assert.equal(searchAll(data, q)[0]?.id, 'ADV-1', q)
    assert.equal(searchAll(data, q, { type: 'issues' })[0]?.id, 'ADV-1', q)
  }
  const ids = (options: Parameters<typeof searchAll>[2]) => searchAll(data, 'ADV-1', options).map(hit => hit.id)
  assert.deepEqual(ids({}), ['ADV-1', 'ADV-10'])
  for (const order of ['updated', 'created']) assert.deepEqual(ids({ order }), ['ADV-10', 'ADV-1'])
  assert.deepEqual(ids({ done: false }), ['ADV-10'])
  assert.deepEqual(ids({ filters: [{ key: 'team', val: 'a' }] }), ['ADV-10'])
  assert.deepEqual(searchAll(data, 'ADV-1 first').map(hit => hit.id), ['ADV-10'])
})

test('completed and canceled projects and initiatives are left out when completed results are not wanted', () => {
  const each = (kind: string) => ['active', 'paused', 'completed', 'canceled'].map(status => ({ id: `${kind}-${status}`, name: `Launch ${status}`, status }))
  const data = { ...state, issues: [], projects: each('project'), initiatives: each('initiative') } as unknown as AppState
  const ids = (done: boolean) => searchAll(data, 'launch', { done }).map(hit => hit.id).toSorted()
  assert.deepEqual(ids(false), ['initiative-active', 'initiative-paused', 'project-active', 'project-paused'])
  assert.equal(ids(true).length, 8)
})

test('a document is found by the words under its picture', () => {
  const picture = { id: 'pic', type: 'picture', file: 'file_1', alt: 'The harbour at night', width: 4, height: 3 }
  const pictured = { ...state, documents: [{ id: 'd', title: 'Plan', body: [picture, { ...picture, id: 'bare', alt: '' }] }] } as unknown as AppState
  assert.deepEqual(searchAll(pictured, 'harbour').map(hit => hit.id), ['d'])
  assert.deepEqual(searchAll(pictured, 'file_1'), [])
})

test('Search ages a new issue from creation, and an edited issue from its edit', async t => {
  const { getState, insert, patch, update } = await import('../../lib/store.ts')
  const at = '2026-12-18T10:00:00.000Z'
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(at) })
  const old = { id: 'A-1', title: 'Old report', team: 'a', status: 'todo', priority: 'none', creator: 'me', assignee: null, labels: [] }
  update({ ...state, issues: [old] })
  insert('issues', { ...old, id: 'A-2', title: 'New report' }, true)
  const ages = () => searchAll(getState(), 'report', { type: 'issues', order: 'created' }).map(hit => [hit.id, hit.created, hit.updated])
  assert.deepEqual(ages(), [['A-2', 0, 0], ['A-1', null, null]])
  t.mock.timers.tick(180_000)
  patch('issues', 'A-1', { title: 'Edited report' })
  patch('issues', 'A-2', { title: 'Updated report' })
  assert.deepEqual(getState().issues.map(i => i.createdAt), [at, undefined])
  t.mock.timers.tick(120_000)
  assert.deepEqual(ages(), [['A-2', 5, 2], ['A-1', null, 2]])
})

test('Undo restores the original issue age in Search and leaves a missing date unknown', async t => {
  const { getState, update } = await import('../../lib/store.ts')
  const at = '2026-12-18T10:00:00.000Z'
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(at) + 600_000 })
  const old = state.issues[3]!
  update({ ...state, issues: [old, { ...old, id: 'A-6', createdAt: at }], retiredIssues: [] })
  for (const issue of getState().issues) {
    update(s => ({ issues: s.issues.filter(i => i.id !== issue.id), retiredIssues: [issue.id] }))
    assert.equal(searchAll(getState(), 'report', { type: 'issues' }).some(hit => hit.id === issue.id), false)
    t.mock.timers.tick(60_000)
    update(s => ({ issues: [issue, ...s.issues], retiredIssues: [] }))
  }
  assert.deepEqual(getState().issues.map(i => i.createdAt), [at, undefined])
  assert.deepEqual(searchAll(getState(), 'report', { type: 'issues', order: 'created' }).map(hit => [hit.id, hit.updated]), [['A-6', 12], ['A-3', null]])
})

test('Last updated goes by the last change or comment, and by creation for an issue that has neither', t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-20T10:00:00.000Z') })
  const made = (id: string, more: object) => ({ id, title: `Report ${id}`, team: 'a', status: 'todo', priority: 'none', creator: 'me', assignee: null, labels: [], createdAt: '2026-12-10T10:00:00.000Z', ...more })
  const comment = (at: string, replies: object[] = []) => ({ id: at, kind: 'comment', who: 'me', text: 'Noted', at, replies })
  const data = {
    ...state,
    issues: [
      made('A-1', { changedAt: '2026-12-12T10:00:00.000Z' }), made('A-2', {}), made('A-3', { changedAt: '2026-12-12T10:00:00.000Z' }), made('A-4', {}),
      made('A-5', { createdAt: '2026-12-15T10:00:00.000Z', updated: '2026-12-20T09:00:00.000Z' }),
    ],
    activity: {
      'A-2': [{ ...comment('2026-12-20T09:59:00.000Z'), kind: 'event' }, comment('2026-12-13T10:00:00.000Z')],
      'A-3': [comment('2026-12-11T10:00:00.000Z', [{ id: 'r', who: 'me', text: 'Yes', at: '2026-12-19T10:00:00.000Z' }])],
    },
  } as unknown as AppState
  const day = 24 * 60
  assert.deepEqual(searchAll(data, 'report', { type: 'issues', order: 'updated' }).map(hit => [hit.id, hit.updated]), [['A-3', day], ['A-5', 5 * day], ['A-2', 7 * day], ['A-1', 8 * day], ['A-4', 10 * day]])
})

test('a chat is found by the words of the person, not by those of another agent or of Legan', () => {
  const asked = (id: string, by?: object) => ({ id, title: 'Talk', creator: 'me', activities: [{ id: `${id}-ask`, at: '2027-01-12T03:00:00.000Z', type: 'prompt', body: 'Compare the lease', ...(by && { by }) }] })
  const chats = { ...state, agentSessions: [asked('own'), asked('part', { by: 'agent', chat: 'own' }), asked('wake', { by: 'legan' })] } as unknown as AppState
  assert.deepEqual(searchAll(chats, 'lease', { type: 'chats' }).map(({ id }: { id: string }) => id), ['own'])
})
