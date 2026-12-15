import { useEffect, useMemo, useRef, useState } from 'react'
import { Popover, Icon, Avatar } from '../../design-system'
import { useStore, getState } from '../../lib/store.js'
import { TODAY } from '../../data/seed.js'
import { STATUSES, PRIORITIES } from '../../design-system'
import './icons.js'
import './issue.css'
import {
  MONTHS, dueISO, setStatus, setPriority, setAssignee, toggleLabel, setProject, setDue, createLabel, createProject,
} from './lib.js'

/* One searchable list popover, styled like Linear: title as the search placeholder, 34px rows, check on the right. */
export function ListMenu({ anchor, onClose, title, rows, create, width = 272, align, side }) {
  const [q, setQ] = useState('')
  const [creating, setCreating] = useState(false)
  const [active, setActive] = useState(-1)
  const input = useRef(null)
  const term = q.trim().toLowerCase()
  const shown = useMemo(() => creating ? [] : rows.filter(r => !term || r.label.toLowerCase().includes(term)), [rows, term, creating])
  const extra = useMemo(() => {
    if (!create) return null
    if (creating) return { id: '__create', label: term ? `${create.verb} “${q.trim()}”` : create.label, icon: <Icon name="plusSmall" />, create: true }
    if (term && !rows.some(r => r.label.toLowerCase() === term)) return { id: '__create', label: `${create.verb} “${q.trim()}”`, icon: <Icon name="plusSmall" />, create: true }
    if (!term) return { id: '__create', label: create.label, icon: <Icon name="plusSmall" />, create: true }
    return null
  }, [create, creating, term, q, rows])
  const all = extra ? [...shown, extra] : shown
  useEffect(() => { setActive(term ? 0 : -1) }, [term, creating])

  const choose = r => {
    if (!r) return
    if (r.create) {
      if (term) { create.onCreate(q.trim()); if (create.keepOpen) { setQ(''); setCreating(false) } else onClose() }
      else { setCreating(true); input.current?.focus() }
      return
    }
    r.onSelect?.()
    if (!r.keepOpen) onClose()
  }
  const onKey = e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const n = all.length
      if (!n) return
      setActive(a => e.key === 'ArrowDown' ? (a + 1) % n : (a - 1 + n) % n)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      if (creating && !term) return
      choose(all[active] ?? (creating ? extra : undefined))
    }
  }
  return (
    <Popover anchor={anchor} onClose={onClose} width={width} align={align} side={side} className="lm">
      <div className="lm-search">
        <input ref={input} autoFocus value={q} onChange={e => setQ(e.target.value)} onKeyDown={onKey}
          placeholder={creating ? create.placeholder : title} aria-label={title} spellCheck={false} />
      </div>
      <div className="lm-list" role="listbox">
        {all.map((r, i) => (
          <div key={r.id} role="option" aria-selected={!!r.checked} className={'lm-row' + (i === active ? ' active' : '')}
            onMouseEnter={() => setActive(i)} onMouseDown={e => e.preventDefault()} onClick={() => choose(r)}>
            <span className="lm-ico">{r.icon}</span>
            <span className="lm-label">{r.label}</span>
            {r.checked && <Icon name="checkSel" className="lm-check" />}
          </div>
        ))}
        {!all.length && <div className="lm-empty">No results</div>}
      </div>
    </Popover>
  )
}

const useSelected = ids => {
  const issues = useStore(s => s.issues)
  return useMemo(() => issues.filter(i => ids.includes(i.id)), [issues, ids])
}
const same = (sel, f, v) => sel.length > 0 && sel.every(i => f(i) === v)
// Menus work on stored issues (`ids`) or, when `onPick` is given, on a draft whose current value is `value`.
const isOn = (controlled, value, sel, f, v) => controlled ? value === v : same(sel, f, v)

export function StatusMenu({ anchor, onClose, ids = [], value, onPick }) {
  const sel = useSelected(ids)
  const rows = STATUSES.map(s => ({ id: s.id, label: s.label, icon: <Icon name={s.icon} />, checked: isOn(!!onPick, value, sel, i => i.status, s.id), onSelect: () => (onPick ? onPick(s.id) : setStatus(ids, s.id)) }))
  return <ListMenu anchor={anchor} onClose={onClose} title="Change status" rows={rows} />
}

export const PriIcon = ({ priority }) => <Icon name={'is_pri_' + (priority || 'none')} />

export function PriorityMenu({ anchor, onClose, ids = [], value, onPick }) {
  const sel = useSelected(ids)
  const rows = PRIORITIES.map(p => ({ id: p.id, label: p.label, icon: <PriIcon priority={p.id} />, checked: isOn(!!onPick, value, sel, i => i.priority || 'none', p.id), onSelect: () => (onPick ? onPick(p.id) : setPriority(ids, p.id)) }))
  return <ListMenu anchor={anchor} onClose={onClose} title="Set priority" rows={rows} />
}

export function AssigneeMenu({ anchor, onClose, ids = [], value, onPick }) {
  const sel = useSelected(ids)
  const people = useStore(s => s.people)
  const c = !!onPick
  const rows = [
    { id: 'none', label: 'Unassigned', icon: <Icon name="person" />, checked: isOn(c, value ?? null, sel, i => i.assignee ?? null, null), onSelect: () => (c ? onPick(null) : setAssignee(ids, null)) },
    ...people.map(p => ({ id: p.id, label: p.name, icon: <span className="lm-av"><Avatar person={p} size={18} /></span>, checked: isOn(c, value, sel, i => i.assignee, p.id), onSelect: () => (c ? onPick(p.id) : setAssignee(ids, p.id)) })),
  ]
  return <ListMenu anchor={anchor} onClose={onClose} title="Assign to" rows={rows} />
}

const ORDER = ['email', 'brief', 'audience', 'invoice', 'report', 'meeting', 'event', 'budget']
const rank = id => { const i = ORDER.indexOf(id); return i < 0 ? ORDER.length : i }

export function LabelsMenu({ anchor, onClose, ids = [], value, onPick }) {
  const sel = useSelected(ids)
  const labels = useStore(s => s.labels)
  const c = !!onPick
  const toggle = id => c ? onPick(value.includes(id) ? value.filter(x => x !== id) : [...value, id]) : toggleLabel(ids, id)
  const rows = [...labels].sort((a, b) => rank(a.id) - rank(b.id)).map(l => ({
    id: l.id, label: l.name, icon: <span className="lm-dot" style={{ background: l.color }} />, keepOpen: true,
    checked: c ? value.includes(l.id) : sel.length > 0 && sel.every(i => (i.labels || []).includes(l.id)), onSelect: () => toggle(l.id),
  }))
  const create = { label: 'Create label', verb: 'Create label', placeholder: 'Label name', keepOpen: true, onCreate: name => toggle(createLabel(name)) }
  return <ListMenu anchor={anchor} onClose={onClose} title="Apply labels" rows={rows} create={create} />
}

export function ProjectMenu({ anchor, onClose, ids = [], team: teamOverride, value, onPick }) {
  const sel = useSelected(ids)
  const projects = useStore(s => s.projects)
  const c = !!onPick
  const teams = [...new Set(sel.map(i => i.team))]
  const team = teamOverride ?? (teams.length === 1 ? teams[0] : null)
  const pick = v => (c ? onPick(v) : setProject(ids, v))
  const rows = [
    ...projects.filter(p => !team || p.team === team).map(p => ({ id: p.id, label: p.name, icon: <Icon name="project" />, checked: isOn(c, value, sel, i => i.project, p.id), onSelect: () => pick(p.id) })),
    { id: 'none', label: 'No project', icon: <Icon name="issue" />, checked: c ? !value : sel.length > 0 && sel.every(i => !i.project), onSelect: () => pick(null) },
  ]
  const create = { label: 'New project', verb: 'New project', placeholder: 'Project name', onCreate: name => pick(createProject(name, team || getState().teams[0]?.id)) }
  return <ListMenu anchor={anchor} onClose={onClose} title="Move to project" rows={rows} create={create} />
}

/* ---------- Due date: calendar ---------- */

const pad = n => String(n).padStart(2, '0')
const DAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su']

export function DueDateMenu({ anchor, onClose, ids = [], value, onPick }) {
  const sel = useSelected(ids)
  const first = value !== undefined ? value : (sel.length && sel.every(i => dueISO(i) === dueISO(sel[0])) ? dueISO(sel[0]) : null)
  const [picked, setPicked] = useState(first)
  const base = (first || TODAY).split('-').map(Number)
  const [view, setView] = useState({ y: base[0], m: base[1] - 1 })
  const cells = useMemo(() => {
    const lead = (new Date(view.y, view.m, 1).getDay() + 6) % 7
    const n = new Date(view.y, view.m + 1, 0).getDate()
    return [...Array(lead).fill(null), ...Array.from({ length: n }, (_, i) => i + 1)]
  }, [view])
  const step = d => setView(v => { const t = v.m + d; return { y: v.y + Math.floor(t / 12), m: ((t % 12) + 12) % 12 } })
  const iso = d => `${view.y}-${pad(view.m + 1)}-${pad(d)}`
  const apply = v => { onPick ? onPick(v) : setDue(ids, v); onClose() }
  useEffect(() => {
    const key = e => { if (e.key === 'Enter') { e.preventDefault(); apply(picked) } }
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }) // eslint-disable-line
  return (
    <Popover anchor={anchor} onClose={onClose} width={316} className="lm cal">
      <div className="cal-head">
        <span className="cal-title">{MONTHS[view.m]} {view.y}</span>
        <button className="icon-btn" aria-label="Previous month" onClick={() => step(-1)}><Icon name="back" /></button>
        <button className="icon-btn" aria-label="Next month" onClick={() => step(1)}><Icon name="chevronRight" /></button>
      </div>
      <div className="cal-grid cal-names">{DAYS.map(d => <span key={d}>{d}</span>)}</div>
      <div className="cal-grid cal-days">
        {cells.map((d, i) => d == null ? <span key={i} /> : (
          <button key={i} className={'cal-day' + (picked === iso(d) ? ' on' : '') + (iso(d) === TODAY ? ' today' : '')}
            aria-pressed={picked === iso(d)} onClick={() => setPicked(iso(d))} onDoubleClick={() => apply(iso(d))}>{d}</button>
        ))}
      </div>
      <div className="cal-foot">
        <button className="cal-clear" onClick={() => apply(null)}>Clear</button>
        <button className="btn primary" onClick={() => apply(picked)} disabled={!picked}>Set date</button>
      </div>
    </Popover>
  )
}
