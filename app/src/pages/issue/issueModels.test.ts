import test from 'node:test'
import assert from 'node:assert/strict'
import { branchName, issueDefaults } from './creation.ts'
import { copyOf, detachIssue, isOutside, isSaidByOther } from './lifecycle.ts'
import { issueIdSource } from '../../lib/issueFields.ts'
import type { AppState } from '../../lib/store.ts'
import type { Issue } from '../../../../shared/index.ts'

const asState = (s: object) => s as AppState
type Options = Parameters<typeof issueDefaults>[2]

const session = { me: 'me' }
const teams = [
  { id: 'cl', name: 'Client work', key: 'CL', joined: true, members: ['me'] },
  { id: 'mkt', name: 'Advisory', key: 'ADV', joined: true, members: ['me', 'ln'] },
]
const people = [{ id: 'me', name: 'Minh', email: 'minh@example.com' }, { id: 'ln', name: 'Lan', email: 'lan@example.com' }]
const projects = [{ id: 'launch', name: 'Launch', team: 'mkt' }, { id: 'follow', name: 'Follow up', team: 'cl' }]
const issues = [
  { id: 'ADV-7', title: 'Email', team: 'mkt', project: 'launch', status: 'in-review', assignee: 'me', dueSort: 14 },
  { id: 'ADV-9', title: 'Ads', team: 'mkt', project: 'launch', status: 'done', assignee: 'ln', dueSort: 17 },
  { id: 'ADV-10', title: 'Post', team: 'mkt', project: 'launch', status: 'canceled' },
  { id: 'CL-1', title: 'Invoice', team: 'cl', project: 'follow', status: 'backlog', dueSort: 24 },
  { id: 'CL-2', title: 'Billing', team: 'cl', status: 'backlog', importedPrivate: true },
] as Issue[]
const documents = [
  { id: 'brief', title: 'Brief', owner: 'ln', project: 'launch', access: [{ person: 'me', role: 'Can view' }] },
  { id: 'draft', title: 'Notes', owner: 'me', visibility: 'Only you', draft: true },
  { id: 'private', owner: 'ln', visibility: 'Restricted', team: 'mkt', access: [{ person: 'ln', role: 'Owner' }] },
  { id: 'manual', title: 'Manual', owner: 'ln', unlisted: true, visibility: 'Workspace', access: [] },
]
const state = asState({ session, teams, people, issues, projects, documents, labels: [], updates: [], reviews: [], automationRuns: {}, savedViews: [] })
const ids = (rows: readonly { id: string }[]) => rows.map(r => r.id)

test('issue creation uses the current list, project and explicit column defaults', () => {
  const defaults = (path: string, query: Record<string, string> = {}, options?: Options) => issueDefaults(state, { path, query }, options)
  assert.equal(defaults('/issues').assignee, 'me')
  assert.equal(defaults('/issues', { tab: 'created' }).assignee, null)
  assert.equal(defaults('/issues', {}, { assignee: null }).assignee, null)
  assert.equal(defaults('/team/mkt/issues', { tab: 'active' }).status, 'todo')
  assert.equal(defaults('/team/mkt/issues', { view: 'board' }).status, 'todo')
  assert.equal(defaults('/team/mkt/issues', { tab: 'all' }).status, 'backlog')
  assert.deepEqual(defaults('/project/launch', { tab: 'issues' }), { team: 'mkt', status: 'backlog', assignee: null, project: 'launch' })
  assert.equal(defaults('/person/ln').assignee, 'ln')
})

test('in a workspace with one human member, every new work item is assigned to that person', () => {
  const solo = asState({ ...state, people: [people[0]] })
  const defaults = (path: string, query: Record<string, string> = {}, options?: Options) => issueDefaults(solo, { path, query }, options)
  for (const path of ['/issues', '/team/mkt/issues', '/project/launch', '/issue/ADV-7', '/view/none'])
    assert.equal(defaults(path, { tab: 'all' }).assignee, 'me', path)
  assert.equal(defaults('/issues', {}, { assignee: null }).assignee, null)
})

test('the Assigned tab and a person page each keep their own default', () => {
  const at = (s: AppState, path: string) => issueDefaults(s, { path, query: { tab: 'assigned' } }).assignee
  assert.equal(at(state, '/person/ln'), 'ln')
  assert.equal(at(state, '/issues'), 'me')
})

test('deletion reserves the issue number, clears related queues and limits Undo to its workspace', () => {
  const issue = issues[2]!, child = { ...issues[0]!, parent: issue.id }
  const s = asState({
    ...state, session: { ...session, workspace: 'a' }, issues: [issue, child],
    activity: { [issue.id]: ['changed'] }, inbox: [{ issue: issue.id, read: false }],
    runs: [{ issue: issue.id }], agentSessions: [{ id: 'ses-1', issue: issue.id }], reviews: [{ issue: issue.id }], favorites: [{ kind: 'issue', id: issue.id }],
  })
  const { changes, restore } = detachIssue(s, issue)
  const next = { ...s, ...changes }
  assert.deepEqual(ids(next.issues), [child.id])
  assert.equal(next.issues[0]!.parent, null)
  assert.equal(next.inboxUnread, 0)
  assert.deepEqual(next.runs, [])
  assert.deepEqual(next.agentSessions, [])
  assert.deepEqual(next.reviews, [])
  assert.equal(issueIdSource(next)('mkt'), 'ADV-11')
  assert.equal(restore(asState({ ...next, session: { workspace: 'b' } })), null)
  const restored = restore(asState({ ...next, issues: [...next.issues, { id: 'ADV-11' }] }))!
  assert.deepEqual(ids(restored.issues!), ['ADV-10', 'ADV-7', 'ADV-11'])
  assert.equal(restored.issues![1]!.parent, issue.id)
  assert.deepEqual(restored.reviews, s.reviews)
  assert.deepEqual(restored.agentSessions, s.agentSessions)
  assert.equal(restored.inboxUnread, 1)
  assert.equal(restore({ ...next, ...restored }), null)
})

test('an issue made again leaves the number of one deleted here free, so that Undo still brings it back', () => {
  const live = { id: 'ADV-12', title: 'Lease', team: 'mkt' } as Issue
  const s = asState({ session: { ...session, workspace: 'a' }, teams, issues: [live, ...issues], activity: {}, inbox: [], runs: [], agentSessions: [], reviews: [], favorites: [] })
  assert.equal(issueIdSource(s)('mkt'), 'ADV-13')
  const { changes, restore } = detachIssue(s, live)
  const next = { ...s, ...changes }
  const id = issueIdSource(next)('mkt')
  assert.equal(id, 'ADV-13')
  assert.deepEqual(ids(restore(asState({ ...next, issues: [{ id }, ...next.issues] }))!.issues!).slice(0, 2), ['ADV-12', 'ADV-13'])
})

test('a new label or project id keeps the words of its name, accents folded', async () => {
  const { labelId, projectId } = await import('./creation.ts')
  assert.equal(labelId('Đối tác', []), 'doi-tac')
  assert.equal(projectId('Đối tác', []), 'doi-tac')
  assert.equal(labelId('UI', []), 'ui')
  assert.equal(projectId('UI', []), 'ui')
  assert.equal(labelId('!!!', []), 'label')
  assert.equal(projectId('!!!', []), 'project')
})

test('an id made from a long name is one the server takes', async () => {
  const { labelId, projectId } = await import('./creation.ts')
  for (const id of [labelId('Quarterly plan '.repeat(40), []), projectId('Quarterly plan '.repeat(40), [])]) assert.match(id, /^[a-z-]{1,99}[a-z]$/)
})

test('an id made from a long name that is already taken gets the next number and still fits', async () => {
  const { labelId, projectId } = await import('./creation.ts')
  for (const idOf of [labelId, projectId]) {
    const first = idOf('a'.repeat(400), [])
    const second = idOf(`${'a'.repeat(400)} b`, [{ id: first }])
    assert.equal(second, `${first}-2`)
    assert.ok(second.length <= 128)
  }
})

test('an id made by the old rule stays as it is and a new one does not take it', async () => {
  const { projectId } = await import('./creation.ts')
  const old = [{ id: 'i-t-c', name: 'Đối tác' }]
  assert.equal(projectId('Đối tác', old), 'doi-tac')
  assert.deepEqual(old, [{ id: 'i-t-c', name: 'Đối tác' }])
})

test('a new label or project whose id is taken gets the next number, like teams', async () => {
  const { labelId, projectId } = await import('./creation.ts')
  assert.equal(projectId('Q1 launch', [{ id: 'q1-launch' }]), 'q1-launch-2')
  assert.equal(labelId('Q1 launch', [{ id: 'q1-launch' }]), 'q1-launch-2')
  assert.equal(projectId('Q1 launch', [{ id: 'q1-launch' }, { id: 'q1-launch-2' }]), 'q1-launch-3')
  assert.equal(labelId('Q1 launch', [{ id: 'q1-launch' }, { id: 'q1-launch-2' }]), 'q1-launch-3')
  assert.equal(projectId('', [{ id: 'project' }]), 'project-2')
  assert.equal(labelId('', [{ id: 'label' }]), 'label-2')
})

test('an item or a comment from a channel counts as someone else’s, unless the server says it is not', () => {
  const source = { kind: 'email' }
  assert.deepEqual([{}, { outside: true }, { source }, { source, outside: false }, { outside: false }].map(isOutside), [false, true, true, false, false])
})

test('a copy of an item keeps its words, its place and its marks, and nothing else', () => {
  const kept = { team: 'cl', title: 'VAT', description: 'Due soon', priority: 'high', assignee: 'ln', labels: ['tax'], project: 'follow', parent: 'CL-1' }
  const original: Issue = {
    ...kept, id: 'CL-9', status: 'done', creator: 'ln', due: 'Jan 20', dueSort: 20, dueDate: '2027-01-20', created: 'Jan 3', createdAt: '2027-01-03T09:00:00.000Z', finishedAt: '2027-01-12T09:00:00.000Z', changedAt: '2027-01-12T09:00:00.000Z', subscribed: false,
    drafts: [{ name: 'Letter', revision: 2 }], reviewers: [], links: ['doc-1'], files: [], reactions: { '👍': ['ln'] }, build: { agent: 'claude', model: null, at: 'now' }, delegate: 'legan',
    declined: { reason: 'Twice' }, web: { by: 'me', at: 'now' }, document: 'doc-1',
  }
  assert.deepEqual(copyOf(original), { ...kept, due: '2027-01-20' })
})

test('a copy of an item keeps the marks “from outside” and “private import”', () => {
  const source = { kind: 'telegram', from: 'an', name: null, message: 'm-1', at: 'now' }
  const marksOf = (more: Partial<Issue>) => {
    const { outside, importedPrivate } = copyOf({ id: 'CL-1', team: 'cl', title: 'VAT', status: 'todo', priority: 'none', assignee: null, creator: null, labels: [], ...more })
    return [outside, importedPrivate]
  }
  assert.deepEqual(marksOf({ source, outside: false }), [undefined, undefined])
  assert.deepEqual(marksOf({ source }), [true, undefined])
  assert.deepEqual(marksOf({ outside: true, importedPrivate: true }), [true, true])
  assert.deepEqual(marksOf({}), [undefined, undefined])
})

test('a new issue from a comment is marked by who wrote the words', () => {
  const source = { kind: 'telegram', from: 'an' }
  const marked = (comment: object, onMarked: boolean) => isSaidByOther({ who: null, ...comment }, onMarked, 'me')
  assert.deepEqual([marked({ source, outside: false }, false), marked({ source, outside: false }, true), marked({ who: 'me' }, true)], [false, false, false])
  assert.deepEqual([marked({ source }, false), marked({ source, outside: true }, false), marked({ who: 'legan' }, true)], [true, true, true])
  assert.equal(marked({ who: 'legan' }, false), false)
})

test('a branch name keeps the words of a title and never ends with a hyphen', () => {
  assert.equal(branchName('Đạt', 'ADV-1', 'Đề nghị phê duyệt hồ sơ'), 'dat/adv-1-de-nghi-phe-duyet-ho-so')
  assert.equal(branchName('Minh', 'ADV-2', 'Đối chiếu công nợ quý bốn với khách mua lớn'), 'minh/adv-2-doi-chieu-cong-no-quy-bon-voi-khach-mua')
  assert.equal(branchName('Minh', 'ADV-3', '年度報告 🎉'), 'minh/adv-3')
  assert.equal(branchName(undefined, 'ADV-4', 'Email'), 'me/adv-4-email')
})

test('beside others the server takes chats, reviews, comments and history along, so the page sends none of them', () => {
  const issue = issues[2]!
  const s = asState({
    session: { ...session, workspace: 'a' }, workspace: { isShared: true }, issues: [issue], activity: { [issue.id]: ['changed'] }, inbox: [{ issue: issue.id, read: false }],
    runs: [{ issue: issue.id }], agentSessions: [{ id: 'ses-1', issue: issue.id }], reviews: [{ issue: issue.id }], favorites: [],
  })
  const { changes, restore } = detachIssue(s, issue)
  const left = ['activity', 'runs', 'agentSessions', 'reviews', 'reviewsPending']
  assert.deepEqual(left.filter(key => key in changes), [])
  assert.deepEqual([changes.issues, changes.inbox, changes.inboxUnread], [[], [], 0])
  const back = restore({ ...s, ...changes })!
  assert.deepEqual(left.filter(key => key in back), [])
  assert.deepEqual([ids(back.issues!), back.inboxUnread], [[issue.id], 1])
})
