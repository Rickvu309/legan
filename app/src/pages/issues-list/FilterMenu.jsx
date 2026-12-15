import { useMemo, useState } from 'react'
import { Popover, Menu, Avatar, Icon, StatusIcon } from '../../design-system'
import { useStore } from '../../lib/store.js'
import { actions } from '../../shell/actions.js'
import { FILTER_FIELDS, REVIEW_STATES, DUE_OPTIONS } from './model.js'

function reviewIcon(id) {
  if (id === 'waiting') return <Avatar id="mv" size={18} />
  if (id === 'ready') return <StatusIcon status="in-review" />
  if (id === 'drafting') return <StatusIcon status="in-progress" />
  if (id === 'input') return <span style={{ width: 14, display: 'inline-flex', justifyContent: 'center' }}><span style={{ width: 8, height: 8, borderRadius: '50%', background: '#96562B' }} /></span>
  return <StatusIcon status="done" />
}

// Values of one filter field, as a menu. `filters` is the current list; onToggle(field, value).
export function ValueMenu({ anchor, onClose, field, filters, onToggle, side, align }) {
  const people = useStore(s => s.people)
  const agent = useStore(s => s.agent)
  const labels = useStore(s => s.labels)
  const projects = useStore(s => s.projects)
  const cur = filters.find(f => f.field === field)?.values || []
  const mk = (id, label, extra = {}) => ({ id, label, checked: cur.includes(id), onSelect: () => onToggle(field, id), ...extra })
  const items = useMemo(() => {
    switch (field) {
      case 'owner': return [...people.map(p => mk(p.id, p.name, { iconNode: <Avatar id={p.id} size={18} /> })), mk('none', 'Unassigned', { icon: 'user' })]
      case 'prepared': return [mk('legan', 'Legan', { iconNode: <Avatar id="legan" size={18} /> }), ...people.map(p => mk(p.id, p.name, { iconNode: <Avatar id={p.id} size={18} /> }))]
      case 'creator': return [...people.map(p => mk(p.id, p.name, { iconNode: <Avatar id={p.id} size={18} /> })), mk('legan', agent.name, { iconNode: <Avatar id="legan" size={18} /> })]
      case 'review': return REVIEW_STATES.map(r => mk(r.id, r.label, { iconNode: reviewIcon(r.id) }))
      case 'labels': return labels.map(l => mk(l.id, l.name, { iconNode: <span style={{ width: 14, display: 'inline-flex', justifyContent: 'center' }}><span style={{ width: 9, height: 9, borderRadius: '50%', background: l.color }} /></span> }))
      case 'project': return [...projects.map(p => mk(p.id, p.name, { icon: 'project' })), mk('none', 'No project', { icon: 'project' })]
      case 'due': return DUE_OPTIONS.map(d => mk(d.id, d.label, { icon: 'calendar' }))
      default: return []
    }
  }, [field, cur.join('|'), people, labels, projects]) // eslint-disable-line
  return <Menu anchor={anchor} onClose={onClose} items={items} side={side} align={align} width={208} search={field === 'owner' || field === 'creator' || field === 'prepared' || field === 'labels'} placeholder="Filter…" />
}

export function FilterMenu({ anchor, onClose, filters, onToggle, onAdvanced }) {
  const [q, setQ] = useState('')
  const [sub, setSub] = useState(null)
  const [active, setActive] = useState(-1)
  const fields = FILTER_FIELDS.filter(f => !q || f.label.toLowerCase().includes(q.toLowerCase()))
  const openSub = (f, el) => setSub({ field: f.id, el })
  const onKey = e => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive(a => Math.min(fields.length - 1, a + 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(a => Math.max(0, a - 1)) }
    else if (e.key === 'Enter' || e.key === 'ArrowRight') {
      e.preventDefault()
      const f = fields[Math.max(0, active)]
      if (f) { const el = e.currentTarget.querySelectorAll('[data-field]')[Math.max(0, active)]; openSub(f, el) }
      else if (q.trim() && e.key === 'Enter') { onToggle('text', q.trim()); onClose() }
    }
  }
  return (
    <Popover anchor={anchor} onClose={onClose} align="end" width={207}>
      <div onKeyDown={onKey}>
        <div className="menu-search" style={{ gap: 8 }}>
          <input autoFocus placeholder="Add filter…" value={q} onChange={e => { setQ(e.target.value); setActive(0); setSub(null) }} />
          <span className="kbd plain" style={{ marginRight: -2 }}>F</span>
        </div>
        {!q && <>
          <div className="menu-item" role="menuitem" onClick={() => { onClose(); actions.askLegan?.('Filter these issues', { kind: 'filter' }) }}><Icon name="sparkle" /><span>Ask Legan to filter</span></div>
          <div className="menu-sep" />
          <div className="menu-item" role="menuitem" onClick={() => { onClose(); onAdvanced() }}><Icon name="ilAdv" /><span>Advanced filter</span></div>
          <div className="menu-sep" />
        </>}
        {fields.map((f, n) => (
          <div key={f.id} data-field className={'menu-item' + (n === active || sub?.field === f.id ? ' active' : '')} role="menuitem"
            onMouseEnter={e => { setActive(n); openSub(f, e.currentTarget) }}
            onClick={e => openSub(f, e.currentTarget)}>
            <Icon name={f.icon} /><span>{f.label}</span>
            <span className="trail"><Icon name={sub?.field === f.id ? 'ilCaretL' : 'ilCaretR'} /></span>
          </div>
        ))}
        {q && fields.length === 0 && (
          <div className="menu-item" role="menuitem" onClick={() => { onToggle('text', q.trim()); onClose() }}><Icon name="search" /><span>Text contains “{q}”</span></div>
        )}
      </div>
      {sub && <ValueMenu key={sub.field} anchor={sub.el} side="right" field={sub.field} filters={filters} onToggle={(f, v) => { onToggle(f, v); onClose() }} onClose={() => setSub(null)} />}
    </Popover>
  )
}
