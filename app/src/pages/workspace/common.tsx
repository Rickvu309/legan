import { useEffect, useId, useMemo, type ComponentProps, type ReactNode } from 'react'
import type { Person, ProjectCounts, ProjectHistory, ProjectStatus } from '../../../../shared/index.ts'
import { projectsWithProgress } from './projectProgress.ts'
import { changesOf, todayIn, zoneOf } from './projectHistory.ts'
import { HEALTH_STATES, HealthBadge, PRIORITIES, DatePopover, IconButton, Avatar, Menu, Popover, usePopover } from '../../design-system/index.ts'
import { available } from '../../lib/available.ts'
import { api } from '../../lib/remote/index.ts'
import { update, useStore } from '../../lib/store.ts'
import { TODAY_SHORT, shortDate, toIso } from './kit/dates.ts'
import './icons.ts'
import './ws.css'
import { todayISO } from '../../lib/issueFields.ts'

type MenuProps = ComponentProps<typeof Menu>
type MenuItem = Extract<NonNullable<MenuProps['items']>, unknown[]>[number]
type PriorityId = typeof PRIORITIES[number]['id']

export const HEALTH = HEALTH_STATES.filter(state => state.id !== 'no-updates').map(({ id, label }) => ({ id: label, health: id }))
export const healthRank = (value: string | null | undefined) => HEALTH.findIndex(item => item.id === value)
export const healthId = (value: string | null | undefined) => HEALTH[healthRank(value)]?.health || 'no-updates'

export function Health({ value, gap = 12, size = 8 }: { value?: string | null | undefined; gap?: number; size?: number }) {
  return <HealthBadge className="ws-health" health={healthId(value)} style={{ gap }} dotSize={size} />
}

export const PRIORITY_ICON = Object.fromEntries(PRIORITIES.map(p => [p.id, p.icon])) as Record<PriorityId, string>
export const PRIORITY_LABEL = Object.fromEntries(PRIORITIES.map(p => [p.id, p.label])) as Record<PriorityId, string>
export const PRIORITY_RANK = Object.fromEntries(PRIORITIES.map((p, i) => [p.id, p.id === 'none' ? PRIORITIES.length : i])) as Record<PriorityId, number>

export const PROJECT_STATUS = [
  { id: 'backlog', label: 'Backlog', color: 'var(--ws-project-backlog)', fill: 0 },
  { id: 'planned', label: 'Planned', color: 'var(--status-backlog)', fill: 0 },
  { id: 'active', label: 'In Progress', color: 'var(--pending)', fill: 30 },
  { id: 'completed', label: 'Completed', color: 'var(--accent-dot)', fill: 100 },
  { id: 'canceled', label: 'Canceled', color: 'var(--status)', fill: 100 },
] as const satisfies readonly { id: ProjectStatus; label: string; color: string; fill: number }[]
type ProjectStatusOption = typeof PROJECT_STATUS[number]
export const projectStatus = (id: string | null | undefined): ProjectStatusOption => PROJECT_STATUS.find(s => s.id === id) || PROJECT_STATUS[1]

const HEX = 'M2.958 3.021 5.708 1.36a2.5 2.5 0 0 1 2.584 0l2.75 1.661a2.5 2.5 0 0 1 1.208 2.14v3.687a2.5 2.5 0 0 1-1.211 2.142l-2.748 1.653a2.5 2.5 0 0 1-2.58-.002L2.958 10.98A2.5 2.5 0 0 1 1.75 8.839V5.161a2.5 2.5 0 0 1 1.208-2.14Z'
const HOLE = 'M8.378 4.742a.75.75 0 0 0-.756 0l-2.25 1.313A.75.75 0 0 0 5 6.703v2.639a.75.75 0 0 0 .372.648l2.25 1.313a.75.75 0 0 0 .756 0l2.25-1.313A.75.75 0 0 0 11 9.342V6.703a.75.75 0 0 0-.372-.648Z'
const CHECK = 'M10.78 5.28a.75.75 0 0 0-1.06-1.06L5.75 8.19 4.28 6.72a.75.75 0 0 0-1.06 1.06l2 2a.75.75 0 0 0 1.06 0Z'
const CROSS = 'M3.737 3.737a.81.81 0 0 1 1.142 0L7 5.858l2.121-2.121a.81.81 0 1 1 1.142 1.142L8.142 7l2.121 2.121a.81.81 0 1 1-1.142 1.142L7 8.142l-2.121 2.121a.81.81 0 1 1-1.142-1.142L5.858 7 3.737 4.879a.81.81 0 0 1 0-1.142Z'

export function ProjectStatusIcon({ status, progress, size = 16, className = '' }: { status: string | null | undefined; progress?: number | null | undefined; size?: number; className?: string }) {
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

export const projectStatusItems = (current: string | null | undefined, onPick: (status: ProjectStatusOption) => void): MenuItem[] => PROJECT_STATUS.map((s, i) => ({
  id: s.id, label: s.label, iconNode: <ProjectStatusIcon status={s.id} />, checked: current === s.id, shortcut: String(i + 1), onSelect: () => onPick(s),
}))

export const PROJECT_COLORS = [
  { id: 'yellow', label: 'Yellow', color: 'var(--pending)' },
  { id: 'orange', label: 'Orange', color: 'var(--status-triage)' },
  { id: 'red', label: 'Red', color: 'var(--error)' },
  { id: 'green', label: 'Green', color: 'var(--accent-dot)' },
  { id: 'teal', label: 'Teal', color: 'var(--email)' },
  { id: 'lime', label: 'Lime', color: 'var(--review)' },
  { id: 'slate', label: 'Slate', color: 'var(--status)' },
  { id: 'gray', label: 'Gray', color: 'var(--status-backlog)' },
] as const
export const projectColor = (p: { color?: string | null | undefined } | null | undefined) => (PROJECT_COLORS.find(c => c.id === p?.color) || PROJECT_COLORS[0]).color

export const INITIATIVE_STATUS = [
  { id: 'planned', label: 'Planned', icon: 'statusBacklog' },
  { id: 'active', label: 'Active', icon: 'statusInProgress' },
  { id: 'completed', label: 'Completed', icon: 'statusDone' },
  { id: 'canceled', label: 'Canceled', icon: 'statusCanceled' },
] as const

export function Ring({ pct }: { pct: number }) {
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

export { pctOf } from './projectProgress.ts'

export function useProjects() {
  const projects = useStore(s => s.projects)
  const issues = useStore(s => s.issues)
  return useMemo(() => projectsWithProgress(projects, issues), [projects, issues])
}

export function useProjectHistory() {
  const history = useStore(s => s.projectHistory)
  const zone = zoneOf(useStore(s => s.settings.workspace.timeZone))
  const demo = available('demoCalendar')
  const today = demo ? toIso(TODAY_SHORT) : todayIn(zone)
  useEffect(() => {
    if (demo) return
    const asked = new AbortController()
    api().request<{ projects: ProjectHistory }>('GET', '/sync/project-history?zone=' + encodeURIComponent(zone), { signal: asked.signal }).then(
      ({ projects }) => update({ projectHistory: projects }),
      () => { if (!asked.signal.aborted) update(s => ({ projectHistory: s.projectHistory ?? 'failed' })) },
    )
    return () => asked.abort()
  }, [demo, zone, today])
  return { today, loading: history === undefined, of: (p: { id: string; counts: ProjectCounts }) => changesOf(typeof history === 'object' ? history[p.id] : undefined, p.counts, today) }
}

export const ALT = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌥' : 'Alt'

export const MetaGap = () => <span className="ws-sep" aria-hidden="true"> </span>

export const firstName = (p: Partial<Pick<Person, 'first' | 'name'>> | null | undefined) => (p?.first || p?.name?.split(' ').pop() || '')

export function usePeople() { return useStore(s => s.people) }

type MenuButtonProps = {
  icon: string
  label: string
  items: MenuProps['items']
  width?: number
  active?: boolean | undefined
  search?: boolean
  placeholder?: string
}

export function MenuButton({ icon, label, items, width = 224, active, search, placeholder }: MenuButtonProps) {
  const p = usePopover<HTMLButtonElement>()
  return (
    <>
      <IconButton ref={p.ref} icon={icon} label={label} kind="secondary" pressed={p.open || !!active} onClick={p.toggle} />
      {p.open && <Menu anchor={p.anchor} onClose={p.close} items={items} width={width} align="end" search={search} placeholder={placeholder} />}
    </>
  )
}

type InfoButtonProps = {
  icon: string
  label: string
  title: ReactNode
  rows?: [string, ReactNode][]
  note?: ReactNode
}

export function InfoButton({ icon, label, title, rows, note }: InfoButtonProps) {
  const p = usePopover<HTMLButtonElement>()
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

export function personItems(people: Person[], current: string | null | undefined, onPick: (id: string) => void, extra: MenuItem[] = []): MenuItem[] {
  return [
    ...extra,
    ...people.map(p => ({ id: p.id, label: p.name, iconNode: <Avatar person={p} size={16} />, checked: current === p.id, onSelect: () => onPick(p.id) })),
  ]
}

export const STATUS_MENU = { width: 307, search: true, placeholder: 'Change status…', searchShortcut: 'P S', hotkey: 'p s', numberKeys: true, menuClassName: 'ws-statusmenu' }
export const PRIORITY_MENU = { width: 240, search: true, placeholder: 'Change priority…', searchShortcut: 'P P', hotkey: 'p p', numberKeys: true, menuClassName: 'ws-statusmenu' }

type DatePopoverProps = ComponentProps<typeof DatePopover>

type StoryDatePopoverProps = {
  anchor: DatePopoverProps['anchor']
  value: string | null | undefined
  onChange: (date: string) => void
  onClose: () => void
  label?: string | undefined
}

export function StoryDatePopover({ anchor, value, onChange, onClose, label }: StoryDatePopoverProps) {
  const weekStart = useStore(s => s.settings.preferences.weekStart)
  return <DatePopover weekStart={weekStart} anchor={anchor} label={label} onClose={onClose}
    value={toIso(value)} today={todayISO(toIso(TODAY_SHORT))} minDate="2026-12-01"
    onChange={date => onChange(date ? shortDate(date) : '')} />
}

type DateButtonProps = {
  value: string | null | undefined
  onChange: (date: string) => void
  children?: ReactNode
  className?: string
  label?: string
}

export function DateButton({ value, onChange, children, className = '', label }: DateButtonProps) {
  const p = usePopover<HTMLButtonElement>()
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

