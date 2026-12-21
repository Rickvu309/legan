import test from 'node:test'
import assert from 'node:assert/strict'
import { projectsWithProgress } from './projectProgress.ts'

const projects = [{ id: 'launch', name: 'Launch', team: 'mkt' }, { id: 'follow', name: 'Follow up', team: 'cl' }]
const issues = [
  { id: 'MKT-7', title: 'Email', team: 'mkt', project: 'launch', status: 'in-review', assignee: 'me', dueSort: 14 },
  { id: 'MKT-9', title: 'Ads', team: 'mkt', project: 'launch', status: 'done', assignee: 'ln', dueSort: 17 },
  { id: 'MKT-10', title: 'Post', team: 'mkt', project: 'launch', status: 'canceled' },
  { id: 'CL-1', title: 'Invoice', team: 'cl', project: 'follow', status: 'backlog', dueSort: 24 },
  { id: 'CL-2', title: 'Billing', team: 'cl', status: 'backlog', importedPrivate: true },
]

test('a canceled issue stays in the count and an in-review issue contributes to active progress', () => {
  const [launch, follow] = projectsWithProgress(projects, issues)
  assert.ok(launch && follow)
  assert.equal(launch.issues, 3)
  assert.equal(launch.progress, 50)
  assert.deepEqual(launch.counts, { done: 1, active: 1, todo: 0 })
  assert.equal(follow.progress, 0)
  assert.equal(projectsWithProgress(projects, issues.slice(2, 3))[0]?.progress, 0)
})
