import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Issue } from '../../../../shared/index.ts'
import { drive, emptyWorkspace, items } from '../../lib/testing/drivePage.ts'

const { update } = await import('../../lib/store.ts')
const { getRoute, navigate } = await import('../../lib/router.ts')
const { useProjectIssues } = await import('./ProjectIssues.tsx')

test('in the issues of a project J and K go on from the place of an issue that has left the list', () => {
  const { team } = emptyWorkspace()
  const ids = Array.from({ length: 9 }, (_, i) => `FIN-${i + 1}`)
  const issues = ids.map((id): Issue => ({ id, team, title: `Đặt bàn ${id}`, status: 'todo', priority: 'none', assignee: null, creator: null, labels: [], project: 'p', created: '2026-12-01' }))
  update({ issues })
  navigate('/project/p?tab=issues')
  const page = drive(function Shown() { return useProjectIssues({ id: 'p', name: 'Xưởng', team }, { active: true }).body }, {})
  const rows = () => [...items(page.shown())].map(item => item.props).filter(props => props?.['issue'])
  const idOf = (props: Record<string, unknown> | undefined) => (props?.['issue'] as Issue | undefined)?.id
  const here = () => idOf(rows().find(props => props?.['focused']))
  for (let i = 0; i < 5; i++) page.press('j')
  const [before, at, after] = rows().slice(3, 6).map(idOf)
  assert.equal(here(), at)
  update({ issues: issues.filter(i => i.id !== at) })
  assert.equal(here(), undefined)
  page.press('Enter')
  assert.equal(getRoute().path, '/project/p')
  page.press('j')
  assert.equal(here(), after)
  update({ issues: issues.filter(i => i.id !== at && i.id !== after) })
  page.press('k')
  assert.equal(here(), before)
})
