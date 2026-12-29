import type { ComponentProps } from 'react'
import { Popover, DisplayPopover } from '../../design-system/index.ts'
import { available } from '../../lib/available.ts'
import { GROUPINGS, ORDERINGS, PROPS, COMPLETED_WINDOWS, completedWindow, type prefsOf, type setPrefs } from './model.ts'

type Prefs = ReturnType<typeof prefsOf>
type DisplayMenuProps = {
  anchor: ComponentProps<typeof Popover>['anchor']
  onClose: () => void
  prefs: Prefs
  set: (changes: Parameters<typeof setPrefs>[1]) => void
  defaults?: Prefs | undefined
  without?: readonly ('subGrouping' | 'nested' | 'project')[]
}

const opts = (list: readonly { id: string; label: string }[]) => list.map(o => ({ value: o.id, label: o.label }))
const NESTED = [{ id: 'all', label: 'Show all' }, { id: 'matching', label: 'Show matching' }, { id: 'hide', label: 'Hide' }]
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

export function DisplayMenu({ anchor, onClose, prefs, set, defaults, without = [] }: DisplayMenuProps) {
  const board = prefs.view === 'board'
  const grouping = board && prefs.grouping === 'none' ? 'status' : prefs.grouping
  const completed = completedWindow(prefs.completed, defaults?.completed === 'all')
  const changed = defaults && (Object.keys(defaults) as (keyof Prefs)[]).some(key => key !== 'view' && key !== 'collapsed' &&
    !same(key === 'completed' ? completed : prefs[key] ?? defaults[key], defaults[key]))
  return (
    <Popover anchor={anchor} onClose={onClose} align="end" width={300} className="il-disp" label="Display options">
      <DisplayPopover inline={false}
        view={prefs.view} onViewChange={v => set({ view: v })}
        grouping={grouping} groupingOptions={opts(GROUPINGS.filter(g => g.id !== 'none' || !board))}
        onGroupingChange={g => set(p => ({ grouping: g, subGrouping: p.subGrouping === g ? 'none' : p.subGrouping }))}
        subGrouping={prefs.subGrouping} onSubGroupingChange={g => set({ subGrouping: g })}
        subGroupingOptions={board || grouping === 'none' || without.includes('subGrouping') ? [] : opts(GROUPINGS.filter(g => g.id !== grouping))}
        ordering={prefs.ordering} orderingOptions={opts(ORDERINGS)} onOrderingChange={o => set({ ordering: o })}
        orderingDirection={prefs.orderDirection} onOrderingDirectionChange={d => set({ orderDirection: d })}
        orderingToggles={[{ id: 'completedByRecency', label: 'Order completed by recency', checked: !!prefs.completedByRecency }]}
        toggles={[
          { id: 'completed', label: 'Completed issues', value: completed, options: opts(COMPLETED_WINDOWS) },
          { id: 'subIssues', label: 'Show sub-issues', checked: !!prefs.subIssues },
        ]}
        listOptions={board || without.includes('nested') ? [] : [{ id: 'nested', label: 'Nested sub-issues', value: prefs.nested ?? 'matching', options: opts(NESTED) }]}
        onToggleOption={(id, v) => set({ [id]: v } as Partial<Prefs>)}
        properties={PROPS.filter(p => !(p.id === 'project' && without.includes(p.id)) && (p.id !== 'reviewer' || available('reviews')) && (!p.board || board)).map(p => ({ id: p.id, label: p.label, visible: !!prefs.props[p.id] }))}
        onToggleProperty={(id, v) => set(cur => ({ props: { ...cur.props, [id]: v } }))}
        onReset={changed ? () => set({ ...defaults, view: prefs.view }) : undefined} />
    </Popover>
  )
}
