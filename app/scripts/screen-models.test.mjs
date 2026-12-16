import test from 'node:test'
import assert from 'node:assert/strict'
import { issueDefaults } from '../src/pages/issue/creation.js'
import { detachIssue } from '../src/pages/issue/lifecycle.js'
import { canAgentRead, issueIdSource, reviewIndex } from '../src/pages/issue/fields.js'
import { documentRole, canEditDocument, documentsForTab, documentScope, deleteSnapshot, recentDeletions, restoreSnapshot } from '../src/pages/workspace/documents/documentState.js'
import { projectsWithProgress } from '../src/pages/workspace/projectProgress.js'
import { draftDiff, diffBodies } from '../src/pages/reviews/revisions.js'
import { matchingRows } from '../src/pages/org/viewRules.js'
import { automationSources, sample, runAutomation, runStatus } from '../src/pages/org/automationModel.js'
import { parseCsv, guessAll, mapRows, importedIssues } from '../src/pages/settings/importRows.js'

const session = { me: 'me' }
const teams = [
  { id: 'cl', name: 'Client work', key: 'CL', joined: true, members: ['me'] },
  { id: 'mkt', name: 'Marketing', key: 'MKT', joined: true, members: ['me', 'ln'] },
]
const people = [{ id: 'me', name: 'Minh', email: 'minh@example.com' }, { id: 'ln', name: 'Lan', email: 'lan@example.com' }]
const projects = [{ id: 'launch', name: 'Launch', team: 'mkt' }, { id: 'follow', name: 'Follow up', team: 'cl' }]
const issues = [
  { id: 'MKT-7', title: 'Email', team: 'mkt', project: 'launch', status: 'in-review', assignee: 'me', dueSort: 14 },
  { id: 'MKT-9', title: 'Ads', team: 'mkt', project: 'launch', status: 'done', assignee: 'ln', dueSort: 17 },
  { id: 'MKT-10', title: 'Post', team: 'mkt', project: 'launch', status: 'canceled' },
  { id: 'CL-1', title: 'Invoice', team: 'cl', project: 'follow', status: 'backlog', dueSort: 24 },
  { id: 'CL-2', title: 'Billing', team: 'cl', status: 'backlog', importedPrivate: true },
]
const documents = [
  { id: 'brief', title: 'Brief', owner: 'ln', project: 'launch', access: [{ person: 'me', role: 'Can view' }] },
  { id: 'draft', title: 'Notes', owner: 'me', visibility: 'Only you', draft: true },
  { id: 'private', owner: 'ln', visibility: 'Restricted', team: 'mkt', access: [{ person: 'ln', role: 'Owner' }] },
  { id: 'manual', title: 'Manual', owner: 'ln', unlisted: true, visibility: 'Workspace', access: [] },
]
const state = { session, teams, people, issues, projects, documents, labels: [], updates: [], reviews: [], automationRuns: {}, savedViews: [] }
const ids = rows => rows.map(r => r.id)

test('document visibility, direct shares, recent pins and team scope are independent', () => {
  const list = (tab, team) => ids(documentsForTab({ ...state, me: 'me' }, tab, team))
  assert.deepEqual(list('recent'), ['brief', 'draft'])
  assert.deepEqual(list('shared'), ['brief'])
  assert.deepEqual(list('mine'), ['draft'])
  assert.deepEqual(list('team', 'mkt'), ['brief'])
  assert.equal(documentRole(documents[2], 'me'), null)
  assert.equal(canEditDocument(documents[0], 'me'), false)
  assert.equal(canEditDocument(documents[1], 'me'), true)
  const changed = documents.map(d => ({ ...d, pinned: true }))
  assert.deepEqual(ids(documentsForTab({ ...state, documents: changed, me: 'me' }, 'recent')), ['brief', 'draft', 'manual'])
})

test('explicit document location takes precedence over the default access setting', () => {
  assert.equal(documentScope({}, teams).draft, true)
  assert.equal(documentScope({}, teams, 'Team').team, 'cl')
  assert.equal(documentScope({ team: 'mkt' }, teams, 'Workspace').team, 'mkt')
  assert.equal(documentScope({ scope: 'workspace' }, teams, 'Only me').visibility, 'Workspace')
})

test('issue creation uses the current list, project and explicit column defaults', () => {
  const defaults = (path, query = {}, options) => issueDefaults(state, { path, query }, options)
  assert.equal(defaults('/issues').assignee, 'me')
  assert.equal(defaults('/issues', { tab: 'created' }).assignee, null)
  assert.equal(defaults('/issues', {}, { assignee: null }).assignee, null)
  assert.equal(defaults('/team/mkt/issues', { tab: 'active' }).status, 'todo')
  assert.equal(defaults('/team/mkt/issues', { view: 'board' }).status, 'todo')
  assert.equal(defaults('/team/mkt/issues', { tab: 'all' }).status, 'backlog')
  assert.deepEqual(defaults('/project/launch', { tab: 'issues' }), { team: 'mkt', status: 'backlog', assignee: null, project: 'launch' })
  assert.equal(defaults('/person/ln').assignee, 'ln')
})

test('a canceled issue stays in the count and an in-review issue contributes to active progress', () => {
  const [launch, follow] = projectsWithProgress(projects, issues)
  assert.equal(launch.issues, 3)
  assert.equal(launch.progress, 50)
  assert.deepEqual(launch.counts, { done: 1, active: 1, todo: 0 })
  assert.equal(follow.progress, 0)
  assert.equal(projectsWithProgress(projects, [issues[2]])[0].progress, 0)
})

test('saved views combine alternatives within fields and require every field', () => {
  const match = (...rules) => ids(matchingRows(issues, rules, 'me', i => i.id === 'MKT-7'))
  assert.deepEqual(match('team:cl', 'team:mkt', 'assignee:me', 'assignee:none', 'status:open'), ['MKT-7', 'CL-1', 'CL-2'])
  assert.deepEqual(match('due:before', 'group:owner'), ['MKT-7', 'MKT-9'])
  assert.deepEqual(match('due:january', 'project:follow'), ['CL-1'])
  assert.deepEqual(match('review:waiting'), ['MKT-7'])
})

test('issue review filters follow the real review and agent session instead of the issue status', () => {
  const pending = { issue: 'MKT-7', status: 'ready', creator: 'ln', owner: 'ln', reviewers: [{ person: 'me', requested: true }] }
  const draft = { ...pending, issue: 'CL-1', status: 'needs-input', owner: 'me', rev: 1, revisions: [{ n: 1, by: 'legan' }] }
  const running = [{ issue: 'CL-2', runs: [{ state: 'done' }, { state: 'running' }] }, { issue: 'CL-3', runs: [{ state: 'done' }] }]
  const index = reviewIndex([pending, draft], running, 'me')
  assert.deepEqual([...index.get('MKT-7').states], ['ready', 'waiting'])
  assert.equal(index.get('MKT-7').by, 'ln')
  assert.deepEqual([...index.get('CL-1').states], ['input', 'waiting'])
  assert.equal(index.get('CL-1').by, 'legan')
  assert.deepEqual([...index.get('CL-2').states], ['drafting'])
  assert.equal(index.get('CL-3'), undefined)
  assert.deepEqual([...reviewIndex([{ ...pending, status: 'approved' }], [], 'me').get('MKT-7').states], ['approved'])
  assert.deepEqual(ids(matchingRows([...issues, { id: 'old', dueSort: 6 }, { id: 'next', dueSort: 18 }], ['due:week'], 'me')), ['MKT-7', 'MKT-9'])
})

test('Work diffs and review comparisons follow the selected revision and proposed changes', () => {
  const review = { rev: 1, revisions: [{ n: 1, body: 'Hi,\n\nAsk for the brief.\n\nLan' }] }
  assert.equal(draftDiff(review), null)
  review.proposal = { n: 2, body: 'Hi,\n\nSend the brief.\n\nLan' }
  const result = draftDiff(review)
  assert.equal(result.from, 1)
  assert.equal(result.to, 2)
  assert.deepEqual(result.hunks[0].lines.slice(2, 4), [
    { type: 'remove', oldNum: 3, text: 'Ask for the brief.' },
    { type: 'add', newNum: 3, text: 'Send the brief.' },
  ])
  assert.deepEqual(diffBodies('Hi.\nThanks.', 'Hello.\nThanks.'), { removed: ['Hi.'], added: ['Hello.'], same: ['Thanks.'] })
  assert.deepEqual(diffBodies('Original', 'Revised').added, ['Revised'])
})

test('deletion reserves the issue number, clears related queues and limits Undo to its workspace', () => {
  const issue = issues[2], child = { ...issues[0], parent: issue.id }
  const s = {
    ...state, session: { ...session, workspace: 'a' }, issues: [issue, child],
    activity: { [issue.id]: ['changed'] }, inbox: [{ issue: issue.id, read: false }],
    runs: [{ issue: issue.id }], agentSessions: [{ id: 'ses-1', issue: issue.id }], reviews: [{ issue: issue.id }], favorites: [{ kind: 'issue', id: issue.id }],
  }
  const { changes, restore } = detachIssue(s, issue)
  const next = { ...s, ...changes }
  assert.deepEqual(ids(next.issues), [child.id])
  assert.equal(next.issues[0].parent, null)
  assert.equal(next.inboxUnread, 0)
  assert.deepEqual(next.runs, [])
  assert.deepEqual(next.agentSessions, [])
  assert.deepEqual(next.reviews, [])
  assert.equal(issueIdSource(next)('mkt'), 'MKT-11')
  assert.equal(restore({ ...next, session: { workspace: 'b' } }), null)
  const restored = restore({ ...next, issues: [...next.issues, { id: 'MKT-11' }] })
  assert.deepEqual(ids(restored.issues), ['MKT-10', 'MKT-7', 'MKT-11'])
  assert.equal(restored.issues[1].parent, issue.id)
  assert.deepEqual(restored.reviews, s.reviews)
  assert.deepEqual(restored.agentSessions, s.agentSessions)
  assert.equal(restored.inboxUnread, 1)
  assert.equal(restore({ ...next, ...restored }), null)
})

test('CSV maps quoted fields and preserves corrected owner, date, priority and team', () => {
  const [header, ...rows] = parseCsv('Task,Owner,Team,Description,Due date,Priority\r\n"Plan, review",LAN@EXAMPLE.COM,Marketing,"one\ntwo",2027-01-16,High\r\n"Say ""hi""",,CL,,2027-02-01,Urgent\nFollow,me,mkt,,2027-02-29,none')
  const { ready, skipped } = mapRows(rows, guessAll(header), { ...state, defaultTeam: teams[0] })
  assert.deepEqual(skipped.map(s => s.error), ['Missing owner', 'Use YYYY-MM-DD for the due date'])
  const made = importedIssues(state, [...ready, { ...skipped[0], assignee: 'ln' }, ...ready], 'me')
  assert.deepEqual(ids(made), ['MKT-11', 'CL-3', 'MKT-12'])
  assert.equal(made[0].title, 'Plan, review')
  assert.equal(made[0].description, 'one\ntwo')
  assert.equal(made[1].title, 'Say "hi"')
  assert.equal(made[1].assignee, 'ln')
  assert.equal(made[1].priority, 'urgent')
  assert.equal(made[1].due, 'Feb 1')
  assert.equal(canAgentRead(made[1]), false)
  assert.equal(canAgentRead({ ...made[1], project: 'follow' }), true)
  assert.throws(() => parseCsv('Title\n"unclosed'), /closing quote/)
})

test('an ambiguous or invalid CSV field never silently assigns the wrong person or team', () => {
  const result = mapRows([['', 'me', 'cl'], ['A', 'Lan', 'cl'], ['B', 'me', 'unknown'], ['C', 'me', 'cl', 'wrong']],
    ['Title', 'Owner', 'Team', 'Priority'], { teams, people: [...people, { name: 'Lan', id: 'other' }] })
  assert.equal(result.ready.length, 0)
  assert.deepEqual(result.skipped.map(s => s.error), ['Missing title', 'Unknown owner', 'Unknown team', 'Unknown priority'])
})

test('an automation uses stable source IDs, excludes private imports and opens the exact review', () => {
  const a = { id: 'weekly', team: 'cl', sources: ['issues'], owner: 'me', reviewer: 'ln', name: 'Weekly', runs: 0 }
  const workspace = { ...state, automations: [a] }
  assert.ok(!automationSources(workspace, 'mkt').some(([id]) => id === 'doc:private'))
  assert.equal(sample(a, workspace).items, 1)
  const updates = runAutomation(workspace, a, { id: 'run-1', date: 'Today', time: '9:00 AM' })
  const [run] = updates.automationRuns.weekly
  assert.equal(updates.reviews[0].id, run.reviewId)
  assert.equal(updates.reviews[0].owner, 'ln')
  assert.equal(updates.reviewsPending, 0)
  assert.equal(runStatus(run, updates.reviews), 'Needs review')
  assert.equal(runStatus(run, [{ id: run.reviewId, status: 'sent' }]), 'Sent')
  const empty = runAutomation(workspace, { ...a, sources: ['project:removed'] }, { id: 'run-2' })
  assert.equal(empty.reviews, undefined)
  assert.equal(empty.automationRuns.weekly[0].items, 0)
})

test('private document recovery respects membership, expiry, relationships and repeated restores', () => {
  const s = {
    ...state, session: { me: 'me', workspace: 'demo' }, deletedDocuments: [],
    documents: [...documents, { id: 'page', parent: 'draft', owner: 'me' }],
    pins: ['brief', 'draft', 'manual'], library: [{ id: 'slot', doc: 'draft' }],
    projects: [{ id: 'launch', resources: ['draft'] }],
  }
  const entry = deleteSnapshot(s, 'draft', 0)
  assert.equal(entry.personal, true)
  assert.equal(deleteSnapshot(s, 'brief'), null)
  assert.equal(deleteSnapshot(s, 'manual'), null)
  assert.equal(deleteSnapshot({ ...s, documents: [{ ...documents[1], team: 'mkt' }] }, 'draft').personal, false)
  const deleted = {
    ...s, documents: [{ id: 'page', owner: 'me' }], deletedDocuments: [entry],
    pins: ['brief', 'manual'], library: [], projects: [{ id: 'launch', resources: [] }],
  }
  assert.equal(recentDeletions(deleted, 1).length, 1)
  assert.deepEqual(recentDeletions(deleted, 30 * 86400000), [])
  assert.equal(restoreSnapshot(deleted, entry, 31 * 86400000), null)
  assert.equal(restoreSnapshot({ ...deleted, session: { me: 'me', workspace: 'other' } }, entry, 1), null)
  assert.equal(restoreSnapshot({ ...deleted, session: { me: 'ln', workspace: 'demo' } }, entry, 1), null)
  const next = { ...deleted, ...restoreSnapshot(deleted, entry, 1) }
  assert.deepEqual(next.pins, s.pins)
  assert.deepEqual(next.library, s.library)
  assert.deepEqual(next.projects, s.projects)
  assert.equal(next.documents[1].parent, 'draft')
  assert.equal(restoreSnapshot(next, entry, 2), null)
})
