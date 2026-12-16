import { Popover, DisplayPopover } from '../../design-system'
import { GROUPINGS, ORDERINGS, PROPS, COMPLETED_WINDOWS, completedWindow } from './model.js'

const opts = list => list.map(o => ({ value: o.id, label: o.label }))
const NESTED = [{ id: 'all', label: 'Show all' }, { id: 'matching', label: 'Show matching' }, { id: 'hide', label: 'Hide' }]
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

// Linear's Display options: List/Board, grouping (and sub-grouping in a grouped list), ordering and its direction,
// Completed issues and sub-issues, List options, display properties. Reset to default shows once something differs.
export function DisplayMenu({ anchor, onClose, prefs, set, defaults }) {
  const board = prefs.view === 'board'
  const grouping = board && prefs.grouping === 'none' ? 'status' : prefs.grouping
  const completed = completedWindow(prefs.completed, defaults?.completed === 'all')
  const changed = defaults && Object.keys(defaults).some(key => key !== 'view' && key !== 'collapsed' &&
    !same(key === 'completed' ? completed : prefs[key] ?? defaults[key], defaults[key]))
  return (
    <Popover anchor={anchor} onClose={onClose} align="end" width={300} className="il-disp" label="Display options">
      <DisplayPopover inline={false}
        view={prefs.view} onViewChange={v => set({ view: v })}
        grouping={grouping} groupingOptions={opts(GROUPINGS.filter(g => g.id !== 'none' || !board))}
        onGroupingChange={g => set(p => ({ grouping: g, subGrouping: p.subGrouping === g ? 'none' : p.subGrouping }))}
        subGrouping={prefs.subGrouping} onSubGroupingChange={g => set({ subGrouping: g })}
        subGroupingOptions={board || grouping === 'none' ? [] : opts(GROUPINGS.filter(g => g.id !== grouping))}
        ordering={prefs.ordering} orderingOptions={opts(ORDERINGS)} onOrderingChange={o => set({ ordering: o })}
        orderingDirection={prefs.orderDirection} onOrderingDirectionChange={d => set({ orderDirection: d })}
        orderingToggles={[{ id: 'completedByRecency', label: 'Order completed by recency', checked: !!prefs.completedByRecency }]}
        toggles={[
          { id: 'completed', label: 'Completed issues', value: completed, options: opts(COMPLETED_WINDOWS) },
          { id: 'subIssues', label: 'Show sub-issues', checked: !!prefs.subIssues },
        ]}
        listOptions={board ? [] : [{ id: 'nested', label: 'Nested sub-issues', value: prefs.nested ?? 'matching', options: opts(NESTED) }]}
        onToggleOption={(id, v) => set({ [id]: v })}
        properties={PROPS.map(p => ({ id: p.id, label: p.label, visible: !!prefs.props[p.id] }))}
        onToggleProperty={(id, v) => set(cur => ({ props: { ...cur.props, [id]: v } }))}
        onReset={changed ? () => set({ ...defaults, view: prefs.view }) : undefined} />
    </Popover>
  )
}
