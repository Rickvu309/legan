import { useMemo } from 'react'
import { projectsWithProgress } from './projectProgress.js'
import { HEALTH_STATES, HealthBadge, PRIORITIES, DatePopover, Icon, IconButton, Avatar, Menu, Popover, Dialog, usePopover } from '../../design-system'
import { pageLink } from '../pageLink.js'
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
const toIso = s => {
  const m = MON.indexOf(String(s).slice(0, 3)), d = parseInt(String(s).slice(4))
  if (m < 0 || !d) return ''
  return `${m === 11 ? 2026 : 2027}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`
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

// Project records store the display label. Components take the stable state id.
export const HEALTH = HEALTH_STATES.filter(state => state.id !== 'no-updates').map(({ id, label }) => ({ id: label, health: id }))
export const healthRank = value => HEALTH.findIndex(item => item.id === value)
export const healthId = value => HEALTH[healthRank(value)]?.health || 'no-updates'

export function Health({ value, gap = 12, size = 8 }) {
  return <HealthBadge className="ws-health" health={healthId(value)} style={{ gap }} dotSize={size} />
}

export const PRIORITY_ICON = Object.fromEntries(PRIORITIES.map(p => [p.id, p.icon]))
export const PRIORITY_LABEL = Object.fromEntries(PRIORITIES.map(p => [p.id, p.label]))
export const PRIORITY_RANK = Object.fromEntries(PRIORITIES.map((p, i) => [p.id, p.id === 'none' ? PRIORITIES.length : i]))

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

export { pctOf } from './projectProgress.js'

export function useProjects() {
  const projects = useStore(s => s.projects)
  const issues = useStore(s => s.issues)
  return useMemo(() => projectsWithProgress(projects, issues), [projects, issues])
}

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

export const MetaGap = () => <span className="ws-sep" aria-hidden="true"> </span>

export const firstName = p => (p?.first || p?.name?.split(' ').pop() || '')

export function usePeople() { return useStore(s => s.people) }

export function sortBy(list, sort, getters) {
  const get = getters[sort.key]
  if (!get) return list
  const m = sort.dir === 'desc' ? -1 : 1
  return [...list].sort((a, b) => {
    const x = get(a), y = get(b)
    return m * (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y)))
  })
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
        <IconButton icon="close" size="sm" label="Close" onClick={onClose} />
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
      <button type="button" ref={p.ref} className={'ws-pick ' + className} aria-haspopup="menu" aria-expanded={p.open} disabled={disabled} onClick={p.toggle}>
        {label && <span className="sr-only">{label} </span>}{children}
      </button>
      {p.open && <Menu anchor={p.anchor} onClose={p.close} items={items} width={width} search={search} placeholder={placeholder} align={align} />}
    </>
  )
}

export function DateButton({ value, onChange, children, className = '', label }) {
  const weekStart = useStore(s => s.settings.preferences.weekStart)
  const p = usePopover()
  return (
    <>
      <button type="button" ref={p.ref} className={'ws-pick ' + className} aria-description={value ? undefined : 'No date'}
        aria-haspopup="dialog" aria-expanded={p.open} onClick={p.toggle}>
        {label && <span className="sr-only">{label} </span>}{children}
      </button>
      {p.open && <DatePopover weekStart={weekStart} anchor={p.anchor} label={label} onClose={p.close}
        value={toIso(value)} today={toIso(TODAY_SHORT)} minDate="2026-12-01"
        onChange={date => onChange(date ? MON[date.getMonth()] + ' ' + date.getDate() : '')} />}
    </>
  )
}

/* ---------- misc ---------- */

export const docUrl = id => pageLink('/document/' + id)
