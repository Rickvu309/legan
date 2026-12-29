import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import type { Issue } from '../../../../shared/index.ts'
import { drive, emptyWorkspace, items } from '../../lib/testing/drivePage.ts'

const { getState, update } = await import('../../lib/store.ts')
const { navigate } = await import('../../lib/router.ts')
const { Board } = await import('./Board.tsx')
const { IssuesPage } = await import('./IssuesPage.tsx')

let team: string
beforeEach(() => {
  team = emptyWorkspace().team
  update({ issues: ['FIN-1', 'FIN-2', 'FIN-3'].map((id): Issue => ({ id, team, title: 'Đặt hàng: bàn ghế', status: 'todo', priority: 'none', assignee: null, creator: null, labels: [], project: 'p' })) })
  navigate(`/team/${team}/issues?view=board`)
})

function drag(selected: string[], id: string): string[] {
  const page = drive(IssuesPage, { mode: 'team', params: { id: team }, query: { view: 'board' } })
  const board = () => [...items(page.shown())].find(item => item.type === Board)!.props as { onOpen: (id: string, e: object) => void; onMove: (id: string, group: object) => void }
  for (const one of selected) board().onOpen(one, { ctrlKey: true, preventDefault() {} })
  board().onMove(id, { key: 'in-progress' })
  page.leave()
  return getState().issues.filter(i => i.status === 'in-progress').map(i => i.id)
}

test('dragging one of several selected cards moves them all', () => {
  assert.deepEqual(drag(['FIN-1', 'FIN-2'], 'FIN-1'), ['FIN-1', 'FIN-2'])
})

test('dragging a card outside the selection moves only that card', () => {
  assert.deepEqual(drag(['FIN-1', 'FIN-2'], 'FIN-3'), ['FIN-3'])
})
