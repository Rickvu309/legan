import test from 'node:test'
import assert from 'node:assert/strict'
import { canAgentRead } from '../../lib/issueFields.ts'
import { parseCsv, guessAll, mapRows, importedIssues } from './importRows.ts'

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
]
const documents = [
  { id: 'brief', title: 'Brief', owner: 'ln', project: 'launch', access: [{ person: 'me', role: 'Can view' }] },
  { id: 'draft', title: 'Notes', owner: 'me', visibility: 'Only you', draft: true },
  { id: 'private', owner: 'ln', visibility: 'Restricted', team: 'mkt', access: [{ person: 'ln', role: 'Owner' }] },
  { id: 'manual', title: 'Manual', owner: 'ln', unlisted: true, visibility: 'Workspace', access: [] },
]
const state = { session, teams, people, issues, projects, documents, labels: [], updates: [], reviews: [], automationRuns: {}, savedViews: [] }
const ids = (rows: readonly { id: string }[]) => rows.map(r => r.id)

test('CSV maps quoted fields and preserves corrected owner, date, priority and team', () => {
  const [header, ...rows] = parseCsv('Task,Owner,Team,Description,Due date,Priority\r\n"Plan, review",LAN@EXAMPLE.COM,Advisory,"one\ntwo",2027-01-16,High\r\n"Say ""hi""",,CL,,2027-02-01,Urgent\nFollow,me,mkt,,2027-02-29,none')
  const { ready, skipped } = mapRows(rows, guessAll(header!), { ...state, defaultTeam: teams[0] })
  assert.deepEqual(skipped.map(s => s.error), ['Missing owner', 'Use YYYY-MM-DD for the due date'])
  const made = importedIssues(state, [...ready, { ...skipped[0]!, assignee: 'ln' }, ...ready], 'me')
  assert.deepEqual(ids(made), ['ADV-11', 'CL-3', 'ADV-12'])
  assert.equal(made[0]!.title, 'Plan, review')
  assert.equal(made[0]!.description, 'one\ntwo')
  assert.equal(made[1]!.title, 'Say "hi"')
  assert.equal(made[1]!.assignee, 'ln')
  assert.equal(made[1]!.priority, 'urgent')
  assert.equal(made[1]!.due, 'Feb 1')
  assert.equal(canAgentRead(made[1]!), false)
  assert.equal(canAgentRead({ ...made[1]!, project: 'follow' }), true)
  assert.throws(() => parseCsv('Title\n"unclosed'), /closing quote/)
})

test('an ambiguous or invalid CSV field never silently assigns the wrong person or team', () => {
  const result = mapRows([['', 'me', 'cl'], ['A', 'Lan', 'cl'], ['B', 'me', 'unknown'], ['C', 'me', 'cl', 'wrong']],
    ['Title', 'Owner', 'Team', 'Priority'], { teams, people: [...people, { name: 'Lan', id: 'other' }] })
  assert.equal(result.ready.length, 0)
  assert.deepEqual(result.skipped.map(s => s.error), ['Missing title', 'Unknown owner', 'Unknown team', 'Unknown priority'])
})

test('a row with a title over the limit is imported with its title cut and its other fields whole', () => {
  const { ready } = mapRows([['a'.repeat(600), 'All of it', 'ADV']], ['Title', 'Description', 'Team'], { ...state, defaultTeam: teams[0] })
  const [made] = importedIssues(state, ready, 'me')
  assert.equal(made?.title, `${'a'.repeat(499)}…`)
  assert.equal(made?.description, 'All of it')
})
