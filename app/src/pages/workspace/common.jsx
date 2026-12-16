import { useEffect, useId, useMemo } from 'react'
import { projectsWithProgress } from './projectProgress.js'
import { HEALTH_STATES, HealthBadge, PRIORITIES, DatePopover, Icon, IconButton, Avatar, Kbd, Menu, Popover, Dialog, useHotkey, usePopover } from '../../design-system'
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

// Linear's project statuses: a hexagon per status, filled like a pie with the project's progress.
// `fill` is the share drawn in menus, where no project's progress applies.
export const PROJECT_STATUS = [
  { id: 'backlog', label: 'Backlog', color: 'var(--ws-project-backlog)', fill: 0 },
  { id: 'planned', label: 'Planned', color: 'var(--status-backlog)', fill: 0 },
  { id: 'active', label: 'In Progress', color: 'var(--pending)', fill: 30 },
  { id: 'completed', label: 'Completed', color: 'var(--accent)', fill: 100 },
  { id: 'canceled', label: 'Canceled', color: 'var(--status)', fill: 100 },
]
export const projectStatus = id => PROJECT_STATUS.find(s => s.id === id) || PROJECT_STATUS[1]

const HEX = 'M2.958 3.021 5.708 1.36a2.5 2.5 0 0 1 2.584 0l2.75 1.661a2.5 2.5 0 0 1 1.208 2.14v3.687a2.5 2.5 0 0 1-1.211 2.142l-2.748 1.653a2.5 2.5 0 0 1-2.58-.002L2.958 10.98A2.5 2.5 0 0 1 1.75 8.839V5.161a2.5 2.5 0 0 1 1.208-2.14Z'
const HOLE = 'M8.378 4.742a.75.75 0 0 0-.756 0l-2.25 1.313A.75.75 0 0 0 5 6.703v2.639a.75.75 0 0 0 .372.648l2.25 1.313a.75.75 0 0 0 .756 0l2.25-1.313A.75.75 0 0 0 11 9.342V6.703a.75.75 0 0 0-.372-.648Z'
const CHECK = 'M10.78 5.28a.75.75 0 0 0-1.06-1.06L5.75 8.19 4.28 6.72a.75.75 0 0 0-1.06 1.06l2 2a.75.75 0 0 0 1.06 0Z'
const CROSS = 'M3.737 3.737a.81.81 0 0 1 1.142 0L7 5.858l2.121-2.121a.81.81 0 1 1 1.142 1.142L8.142 7l2.121 2.121a.81.81 0 1 1-1.142 1.142L7 8.142l-2.121 2.121a.81.81 0 1 1-1.142-1.142L5.858 7 3.737 4.879a.81.81 0 0 1 0-1.142Z'

// The status hexagon. Backlog is dashed and empty; Completed and Canceled are solid with a check or a cross cut out.
export function ProjectStatusIcon({ status, progress, size = 16, className = '' }) {
  const id = 'ws-ps' + useId().replace(/[^a-zA-Z0-9]/g, '')
  const s = projectStatus(status)
  const closed = s.id === 'completed' || s.id === 'canceled'
  const pct = closed ? 100 : s.id === 'backlog' ? 0 : Math.max(0, Math.min(100, progress ?? s.fill))
  return (
    <svg className={'ws-pstatus ' + className} width={size} height={size} viewBox="-1 -1 16 16" fill="none" aria-hidden="true" style={{ color: s.color }}>
      <path d={HEX} stroke="currentColor" strokeWidth="1.5" strokeLinejoin="bevel" strokeDasharray={s.id === 'backlog' ? '1.65 1.35' : undefined} strokeDashoffset={s.id === 'backlog' ? 2.3 : undefined} />
      {pct > 0 && <g mask={`url(#${id})`}><circle r="4" cx="7" cy="7" stroke="currentColor" strokeWidth="8" strokeDasharray={`${(pct / 100) * 25.12} 25.12`} transform="rotate(-90) translate(-14, 0)" /></g>}
      {pct > 0 && (
        <mask id={id} maskUnits="userSpaceOnUse">
          <path transform={closed ? 'translate(-7.5, -7.5) scale(1.8)' : 'translate(-1, -1)'} d={HOLE} fill="white" />
          {s.id === 'completed' && <path fill="black" d={CHECK} />}
          {s.id === 'canceled' && <path fill="black" d={CROSS} />}
        </mask>
      )}
    </svg>
  )
}

// Status menu items for a project, with Linear's 1 to 5 number keys.
export const projectStatusItems = (current, onPick) => PROJECT_STATUS.map((s, i) => ({
  id: s.id, label: s.label, iconNode: <ProjectStatusIcon status={s.id} />, checked: current === s.id, shortcut: String(i + 1), onSelect: () => onPick(s),
}))

// Project colors for the icon tile, list icons and crumbs. Yellow is the default.
export const PROJECT_COLORS = [
  { id: 'yellow', label: 'Yellow', color: 'var(--pending)' },
  { id: 'orange', label: 'Orange', color: 'var(--status-triage)' },
  { id: 'red', label: 'Red', color: 'var(--error)' },
  { id: 'green', label: 'Green', color: 'var(--accent)' },
  { id: 'teal', label: 'Teal', color: 'var(--email)' },
  { id: 'lime', label: 'Lime', color: 'var(--review)' },
  { id: 'slate', label: 'Slate', color: 'var(--status)' },
  { id: 'gray', label: 'Gray', color: 'var(--status-backlog)' },
]
export const projectColor = p => (PROJECT_COLORS.find(c => c.id === p?.color) || PROJECT_COLORS[0]).color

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

// Scope over the same span: most issues are added early, the rest as the work is understood.
export const scopeSeries = c => {
  const total = c ? c.done + c.active + c.todo : 0
  if (!total) return []
  return [35, 60, 85, 100, 100]
}

/* ---------- general helpers ---------- */

// The Option key as Linear writes it: ⌥ on a Mac, Alt elsewhere.
export const ALT = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌥' : 'Alt'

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

// Key caps for a chord such as 'P S', with Linear's muted "then" between the steps.
export const ChordKeys = ({ keys }) => (
  <span className="keys ws-chord">{keys.split(' ').map((k, i) => [i > 0 && <span key={'t' + i} className="keys-then">then</span>, <Kbd key={k + i} kind="plain">{k}</Kbd>])}</span>
)

// A menu that opens from a value. `hotkey` opens it from the keyboard (Linear's P then S); `numberKeys` picks an item with
// its number shortcut (or the nth item when none has one) while the menu is open.
export function usePick(items, { hotkey, numberKeys, disabled } = {}) {
  const p = usePopover()
  useHotkey(hotkey || '', () => p.show(), { enabled: !!hotkey && !disabled })
  useEffect(() => {
    if (!p.open || !numberKeys) return
    const pickByNumber = e => {
      if (e.metaKey || e.ctrlKey || e.altKey || !/^[0-9]$/.test(e.key)) return
      const list = items.filter(it => !it.separator && !it.header)
      const item = list.some(it => it.shortcut) ? list.find(it => it.shortcut === e.key) : list[+e.key - 1]
      if (!item || item.disabled) return
      e.preventDefault()
      e.stopPropagation()
      item.onSelect?.()
      if (!item.keepOpen) p.close()
    }
    window.addEventListener('keydown', pickByNumber, true)
    return () => window.removeEventListener('keydown', pickByNumber, true)
  }, [p.open, numberKeys, items, p.close])
  return p
}

export const PickMenu = ({ pick, items, width = 200, search, placeholder, align, searchShortcut, menuClassName }) => pick.open && (
  <Menu anchor={pick.anchor} onClose={pick.close} items={items} width={width} search={search} placeholder={placeholder} align={align}
    className={menuClassName} searchShortcut={searchShortcut && <ChordKeys keys={searchShortcut} />} />
)

// A value that opens a menu on click. `children` is the displayed value.
export function PickButton({ items, children, className = '', label, disabled, hotkey, numberKeys, ...menu }) {
  const p = usePick(items, { hotkey, numberKeys, disabled })
  return (
    <>
      <button type="button" ref={p.ref} className={'ws-pick ' + className} aria-haspopup="menu" aria-expanded={p.open} disabled={disabled} onClick={p.toggle}>
        {label && <span className="sr-only">{label} </span>}{children}
      </button>
      <PickMenu pick={p} items={items} {...menu} />
    </>
  )
}

// Linear's searchable value menus on a project: a "Change status…" field with its chord, and number keys.
export const STATUS_MENU = { width: 307, search: true, placeholder: 'Change status…', searchShortcut: 'P S', hotkey: 'p s', numberKeys: true, menuClassName: 'ws-statusmenu' }
export const PRIORITY_MENU = { width: 240, search: true, placeholder: 'Change priority…', searchShortcut: 'P P', hotkey: 'p p', numberKeys: true, menuClassName: 'ws-statusmenu' }

// Linear's date picker for story dates written as "Jan 15".
export function StoryDatePopover({ anchor, value, onChange, onClose, label }) {
  const weekStart = useStore(s => s.settings.preferences.weekStart)
  return <DatePopover weekStart={weekStart} anchor={anchor} label={label} onClose={onClose}
    value={toIso(value)} today={toIso(TODAY_SHORT)} minDate="2026-12-01"
    onChange={date => onChange(date ? MON[date.getMonth()] + ' ' + date.getDate() : '')} />
}

export function DateButton({ value, onChange, children, className = '', label }) {
  const p = usePopover()
  return (
    <>
      <button type="button" ref={p.ref} className={'ws-pick ' + className} aria-description={value ? undefined : 'No date'}
        aria-haspopup="dialog" aria-expanded={p.open} onClick={p.toggle}>
        {label && <span className="sr-only">{label} </span>}{children}
      </button>
      {p.open && <StoryDatePopover anchor={p.anchor} label={label} onClose={p.close} value={value} onChange={onChange} />}
    </>
  )
}

/* ---------- misc ---------- */

export const docUrl = id => pageLink('/document/' + id)
