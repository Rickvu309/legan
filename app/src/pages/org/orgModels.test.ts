import test from 'node:test'
import assert from 'node:assert/strict'
import type { Doc, Review, ReviewReviewer, SessionRun } from '../../../../shared/index.ts'
import { reviewIndex } from '../../lib/issueFields.ts'
import { teamMemberships } from './teamMemberships.ts'
import { matchingRows } from './viewRules.ts'
import { automationSources, sample, runAutomation, runStatus } from './automationModel.ts'

const session = { me: 'me', alone: false }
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
]
const documents: (Pick<Doc, 'id' | 'title'> & Partial<Doc>)[] = [
  { id: 'brief', title: 'Brief', owner: 'ln', project: 'launch', access: [{ person: 'me', role: 'Can view' }] },
  { id: 'draft', title: 'Notes', owner: 'me', visibility: 'Only you', draft: true },
  { id: 'private', title: 'Private', owner: 'ln', visibility: 'Restricted', team: 'mkt', access: [{ person: 'ln', role: 'Owner' }] },
  { id: 'manual', title: 'Manual', owner: 'ln', unlisted: true, visibility: 'Workspace', access: [] },
]
const state = { session, teams, people, issues, projects, documents, labels: [], updates: [], reviews: [], automationRuns: {}, savedViews: [] }
const ids = (rows: readonly { id: string }[]) => rows.map(r => r.id)
const reviewer = (person: string): ReviewReviewer => ({ person, role: 'Owner', requested: true, decision: null })
const review = (fields: Pick<Review, 'issue' | 'status' | 'creator' | 'owner'> & Partial<Review>): Review => ({ id: fields.issue ?? '', kind: 'email', title: '', age: 0, reviewers: [], feedback: null, log: [], ...fields })
const sessionRun = (state: SessionRun['state']): SessionRun => ({ id: state, state, startedAt: '', agent: 'claude' })

test('members count each active team once, including after memberships change', () => {
  let reads = 0
  const extra = { id: 'extra', get members() { reads++; return ['ln', 'ln', 'constructor'] } }
  const groups = [...teams, extra, { id: 'old', archived: true, members: ['me', 'inactive'] }]
  const members = [...people, { id: 'constructor' }, { id: 'inactive' }, { id: 'new' }]
  const before = teamMemberships(groups)
  assert.deepEqual(ids(before.live), ['cl', 'mkt', 'extra'])
  assert.deepEqual(members.map(before.teamsOf), [2, 2, 1, 0, 0])
  assert.equal(reads, 1)
  const after = teamMemberships(groups.map(t => t.id === 'mkt' ? { ...t, members: ['new'] } : t))
  assert.deepEqual(members.map(after.teamsOf), [1, 1, 1, 0, 1])
  assert.deepEqual(members.map(before.teamsOf), [2, 2, 1, 0, 0])
  assert.equal(reads, 2)
})

test('saved views combine alternatives within fields and require every field', () => {
  const match = (...rules: string[]) => ids(matchingRows(issues, rules, 'me', i => i.id === 'ADV-7'))
  assert.deepEqual(match('team:cl', 'team:mkt', 'assignee:me', 'assignee:none', 'status:open'), ['ADV-7', 'CL-1', 'CL-2'])
  assert.deepEqual(match('due:before', 'group:owner'), ['ADV-7', 'ADV-9'])
  assert.deepEqual(match('due:january', 'project:follow'), ['CL-1'])
  assert.deepEqual(match('review:waiting'), ['ADV-7'])
})

test('issue review filters follow the real review and agent session instead of the issue status', () => {
  const pending = review({ issue: 'ADV-7', status: 'ready', creator: 'ln', owner: 'ln', reviewers: [reviewer('me')] })
  const draft = review({ ...pending, issue: 'CL-1', status: 'needs-input', owner: 'me', rev: 1, revisions: [{ n: 1, by: 'legan', at: '', body: '' }] })
  const running = [{ issue: 'CL-2', runs: [sessionRun('done'), sessionRun('running')] }, { issue: 'CL-3', runs: [sessionRun('done')] }]
  const index = reviewIndex([pending, draft], running, 'me')
  assert.deepEqual([...index.get('ADV-7')!.states], ['ready', 'waiting'])
  assert.equal(index.get('ADV-7')!.by, 'ln')
  assert.deepEqual([...index.get('CL-1')!.states], ['input', 'waiting'])
  assert.equal(index.get('CL-1')!.by, 'legan')
  assert.deepEqual([...index.get('CL-2')!.states], ['drafting'])
  assert.equal(index.get('CL-3'), undefined)
  assert.deepEqual([...reviewIndex([{ ...pending, status: 'approved' }], [], 'me').get('ADV-7')!.states], ['approved'])
  assert.deepEqual(ids(matchingRows([...issues, { id: 'old', dueSort: 6 }, { id: 'next', dueSort: 18 }], ['due:week'], 'me')), ['ADV-7', 'ADV-9'])
})

test('an automation uses stable source IDs, excludes private imports and opens the exact review', () => {
  const a = { id: 'weekly', team: 'cl', sources: ['issues'], owner: 'me', reviewer: 'ln', name: 'Weekly', runs: 0 }
  const workspace = { ...state, automations: [a] }
  assert.ok(!automationSources(workspace, 'mkt').some(([id]) => id === 'doc:private'))
  assert.equal(sample(a, workspace).items, 1)
  const updates = runAutomation(workspace, a, { id: 'run-1', date: 'Today', time: '9:00 AM' })
  const [run] = updates.automationRuns['weekly']!
  assert.ok(run && updates.reviews)
  assert.equal(updates.reviews[0]!.id, run.reviewId)
  assert.equal(updates.reviews[0]!.owner, 'ln')
  assert.equal(updates.reviewsPending, 0)
  assert.equal(runStatus(run, updates.reviews), 'Needs review')
  assert.equal(runStatus(run, [{ id: run.reviewId!, status: 'sent' }]), 'Sent')
  const empty = runAutomation(workspace, { ...a, sources: ['project:removed'] }, { id: 'run-2', date: 'Today', time: '9:00 AM' })
  assert.equal(empty.reviews, undefined)
  assert.equal(empty.automationRuns['weekly']![0]!.items, 0)
})

test('a digest opens with the newest update, in whatever order they came', () => {
  const posted = (summary: string, date: string) => ({ kind: 'project' as const, target: 'launch', summary, date })
  const digest = sample({ team: 'mkt', sources: ['updates'], name: 'Weekly' }, { ...state, updates: [posted('Older', '2026-12-01T10:00:00.000Z'), posted('Newest', '2026-12-02T10:00:00.000Z')] })
  assert.match(JSON.stringify(digest), /Newest/)
  assert.doesNotMatch(JSON.stringify(digest), /Older/)
})

test('the overdue and this-month view rules count from the calendar day', () => {
  const rows = [{ id: 'late', dueSort: 6, status: 'todo' }, { id: 'late-done', dueSort: 6, status: 'done' }, { id: 'soon', dueSort: 20, status: 'todo' }, { id: 'feb', dueSort: 33, status: 'todo' }, { id: 'dec', dueSort: -11, status: 'todo' }]
  assert.deepEqual(matchingRows(rows, ['due:overdue'], 'me').map(r => r.id), ['late', 'dec'])
  assert.deepEqual(matchingRows(rows, ['due:month'], 'me').map(r => r.id), ['late', 'late-done', 'soon'])
})

test('a new team or automation id keeps the words of its name, accents folded', async () => {
  const { teamId, automationId } = await import('./ids.ts')
  assert.equal(teamId('Đối tác', []), 'doi-tac')
  assert.equal(automationId('Đối tác', []), 'doi-tac')
  assert.equal(teamId('UI', []), 'ui')
  assert.equal(automationId('UI', []), 'ui')
  assert.equal(teamId('!!!', []), 'team')
  assert.equal(automationId('!!!', []), 'automation')
  assert.equal(teamId('UI', [{ id: 'ui' }, { id: 'ui-2' }]), 'ui-3')
  assert.equal(automationId('UI', [{ id: 'ui' }]), 'ui-2')
  assert.equal(teamId('Đối tác', [{ id: 'i-t-c' }]), 'doi-tac')
})

test('a digest keeps the reviewer’s name and leaves an unavailable address blank', () => {
  const a = { id: 'weekly', team: 'cl', sources: ['issues'], owner: 'me', reviewer: 'ln', name: 'Weekly', runs: 0 }
  const workspace = { ...state, automations: [a], people: people.map(({ id, name }) => ({ id, name })) }
  const result = runAutomation(workspace, a, { id: 'run', date: 'Today', time: '9:00 AM' })
  const email = result.reviews?.[0]?.email
  assert.equal(email?.from, people[1]!.name)
  assert.equal(email?.fromAddress, '')
})
