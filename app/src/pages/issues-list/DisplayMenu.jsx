import { useRef, useState } from 'react'
import { Popover, Menu, Icon, Toggle } from '../../design-system'
import { GROUPINGS, ORDERINGS, PROPS } from './model.js'

function Select({ value, options, onChange }) {
  const ref = useRef(null)
  const [open, setOpen] = useState(false)
  const label = options.find(o => o.id === value)?.label
  return (
    <>
      <button ref={ref} className="il-select" aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen(o => !o)}>
        <span>{label}</span><Icon name="selectCaret" />
      </button>
      {open && <Menu anchor={ref.current} align="end" onClose={() => setOpen(false)} width={160}
        items={options.map(o => ({ id: o.id, label: o.label, checked: o.id === value, onSelect: () => onChange(o.id) }))} />}
    </>
  )
}

export function DisplayMenu({ anchor, onClose, prefs, set }) {
  const board = prefs.view === 'board'
  const subOptions = GROUPINGS.filter(g => g.id !== prefs.grouping || g.id === 'none')
  return (
    <Popover anchor={anchor} onClose={onClose} align="end" width={301} className="il-disp">
      <div className="il-seg">
        <button aria-pressed={!board} onClick={() => set({ view: 'list' })}><Icon name="ilList" />List</button>
        <button aria-pressed={board} onClick={() => set({ view: 'board' })}><Icon name="ilBoard" />Board</button>
      </div>
      <div className="il-field"><span>Grouping</span>
        <Select value={board && prefs.grouping === 'none' ? 'status' : prefs.grouping} options={GROUPINGS.filter(g => g.id !== 'none' || !board)} onChange={g => set(p => ({ grouping: g, subGrouping: p.subGrouping === g ? 'none' : p.subGrouping }))} />
      </div>
      {!board && <div className="il-field"><span>Sub-grouping</span>
        <Select value={prefs.subGrouping} options={subOptions} onChange={g => set({ subGrouping: g })} />
      </div>}
      <div className="il-field"><span>Ordering</span>
        <Select value={prefs.ordering} options={ORDERINGS} onChange={o => set({ ordering: o })} />
      </div>
      <div className="il-sep" />
      <div className="il-field"><span>Show sub-issues</span><Toggle checked={prefs.subIssues} onChange={v => set({ subIssues: v })} label="Show sub-issues" /></div>
      <div className="il-field"><span>Show completed issues</span><Toggle checked={prefs.completed} onChange={v => set({ completed: v })} label="Show completed issues" /></div>
      <div className="il-sep" />
      <div className="il-props-title">Display properties</div>
      <div className="il-props">
        {PROPS.map(p => (
          <button key={p.id} className="il-prop" aria-pressed={!!prefs.props[p.id]} onClick={() => set(cur => ({ props: { ...cur.props, [p.id]: !cur.props[p.id] } }))}>{p.label}</button>
        ))}
      </div>
    </Popover>
  )
}
