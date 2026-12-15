import { useEffect, useState } from 'react'
import { Icon, IconButton, Avatar, Button, Menu, Popover, Dialog, usePopover, toast } from '../../design-system'
import { useStore } from '../../lib/store.js'
import './icons.js'
import './ws.css'

/* ---------- dates ---------- */

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
// Sortable value for "Jan 15". December belongs to the year before the story (Dec 2026).
export const dv = s => {
  if (!s) return 0
  const m = MON.indexOf(String(s).slice(0, 3))
  return (m === 11 ? 12 : 13 + m) * 100 + (parseInt(String(s).slice(4)) || 0)
}
export const longDate = s => (s ? s + ', ' + (String(s).startsWith('Dec') ? 2026 : 2027) : '')
export const toIso = s => {
  const m = MON.indexOf(String(s).slice(0, 3)), d = parseInt(String(s).slice(4))
  if (m < 0 || !d) return ''
  return `${m === 11 ? 2026 : 2027}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}
export const fromIso = iso => {
  const [, m, d] = iso.split('-').map(Number)
  return m ? `${MON[m - 1]} ${d}` : ''
}
// The story clock starts at 8:55 AM on Jan 15 and moves with real minutes.
const t0 = Date.now()
export const nowTime = () => {
  const m = 8 * 60 + 55 + Math.floor((Date.now() - t0) / 60000)
  const h = Math.floor(m / 60) % 24
  return `${h % 12 || 12}:${String(m % 60).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`
}
export const TODAY_SHORT = 'Jan 15'

/* ---------- health, priority, status ---------- */

export const HEALTH = [
  { id: 'On track', color: '#288164' },
  { id: 'At risk', color: '#E5A02D' },
  { id: 'Off track', color: '#D4494F' },
]
export const healthColor = h => HEALTH.find(x => x.id === h)?.color || '#9AA0A6'
export const healthRank = h => HEALTH.findIndex(x => x.id === h)

export function Health({ value, gap = 12, size = 8 }) {
  return (
    <span className="ws-health" style={{ gap }}>
      <i style={{ background: healthColor(value), width: size, height: size }} />
      {value}
    </span>
  )
}

export const PRIORITY_ICON = { urgent: 'priorityUrgent', high: 'priorityHigh', medium: 'priorityMedium', low: 'priorityLow', none: 'priorityNone' }
export const PRIORITY_LABEL = { urgent: 'Urgent', high: 'High', medium: 'Medium', low: 'Low', none: 'No priority' }
export const PRIORITY_RANK = { urgent: 0, high: 1, medium: 2, low: 3, none: 4 }

export const PROJECT_STATUS = [
  { id: 'planned', label: 'Planned', icon: 'statusBacklog' },
  { id: 'active', label: 'In progress', icon: 'statusInProgress' },
  { id: 'completed', label: 'Completed', icon: 'statusDone' },
  { id: 'canceled', label: 'Canceled', icon: 'statusCanceled' },
]
export const INITIATIVE_STATUS = [
  { id: 'planned', label: 'Planned', icon: 'statusBacklog' },
  { id: 'active', label: 'Active', icon: 'statusInProgress' },
  { id: 'completed', label: 'Completed', icon: 'statusDone' },
  { id: 'canceled', label: 'Canceled', icon: 'statusCanceled' },
]

export function Ring({ pct }) {
  const r = 4, a = Math.min(100, Math.max(0, pct)) * 3.6
  const rad = (a - 90) * Math.PI / 180
  const x = 8 + r * Math.cos(rad), y = 8 + r * Math.sin(rad)
  return (
    <svg className="ws-ring" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="8" cy="8" r="6.85" fill="none" stroke="currentColor" strokeWidth="1.71" />
      {pct >= 100 ? <circle cx="8" cy="8" r={r} fill="currentColor" /> : pct > 0 && <path d={`M8 8 L8 ${8 - r} A${r} ${r} 0 ${a > 180 ? 1 : 0} 1 ${x} ${y} Z`} fill="currentColor" />}
    </svg>
  )
}

export const pctOf = c => { const t = c ? c.done + c.active + c.todo : 0; return t ? Math.round(c.done / t * 100) : 0 }

// Store health ("On track") to the HealthBadge state id ("on-track"). No health yet reads "No updates".
export const healthId = h => ({ 'On track': 'on-track', 'At risk': 'at-risk', 'Off track': 'off-track' })[h] || 'no-updates'

// Day of the story year for "Jan 15" (Dec 1, 2026 is day 1), for spacing dates on a chart.
const MONTH_DAYS = [31, 31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30]
export const dayOf = s => {
  const v = dv(s)
  if (!v) return 0
  const k = Math.floor(v / 100) === 12 ? 0 : Math.floor(v / 100) - 12
  return MONTH_DAYS.slice(0, k).reduce((a, b) => a + b, 0) + (v % 100)
}

// Completion over the project's life so far, for the Status sparkline: done share rising to today's value.
export const progressSeries = c => {
  const total = c ? c.done + c.active + c.todo : 0
  if (!total) return []
  const now = c.done / total * 100
  const started = (c.done + c.active) / total * 100
  return [0, 0, Math.min(now, started * .25), Math.min(now, started * .6), now]
}

/* ---------- general helpers ---------- */

export const slug = (s, taken = []) => {
  const base = s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'item'
  let id = base, n = 2
  while (taken.includes(id)) id = base + '-' + n++
  return id
}

export const projectOrTeam = (d, projects, teams) =>
  (d.project && projects.find(p => p.id === d.project)?.name) || teams.find(t => t.id === d.team)?.name || ''

export const Dot = () => <i className="ws-sep">·</i>

export const firstName = p => (p?.first || p?.name?.split(' ').pop() || '')

export function usePeople() { return useStore(s => s.people) }

export function useSort(initial) {
  const [sort, setSort] = useState(initial)
  const toggle = key => setSort(s => (s.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'asc' }))
  return [sort, toggle, setSort]
}
export function sortBy(list, sort, getters) {
  const get = getters[sort.key]
  if (!get) return list
  const m = sort.dir === 'desc' ? -1 : 1
  return [...list].sort((a, b) => {
    const x = get(a), y = get(b)
    return m * (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y)))
  })
}

export function SortHead({ id, sort, onSort, children, style, className = '' }) {
  const on = sort.key === id
  return (
    <button className={'ws-th ' + className} style={style} onClick={() => onSort(id)} aria-sort={on ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined}>
      {children}
      {on && <span className="ws-th-arrow"><Icon name="caretDown" style={{ transform: sort.dir === 'asc' ? 'rotate(180deg)' : undefined }} /></span>}
    </button>
  )
}

/* ---------- toolbar buttons ---------- */

export function MenuButton({ icon, label, items, width = 224, active, search, placeholder }) {
  const p = usePopover()
  return (
    <>
      <IconButton ref={p.ref} icon={icon} label={label} kind="secondary" pressed={p.open || !!active} onClick={p.toggle} />
      {p.open && <Menu anchor={p.anchor} onClose={p.close} items={items} width={width} align="end" search={search} placeholder={placeholder} />}
    </>
  )
}

export function InfoButton({ icon, label, title, rows, note }) {
  const p = usePopover()
  return (
    <>
      <IconButton ref={p.ref} icon={icon} label={label} kind="secondary" pressed={p.open} onClick={p.toggle} />
      {p.open && (
        <Popover anchor={p.anchor} onClose={p.close} align="end" width={240}>
          <div className="ws-info">
            <div className="ws-info-title">{title}</div>
            {rows?.map(([k, v]) => <div className="ws-info-row" key={k}><span>{k}</span><b>{v}</b></div>)}
            {note && <div className="ws-info-note">{note}</div>}
          </div>
        </Popover>
      )}
    </>
  )
}

/* ---------- empty state art ---------- */


/* ---------- dialogs ---------- */

export function WsDialog({ title, onClose, width = 540, top, children, label }) {
  return (
    <Dialog onClose={onClose} width={width} top={top} label={label || title} className="ws-dlg">
      <div className="ws-dhead">
        <div className="ws-dlg-title">{title}</div>
        <button className="icon-btn sm" aria-label="Close" onClick={onClose}><Icon name="close" /></button>
      </div>
      {children}
    </Dialog>
  )
}

/* ---------- property pickers ---------- */

export function personItems(people, current, onPick, extra = []) {
  return [
    ...extra,
    ...people.map(p => ({ id: p.id, label: p.name, iconNode: <Avatar person={p} size={16} />, checked: current === p.id, onSelect: () => onPick(p.id) })),
  ]
}

// A value that opens a menu on click. `children` is the displayed value.
export function PickButton({ items, children, className = '', width = 200, search, placeholder, align, label, disabled }) {
  const p = usePopover()
  return (
    <>
      <button type="button" ref={p.ref} className={'ws-pick ' + className} aria-haspopup="menu" aria-expanded={p.open} aria-label={label} disabled={disabled} onClick={p.toggle}>{children}</button>
      {p.open && <Menu anchor={p.anchor} onClose={p.close} items={items} width={width} search={search} placeholder={placeholder} align={align} />}
    </>
  )
}

export function DateButton({ value, onChange, children, className = '', label }) {
  const p = usePopover()
  const [v, setV] = useState('')
  useEffect(() => { if (p.open) setV(toIso(value || '')) }, [p.open]) // eslint-disable-line
  return (
    <>
      <button type="button" ref={p.ref} className={'ws-pick ' + className} aria-label={label} aria-expanded={p.open} onClick={p.toggle}>{children}</button>
      {p.open && (
        <Popover anchor={p.anchor} onClose={p.close} width={224}>
          <div className="ws-datepop">
            <input type="date" className="input" autoFocus value={v} min="2026-12-01" onChange={e => setV(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter' && v) { onChange(fromIso(v)); p.close() } }} />
            <div className="ws-datepop-foot">
              <Button size="sm" kind="ghost" onClick={() => { onChange(''); p.close() }}>Clear</Button>
              <Button size="sm" kind="primary" disabled={!v} onClick={() => { onChange(fromIso(v)); p.close() }}>Set date</Button>
            </div>
          </div>
        </Popover>
      )}
    </>
  )
}

/* ---------- misc ---------- */

export function copyText(text, message = 'Link copied') {
  try { navigator.clipboard?.writeText(text) } catch { /* ignore */ }
  toast(message)
}

export const docUrl = id => location.origin + location.pathname + '#/document/' + id
