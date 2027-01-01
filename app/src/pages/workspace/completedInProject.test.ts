import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import type { Issue, IssueListPrefs } from '../../../../shared/index.ts'
import type { AppState } from '../../lib/store.ts'
import { drive, emptyWorkspace } from '../../lib/testing/drivePage.ts'

const { todayDay } = await import('../../lib/issueFields.ts')
const { update } = await import('../../lib/store.ts')
const { useProjectIssues } = await import('./ProjectIssues.tsx')

function rows(prefs: object): string[] {
  update(s => ({ issuesList: { ...s.issuesList, prefs: { 'project:p': prefs as IssueListPrefs } } as AppState['issuesList'] }))
  let listed: string[] = []
  const page = drive(function List(p: { id: string; name: string; team: string }) { listed = useProjectIssues(p, { active: false }).issues.map(i => i.id); return null }, { id: 'p', name: 'Xưởng Mộc', team: 'fin' })
  page.leave()
  return listed
}

beforeEach(() => {
  const { team } = emptyWorkspace()
  const today = todayDay()
  const issue = (id: string, more: Partial<Issue>): Issue => ({ id, team, title: 'Đặt hàng: bàn ghế', status: 'todo', priority: 'none', assignee: null, creator: null, labels: [], project: 'p', ...more })
  update({ issues: [
    issue('OPEN-1', { dueSort: today + 1 }), issue('OPEN-2', { dueSort: today + 2 }),
    issue('OLD', { status: 'done', dueSort: today - 40, finishedAt: new Date(Date.now() - 40 * 86_400_000).toISOString() }), issue('NEW', { status: 'done', dueSort: today + 3, finishedAt: new Date().toISOString() }),
  ] })
})

test('Completed issues in the list of a project keeps the finished issues of the chosen time', () => {
  const finished = (prefs: object) => rows(prefs).filter(id => !id.startsWith('OPEN'))
  assert.deepEqual([{}, { completed: 'all' }, { completed: 'week' }, { completed: 'none' }].map(finished), [['OLD', 'NEW'], ['OLD', 'NEW'], ['NEW'], []])
  assert.deepEqual(rows({ completed: 'none' }), ['OPEN-1', 'OPEN-2'])
})

test('a choice about finished issues that was kept as yes or no still holds in the list of a project', () => {
  assert.deepEqual(rows({ completed: true }), ['OLD', 'OPEN-1', 'OPEN-2', 'NEW'])
  assert.deepEqual(rows({ completed: false }), ['OPEN-1', 'OPEN-2'])
})

test('the list of a project turns around for descending and puts the last finished issue first by recency', () => {
  assert.deepEqual(rows({ orderDirection: 'desc' }), ['NEW', 'OPEN-2', 'OPEN-1', 'OLD'])
  assert.deepEqual(rows({ completedByRecency: true }), ['NEW', 'OPEN-1', 'OPEN-2', 'OLD'])
})
