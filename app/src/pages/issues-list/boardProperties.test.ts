import assert from 'node:assert/strict'
import test from 'node:test'
import type { Issue } from '../../../../shared/index.ts'
import { drive, emptyWorkspace, items } from '../../lib/testing/drivePage.ts'

const { defaultPrefs } = await import('./model.ts')
const { Board } = await import('./Board.tsx')
const { BoardCard, AvatarStack } = await import('../../design-system/index.ts')

test('board cards keep the project and show due dates and reviewers as selected', () => {
  const { team, me } = emptyWorkspace()
  const issue: Issue = { id: 'A-1', team, title: 'Check delivery', status: 'todo', priority: 'none', creator: me, assignee: null, labels: [], due: 'Jan 15', reviewers: [{ person: me, role: 'Reviewer' }] }
  const skip = () => {}
  const board = drive(Board, {
    groups: [{ key: 'todo', label: 'Todo', items: [issue], count: 1 }], grouping: 'status', props: {}, cols: { show: [], hide: [] },
    onCols: skip, onOpen: skip, onContext: skip, onProp: skip, onAdd: skip, onMove: skip, focusId: null,
  })
  const render = [...items(board.shown())].find(item => item.props?.['renderItem'])!.props!['renderItem'] as (issue: Issue, index: number, position: object) => { type: (props: object) => unknown; props: object }
  const card = render(issue, 0, {})
  const shown = (props: Record<string, boolean>, row = issue, project: { name: string } | null = { name: 'Office' }) => {
    const page = drive(card.type, { ...card.props, issue: row, project, props })
    const chips = [...items(page.shown())].find(item => item.type === BoardCard)!.props!['chips']
    page.leave()
    if (props['due'] && row.due) {
      const date = [...items(chips)].find(item => item.props?.['children'] === row.due)
      assert.equal(date?.props?.['aria-label'], `Due date ${row.due}`)
      assert.equal(date?.props?.['aria-description'], undefined)
    }
    return [...items(chips)].map(item => item.type === AvatarStack ? item.props?.['ids'] : item.props?.['children'])
  }
  const defaults = defaultPrefs('my').props
  assert.deepEqual(shown(defaults), ['Office', 'Jan 15'])
  assert.deepEqual(shown({ due: false, reviewer: true }), ['Office', [me]])
  assert.deepEqual(shown({ due: true, reviewer: true }), ['Office', 'Jan 15', [me]])
  assert.deepEqual(shown({ due: true, reviewer: true }, { ...issue, due: null, reviewers: [] }, null), [])
})
