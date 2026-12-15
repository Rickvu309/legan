import { Popover, DisplayPopover, Select } from '../../design-system'
import { GROUPINGS, ORDERINGS, PROPS } from './model.js'

const opts = list => list.map(o => ({ value: o.id, label: o.label }))

// Linear's Display options: List/Board, grouping (and sub-grouping in a list), ordering, toggles and display properties.
export function DisplayMenu({ anchor, onClose, prefs, set, defaults }) {
  const board = prefs.view === 'board'
  const grouping = board && prefs.grouping === 'none' ? 'status' : prefs.grouping
  const subOptions = GROUPINGS.filter(g => g.id !== grouping || g.id === 'none')
  return (
    <Popover anchor={anchor} onClose={onClose} align="end" width={320} className="il-disp">
      <DisplayPopover inline={false}
        view={prefs.view} onViewChange={v => set({ view: v })}
        grouping={grouping} groupingOptions={opts(GROUPINGS.filter(g => g.id !== 'none' || !board))}
        onGroupingChange={g => set(p => ({ grouping: g, subGrouping: p.subGrouping === g ? 'none' : p.subGrouping }))}
        ordering={prefs.ordering} orderingOptions={opts(ORDERINGS)} onOrderingChange={o => set({ ordering: o })}
        toggles={[
          { id: 'subIssues', label: 'Show sub-issues', checked: !!prefs.subIssues },
          { id: 'completed', label: 'Show completed issues', checked: !!prefs.completed },
        ]}
        onToggleOption={(id, v) => set({ [id]: v })}
        properties={PROPS.map(p => ({ id: p.id, label: p.label, visible: !!prefs.props[p.id] }))}
        onToggleProperty={(id, v) => set(cur => ({ props: { ...cur.props, [id]: v } }))}
        onReset={defaults && (() => set({ ...defaults, view: prefs.view }))} />
      {!board && (
        // sits right under Grouping and Ordering (see .il-disp order rules)
        <div className="dpop-section il-disp-sub">
          <div className="dpop-row">
            <span className="dpop-row-label">Sub-grouping</span>
            <Select size="sm" value={prefs.subGrouping} options={opts(subOptions)} onChange={g => set({ subGrouping: g })} ariaLabel="Sub-grouping" width={180} />
          </div>
        </div>
      )}
    </Popover>
  )
}
