import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Issue } from '../../../../shared/index.ts'
import { drive, emptyWorkspace, items } from '../../lib/testing/drivePage.ts'

const { update } = await import('../../lib/store.ts')
const { getRoute, navigate } = await import('../../lib/router.ts')
const { useProjectIssues } = await import('./ProjectIssues.tsx')

const ids = Array.from({ length: 9 }, (_, i) => `FIN-${i + 1}`)
let leave = () => {}

function projectList(view: 'list' | 'board' = 'list') {
  leave()
  const { team } = emptyWorkspace()
  const issues = ids.map((id): Issue => ({ id, team, title: `Đặt bàn ${id}`, status: 'todo', priority: 'none', assignee: null, creator: null, labels: [], project: 'p', created: '2026-12-01' }))
  update({ issues })
  update(s => ({ issuesList: { ...s.issuesList, prefs: { 'project:p': { view } } } }) as unknown as Partial<typeof s>)
  navigate('/project/p?tab=issues')
  let busy = false
  const page = drive(function Shown() {
    const list = useProjectIssues({ id: 'p', name: 'Xưởng', team }, { active: true })
    busy = list.busy
    return list.body
  }, {})
  leave = page.leave
  const parts = () => [...items(page.shown())].map(item => item.props)
  const rows = () => parts().filter(props => props?.['issue'])
  const idOf = (props: Record<string, unknown> | undefined) => (props?.['issue'] as Issue | undefined)?.id
  return {
    ...page, rows, idOf,
    here: () => view === 'board' ? parts().find(props => props?.['groups'])?.['focusId'] ?? undefined : idOf(rows().find(props => props?.['focused'])),
    busy: () => { page.shown(); return busy },
    without: (...gone: unknown[]) => { update({ issues: issues.filter(i => !gone.includes(i.id)) }); page.shown() },
    point: (id: string, movementX: number) => {
      const run = (name: string) => parts().map(props => props?.[name]).find(value => typeof value === 'function') as ((given: unknown) => void) | undefined
      run('onHover')?.(id)
      run('onMouseMove')?.({ movementX, movementY: 0 })
      page.shown()
    },
  }
}

test('in the issues of a project J and K go on from the place of an issue that has left the list', () => {
  const page = projectList()
  const { rows, idOf, here, without } = page
  for (let i = 0; i < 5; i++) page.press('j')
  const [before, at, after] = rows().slice(3, 6).map(idOf)
  assert.equal(here(), at)
  without(at)
  assert.equal(here(), undefined)
  page.press('Enter')
  assert.equal(getRoute().path, '/project/p')
  page.press('j')
  assert.equal(here(), after)
  without(at, after)
  page.press('k')
  assert.equal(here(), before)
})

for (const view of ['list', 'board'] as const) test(`in the ${view} of a project J goes on from the issue under the pointer once the pointer moves, not when an issue slides under it`, () => {
  const page = projectList(view)
  const go = () => { for (let i = 0; i < 4; i++) page.press('j'); return page.here() }
  const at = go()
  const after = page.press('j') && page.here()
  page.press('k')
  page.without(at)
  page.point('FIN-1', 0)
  page.press('j')
  assert.equal(page.here(), after)
  page.press('Escape')
  page.press('j')
  const first = page.here()
  page.press('j')
  const second = page.here()
  page.press('j')
  page.without(at, page.here())
  page.point(String(first), 3)
  page.press('j')
  assert.equal(page.here(), second)
})

test('Escape in a project forgets the place of an issue that has left the list, and only the next one leaves the project', () => {
  const page = projectList()
  const first = page.press('j') && page.here()
  for (let i = 0; i < 4; i++) page.press('j')
  page.without(page.here())
  assert.deepEqual([page.here(), page.busy()], [undefined, true])
  page.press('Escape')
  assert.equal(page.busy(), false)
  page.press('j')
  assert.equal(page.here(), first)
})
