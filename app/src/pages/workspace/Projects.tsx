import { useDisplayPeople } from '../../lib/presentation.ts'
import { useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type CSSProperties, type MouseEvent, type ReactNode } from 'react'
import type { Milestone, PriorityId, ProjectStatus, ProjectsView, Team } from '../../../../shared/index.ts'
import { PRIORITIES, confirmDialog, Dialog, Input, Textarea, Avatar, AvatarStack, Board, BoardCard, BoardColumn, Button, Crumbs, DataTable, DisplayPopover, EmptyChord, EmptyState, FilterBar, FilterMenu, HealthBadge, Icon, IconButton, Menu, Popover, Select, Sparkline, Collection, openDialog, toast, useHotkey } from '../../design-system/index.ts'
import { titleTooLong } from '../../lib/titles/titles.ts'
import { navigate } from '../../lib/router.ts'
import { may } from '../../lib/rights/rights.ts'
import { getState, insert, patch, uid, update, useStore } from '../../lib/store.ts'
import { available } from '../../lib/available.ts'
import { actions } from '../../shell/actions.ts'
import { AgentButton } from '../../shell/AgentButton.tsx'
import { availableTeam } from '../../lib/teamState.ts'
import { documentRole } from './documents/index.ts'
import { useProjects, HEALTH, InfoButton, PRIORITY_ICON, PRIORITY_LABEL, PRIORITY_RANK, PROJECT_STATUS, DateButton, PRIORITY_MENU, PROJECT_COLORS, STATUS_MENU, ProjectStatusIcon, StoryDatePopover, projectColor, projectStatusItems, healthId, healthRank, pctOf, personItems, useProjectHistory } from './common.tsx'
import { sparkOf, type DayCounts } from './projectHistory.ts'
import { dv } from './kit/dates.ts'
import { slug, sortBy } from './kit/lists.ts'
import { keptView } from './kit/listView.ts'
import { personNamesById } from './personNames.ts'
import { requestProject } from './projectRequest.ts'
import { PickButton } from './kit/pick.tsx'
import { deleteProject, projectRowMenu, setProject, teamIcon, toggleFavorite } from './projectActions.tsx'
import { LIST_GIVES_WAY, TABLE_GIVES_WAY, fitColumns } from './projectColumns.ts'
import { stamped } from '../../lib/when.ts'
import { documentMark } from '../../lib/documentMark.ts'

type Row = ReturnType<typeof useProjects>[number]
type DisplayView = NonNullable<ComponentProps<typeof DisplayPopover>['view']>
type MenuItem = Extract<NonNullable<ComponentProps<typeof Menu>['items']>, unknown[]>[number]
type Anchor = ComponentProps<typeof StoryDatePopover>['anchor']
type DateKind = 'start' | 'target'
type DateFor = { kind: DateKind; id: string; anchor: Anchor }
type ProjectForm = {
  name: string
  summary: string
  status: ProjectStatus
  priority: PriorityId
  lead: string | null
  members: string[]
  start: string
  target: string
  team: string | undefined
  initiative: string | null
  labels: string[]
  description: string
  resources: string[]
  milestones: Milestone[]
  color: string | null
}
type MilestoneDraft = { name: string; date: string }
type NewProjectProps = { close: () => void; teamId?: string | undefined; initiative?: string | null | undefined; onCreated?: ((id: string) => void) | undefined }

function NewProject({ close, teamId, initiative, onCreated }: NewProjectProps) {
  const people = useDisplayPeople()
  const teams = useStore(s => s.teams).filter(availableTeam)
  const sharing = useStore(s => available('sharing', s))
  const documents = useStore(s => s.documents)
  const labels = useStore(s => s.labels)
  const initiatives = useStore(s => s.initiatives)
  const places = useStore(s => may('initiatives', 'change', s))
  const session = useStore(s => s.session)
  const { me } = session
  const [f, setF] = useState<ProjectForm>({ name: '', summary: '', status: 'backlog', priority: 'none', lead: null, members: [], start: '', target: '', team: teams.find(t => t.id === teamId)?.id || teams.find(t => t.joined)?.id || teams[0]?.id, initiative: (places && initiative) || null, labels: [], description: '', resources: [], milestones: [], color: null })
  const [ms, setMs] = useState<MilestoneDraft | null>(null)
  const [error, setError] = useState(false)
  const set = (c: Partial<ProjectForm>) => setF(x => ({ ...x, ...c }))
  const lead = people.find(p => p.id === f.lead)
  const team = teams.find(t => t.id === f.team)
  const ini = initiatives.find(i => i.id === f.initiative)
  const members = f.lead ? [...new Set([f.lead, ...f.members])] : f.members
  const flabels = f.labels.map(id => labels.find(l => l.id === id)).filter(l => !!l)
  const addMs = () => {
    if (ms?.name.trim()) set({ milestones: [...f.milestones, { id: uid('m'), name: ms.name.trim(), date: ms.date, done: false, count: 0, total: 0 }] })
    setMs(null)
  }
  const problem = titleTooLong(f.name, undefined, 'name')
  const create = () => {
    if (!f.team) return
    if (!f.name.trim()) { setError(true); return }
    if (problem) return
    const s = getState()
    const id = slug(f.name, s.projects.map(p => p.id))
    const milestones = ms?.name.trim() ? [...f.milestones, { id: uid('m'), name: ms.name.trim(), date: ms.date, done: false, count: 0, total: 0 }] : f.milestones
    insert('projects', {
      id, name: f.name.trim(), team: f.team, health: 'On track', priority: f.priority, lead: f.lead, creator: me, start: f.start, target: f.target, issues: 0, progress: 0, status: f.status, initiative: f.initiative,
      summary: f.summary.trim(), description: f.description.trim(), members, labels: f.labels, color: f.color, resources: f.resources, milestones, counts: { done: 0, active: 0, todo: 0 },
      activity: [{ id: uid('act'), who: me, text: `${people.find(p => p.id === me)?.first} created the project`, time: stamped('Today') }],
    })
    if (f.initiative) patch('initiatives', f.initiative, current => ({ projects: [...(current.projects || []), id] }))
    close()
    toast('Project created')
    if (onCreated) onCreated(id)
    else navigate('/project/' + id)
  }
  const leave = () => {
    const written = [f.name, f.summary, f.description, ms?.name].some(text => text?.trim()) || [f.milestones, f.resources, f.members, f.labels].some(added => added.length > 0)
    if (!written) return close()
    void confirmDialog({ title: 'Discard this new project?', body: 'Everything you wrote and added here is removed. This can’t be undone.', confirm: 'Discard project', tone: 'danger' }).then(sure => { if (sure) close() })
  }
  const draftWithLegan = () => requestProject({
    name: f.name, team: f.team, sources: f.resources, milestones: ms ? [...f.milestones, ms] : f.milestones,
    details: {
      Summary: f.summary, Description: f.description, Team: team?.name, Initiative: ini?.name,
      Status: PROJECT_STATUS.find(s => s.id === f.status)?.label, Priority: PRIORITY_LABEL[f.priority],
      Lead: lead?.name, Members: members.map(id => people.find(p => p.id === id)?.name).join(', '),
      Start: f.start, Target: f.target, Labels: flabels.map(l => l.name).join(', '),
      Color: PROJECT_COLORS.find(c => c.id === f.color)?.label,
      Sources: f.resources.map(id => documents.find(d => d.id === id)?.title).join(', '),
    },
  }, actions.askLegan, confirmDialog, close)
  const toggle = (list: string[], id: string) => (list.includes(id) ? list.filter(x => x !== id) : [...list, id])
  return (
    <Dialog onClose={leave} width={920} top={54} label="New project" className="ws-dlg ws-newproj">
      <div className="ws-np-head">
        <PickButton className="ws-np-team" width={220} label="Team" text={team?.name || 'Team'} items={teams.map(t => ({ id: t.id, label: t.name, icon: teamIcon(t), checked: f.team === t.id, onSelect: () => set({ team: t.id }) }))}>
          <Icon name={teamIcon(team) || 'teamClient'} />
        </PickButton>
        <span className="ws-np-sep" aria-hidden="true">›</span>
        <span className="ws-np-title">New project</span>
        <span className="spacer" />
        {available('localRunner') && <Button size="sm" className="ws-np-agent" icon="agent" aria-label="Create with Legan" onClick={draftWithLegan}><span className="ws-np-agent-text">Create with Legan</span></Button>}
        <IconButton icon="close" label="Discard project" onClick={leave} />
      </div>
      <div className="ws-pform">
        <IconTileSmall color={projectColor(f)} colorId={f.color} onColor={color => set({ color })} />
        <Input bare className={'ws-pname' + (error ? ' error' : '')} autoFocus placeholder="Project name" aria-label="Project name" value={f.name} onChange={e => { set({ name: e.target.value }); setError(false) }} onKeyDown={e => { if (e.key === 'Enter') create() }} />
        {(error || problem) && <div className="ws-ferr" role="alert">{problem ?? 'Enter a name for the project.'}</div>}
        <Input bare className="ws-psummary" placeholder="Add a short summary…" aria-label="Project summary" value={f.summary} onChange={e => set({ summary: e.target.value })} />
        <div className="ws-pchips">
          <PickButton className="ws-pchip" items={projectStatusItems(f.status, st => set({ status: st.id }))} {...STATUS_MENU} hotkey={undefined} label="Status">
            <ProjectStatusIcon status={f.status} size={14} />{PROJECT_STATUS.find(x => x.id === f.status)!.label}
          </PickButton>
          <PickButton className={'ws-pchip' + (f.priority === 'none' ? ' noval' : '')} items={PRIORITIES.map(({ id: p, label, icon }, i) => ({ id: p, label, icon, shortcut: String(i), checked: f.priority === p, onSelect: () => set({ priority: p }) }))} {...PRIORITY_MENU} hotkey={undefined} label="Priority">
            <Icon name={PRIORITY_ICON[f.priority]} />{PRIORITY_LABEL[f.priority]}
          </PickButton>
          <PickButton className={'ws-pchip' + (lead ? '' : ' noval')} width={240} search placeholder="Set project lead…" label="Lead" text={lead?.name || 'Lead'}
            items={[{ id: 'nolead', label: 'No lead', icon: 'person', checked: !f.lead, onSelect: () => set({ lead: null }) }, ...personItems(people, f.lead, id => set({ lead: id, members: [...new Set([id, ...f.members])] }))]}>
            {lead ? <Avatar person={lead} size={14} /> : <Icon name="wsLead" />}
          </PickButton>
          {sharing && <PickButton className={'ws-pchip' + (members.length ? '' : ' noval')} width={240} search placeholder="Add members…" label="Members"
            text={members.length > 1 ? `${members.length} members` : people.find(p => p.id === members[0])?.name || 'Members'}
            items={people.map(p => ({ id: p.id, label: p.name, iconNode: <Avatar person={p} size={16} />, checked: members.includes(p.id), keepOpen: true, disabled: p.id === f.lead, onSelect: () => set({ members: toggle(f.members, p.id) }) }))}>
            {members.length ? <span aria-hidden="true" style={{ display: 'contents' }}><AvatarStack ids={members.slice(0, 3)} size={14} /></span> : <Icon name="members" />}
          </PickButton>}
          <DateButton label="Start date" className={'ws-pchip' + (f.start ? '' : ' noval')} value={f.start} onChange={v => set({ start: v })}><Icon name="wsDateAdd" />{f.start || 'Start'}</DateButton>
          <DateButton label="Target date" className={'ws-pchip' + (f.target ? '' : ' noval')} value={f.target} onChange={v => set({ target: v })}><Icon name="calendar" />{f.target || 'Target'}</DateButton>
          {places && <PickButton className={'ws-pchip' + (ini ? '' : ' noval')} width={240} search placeholder="Add to initiative…" label="Initiative" text={ini?.name || 'Initiatives'}
            items={[{ id: 'none', label: 'No initiative', icon: 'initiatives', checked: !f.initiative, onSelect: () => set({ initiative: null }) }, ...initiatives.map(i => ({ id: i.id, label: i.name, icon: 'initiative14', checked: f.initiative === i.id, onSelect: () => set({ initiative: i.id }) }))]}>
            <Icon name="initiatives" />
          </PickButton>}
          <PickButton className={'ws-pchip' + (flabels.length ? '' : ' noval')} width={240} search placeholder="Add labels…" label="Labels" text={flabels.length > 1 ? `${flabels.length} labels` : flabels[0]?.name || 'Labels'}
            items={labels.map(l => ({ id: l.id, label: l.name, iconNode: <i className="ws-ldot" style={{ background: l.color }} />, checked: f.labels.includes(l.id), keepOpen: true, onSelect: () => set({ labels: toggle(f.labels, l.id) }) }))}>
            {flabels.length ? <span className="ws-pill-dots">{flabels.slice(0, 3).map(l => <i key={l.id} className="ws-ldot" style={{ background: l.color }} />)}</span> : <Icon name="tag" />}
          </PickButton>
          <PickButton className={'ws-pchip' + (f.resources.length ? '' : ' noval')} width={280} search placeholder="Add a document…" label="Sources"
            items={documents.filter(d => !d.sample && documentRole(d, session)).map(d => ({ id: d.id, label: d.title, icon: documentMark(d), checked: f.resources.includes(d.id), keepOpen: true, onSelect: () => set({ resources: toggle(f.resources, d.id) }) }))}>
            <Icon name="documents" />{f.resources.length ? `${f.resources.length} ${f.resources.length === 1 ? 'document' : 'documents'}` : 'Sources'}
          </PickButton>
        </div>
        <Textarea bare className="ws-pdesc" placeholder="Write a description, a project brief, or collect ideas…" aria-label="Project description" value={f.description} onChange={e => set({ description: e.target.value })} />
        <section className="ws-np-ms" aria-label="Milestones">
          <header>
            <span>Milestones</span>
            <Button size="sm" kind="ghost" icon="plus" onClick={() => setMs({ name: '', date: '' })}>Add</Button>
          </header>
          {f.milestones.map(m => (
            <div className="ws-pm" key={m.id}>
              <Icon name="milestone" /><span>{m.name}</span><em>{m.date}</em>
              <IconButton size="xs" icon="close" aria-label={'Remove ' + m.name} onClick={() => set({ milestones: f.milestones.filter(x => x.id !== m.id) })} />
            </div>
          ))}
          {ms && (
            <div className="ws-pm wx-add">
              <Icon name="milestone" />
              <Input bare autoFocus placeholder="Milestone name" aria-label="Milestone name" value={ms.name} onChange={e => setMs({ ...ms, name: e.target.value })}
                onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addMs() } if (e.key === 'Escape') { e.stopPropagation(); setMs(null) } }} />
              <DateButton label="Milestone date" className="ws-pm-date" value={ms.date} onChange={d => setMs({ ...ms, date: d })}>{ms.date || 'Date'}</DateButton>
            </div>
          )}
        </section>
      </div>
      <div className="ws-dfoot">
        <Button kind="primary" disabled={!f.team} onClick={create}>Create project</Button>
      </div>
    </Dialog>
  )
}

type IconTileSmallProps = { color: string; colorId: string | null; onColor: (id: string) => void }

function IconTileSmall({ color, colorId, onColor }: IconTileSmallProps) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLButtonElement>(null)
  const tile: CSSProperties & { '--tile': string } = { '--tile': colorId ? color : 'var(--status)' }
  return (
    <>
      <button type="button" ref={ref} className="ws-ptile" style={tile} aria-label="Choose icon" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(o => !o)}>
        <Icon name="project" />
      </button>
      {open && <Menu anchor={ref.current} onClose={() => setOpen(false)} width={184} items={PROJECT_COLORS.map(c => ({
        id: c.id, label: c.label, checked: colorId === c.id, iconNode: <i className="ws-ldot" style={{ background: c.color }} />, onSelect: () => onColor(c.id),
      }))} />}
    </>
  )
}
export const openNewProject = ({ team, initiative, onCreated }: { team?: string | undefined; initiative?: string | null | undefined; onCreated?: (id: string) => void } = {}) =>
  openDialog(close => <NewProject close={close} teamId={team} initiative={initiative} onCreated={onCreated} />)

const PROPS = [
  { id: 'summary', label: 'Summary' }, { id: 'priority', label: 'Priority' }, { id: 'status', label: 'Status' }, { id: 'health', label: 'Health' },
  { id: 'teams', label: 'Teams' }, { id: 'initiatives', label: 'Initiatives' }, { id: 'lead', label: 'Lead' }, { id: 'members', label: 'Members' },
  { id: 'start', label: 'Start date' }, { id: 'target', label: 'Target date' }, { id: 'issues', label: 'Issues' }, { id: 'labels', label: 'Labels' },
]
const GROUPINGS: [string, string][] = [['none', 'No grouping'], ['status', 'Status'], ['priority', 'Priority'], ['health', 'Health'], ['lead', 'Lead'], ['team', 'Team'], ['initiative', 'Initiative']]
const ORDERINGS: [string, string][] = [['manual', 'Manual'], ['name', 'Name'], ['status', 'Status'], ['priority', 'Priority'], ['health', 'Health'], ['lead', 'Lead'], ['start', 'Start date'], ['target', 'Target date'], ['issues', 'Issues']]
type ViewChange = Partial<ProjectsView> | ((view: ProjectsView) => Partial<ProjectsView>)
const CLOSED_CHOICES = [{ value: 'all', label: 'All' }, { value: 'none', label: 'None' }]
const PROJECT_VIEW: ProjectsView = { layout: 'list', grouping: 'none', ordering: 'manual', dir: 'asc', closed: 'all', collapsed: {}, props: { priority: true, status: true, health: true, lead: true, target: true, issues: true } }
const PROJECT_CHOICES = { layout: ['list', 'board'] as const, grouping: GROUPINGS.map(([id]) => id), ordering: ORDERINGS.map(([id]) => id), dir: ['asc', 'desc'] as const, closed: CLOSED_CHOICES.map(c => c.value) }
const STATUS_RANK = Object.fromEntries(PROJECT_STATUS.map((s, i) => [s.id, i]))
const CLOSED: string[] = ['completed', 'canceled']
const noAnchor = (x: number, y: number) => ({ left: x, right: x, top: y, bottom: y, width: 0, height: 0 })

type StatusCellProps = { p: Row; compact?: boolean; changes?: DayCounts[] | null }

function StatusCell({ p, compact, changes }: StatusCellProps) {
  const c = p.counts || { done: 0, active: 0, todo: 0 }
  const total = c.done + c.active + c.todo
  const pct = pctOf(c)
  const spark = !compact && changes && total > 0 && p.status !== 'backlog' ? sparkOf(changes) : null
  return (
    <span className="ws-lstatus">
      <ProjectStatusIcon status={p.status} progress={pct} />
      {!compact && <span className="ws-lpct">{pct}%</span>}
      {spark && <Sparkline className="ws-lspark" data={spark.done} target={spark.scope} width={32} height={14} tone="accent" showDot={false} label={`${pct}% complete`} />}
    </span>
  )
}

type Group = { id: string; label: string; glyph: ReactNode }
type ShownGroup = Group & { rows: Row[]; open: boolean; onToggle: () => void; keepEmpty: boolean }
type ProjectBoardProps = { groups: ShownGroup[]; onOpen: (p: Row) => void; onContext: (e: MouseEvent<HTMLDivElement>, p: Row) => void }

function ProjectBoard({ groups, onOpen, onContext }: ProjectBoardProps) {
  return (
    <Board className="ws-pboard">
      {groups.map(g => (
        <BoardColumn key={g.id} title={g.label} count={g.rows.length} glyph={g.glyph} width={320}>
          {g.rows.map(p => (
            <div key={p.id} onContextMenu={e => onContext(e, p)}>
              <BoardCard title={p.name} glyph={<Icon name="project" className="ws-pjicon" color={projectColor(p)} />} onClick={() => onOpen(p)}
                chips={<><HealthBadge health={healthId(p.health)} />{p.target && <span className="ws-bcard-date"><Icon name="calendar" />{p.target}</span>}</>}
                footer={<span className="ws-bcard-foot"><ProjectStatusIcon status={p.status} progress={pctOf(p.counts)} />{pctOf(p.counts)}%{p.lead && <Avatar id={p.lead} size={16} />}</span>} />
            </div>
          ))}
        </BoardColumn>
      ))}
    </Board>
  )
}

type Filter = { field: string; values: (string | number)[]; not?: boolean }
type Column = { key: string; label: string; width?: number; render: (p: Row) => ReactNode }
type ProjectsProps = { team?: Team | undefined; path?: string; query?: Record<string, string> }

export function Projects({ team }: ProjectsProps) {
  const health = useStore(s => s.settings.features?.['project-statuses']?.health !== false)
  const all = useProjects()
  const history = useProjectHistory()
  const projects = useMemo(() => team ? all.filter(p => p.team === team.id) : all, [all, team])
  const favorite = useStore(s => !!team && s.favorites.some(f => f.kind === 'team-projects' && f.id === team.id))
  const newProject = () => openNewProject({ team: team?.id })
  const people = useDisplayPeople()
  const teams = useStore(s => s.teams)
  const labels = useStore(s => s.labels)
  const initiatives = useStore(s => s.initiatives)
  const saved = useStore(s => s.projectsView)
  const view = useMemo(() => keptView(saved, PROJECT_VIEW, PROPS, PROJECT_CHOICES), [saved])
  const setView = (changes: ViewChange) => update({ projectsView: { ...view, ...(typeof changes === 'function' ? changes(view) : changes) } })
  const [filters, setFilters] = useState<Filter[]>([])
  const [pop, setPop] = useState<'filter' | 'display' | null>(null)
  const [dateFor, setDateFor] = useState<DateFor | null>(null)
  const [focusId, setFocusId] = useState<string | null>(null)
  const filterBtn = useRef<HTMLButtonElement>(null), displayBtn = useRef<HTMLButtonElement>(null), lastClick = useRef({ x: 0, y: 0 }), hoverId = useRef<string | null | undefined>(null)
  const sharing = useStore(s => available('sharing', s))
  const ctx = { people, teams, labels, initiatives, sharing }
  const [wrapRef, width] = useWidth()
  const compact = width > 0 && width < 900
  const teamsById = useMemo(() => new Map(teams.map(t => [t.id, t])), [teams])
  const initiativesById = useMemo(() => new Map(initiatives.map(i => [i.id, i])), [initiatives])
  const labelsById = useMemo(() => new Map(labels.map(l => [l.id, l])), [labels])

  const fields = useMemo(() => [
    { id: 'status', label: 'Status', icon: 'wsHexagon', options: PROJECT_STATUS.map(st => ({ value: st.id, label: st.label, iconNode: <ProjectStatusIcon status={st.id} /> })) },
    { id: 'priority', label: 'Priority', icon: 'priorityHigh', options: PRIORITIES.map(pr => ({ value: pr.id, label: pr.label, icon: pr.icon })) },
    { id: 'labels', label: 'Labels', icon: 'tag', options: labels.map(l => ({ value: l.id, label: l.name, iconNode: <i className="ws-ldot" style={{ background: l.color }} /> })) },
    ...(team ? [] : [{ id: 'team', label: 'Teams', icon: 'teams', options: teams.filter(availableTeam).map(t => ({ value: t.id, label: t.name, icon: teamIcon(t) })) }]),
    { id: 'lead', label: 'Lead', icon: 'wsLead', options: [...people.map(x => ({ value: x.id, label: x.name, iconNode: <Avatar person={x} size={16} /> })), { value: 'none', label: 'No lead', icon: 'person' }] },
    { id: 'members', label: 'Members', icon: 'members', options: people.map(x => ({ value: x.id, label: x.name, iconNode: <Avatar person={x} size={16} /> })) },
    ...(health ? [{ id: 'health', label: 'Health', icon: 'insights', options: HEALTH.map(h => ({ value: h.id, label: h.id, iconNode: <HealthBadge health={h.health} showLabel={false} /> })) }] : []),
    { id: 'initiative', label: 'Initiative', icon: 'initiatives', options: [...initiatives.map(i => ({ value: i.id, label: i.name, icon: 'initiative14' })), { value: 'none', label: 'No initiative', icon: 'initiatives' }] },
  ].map(f => ({ ...f, search: f.options.length > 6, options: f.options.map(o => ({ ...o, checked: !!filters.find(x => x.field === f.id)?.values.includes(o.value) })) })), [labels, teams, people, initiatives, health, team, filters])

  const valueOf = (p: Row, field: string) => {
    const values: Record<string, string[]> = { status: [p.status], priority: [p.priority || 'none'], labels: p.labels || [], team: [p.team], lead: [p.lead || 'none'], members: p.members || [], health: [p.health], initiative: [p.initiative || 'none'] }
    return values[field] || []
  }
  const leadNames = useMemo(() => view.ordering === 'lead' ? personNamesById(people) : null, [view.ordering, people])
  const list = useMemo(() => {
    let r = projects
    if (view.closed === 'none') r = r.filter(p => !CLOSED.includes(p.status))
    for (const f of filters) r = r.filter(p => valueOf(p, f.field).some(v => f.values.includes(v)) !== !!f.not)
    if (view.ordering === 'manual') return r
    return sortBy(r, { key: view.ordering, dir: view.dir }, {
      name: p => p.name.toLowerCase(), status: p => STATUS_RANK[p.status] ?? 9, health: p => healthRank(p.health), priority: p => PRIORITY_RANK[p.priority] ?? 9,
      lead: p => leadNames?.get(p.lead) || '~', start: p => dv(p.start) || 9999, target: p => dv(p.target) || 9999, issues: p => p.issues ?? 0,
    })
  }, [projects, filters, view.ordering, view.dir, view.closed, leadNames])

  const grouping = view.layout === 'board' && view.grouping === 'none' ? 'status' : view.grouping
  const groupBuckets = useMemo(() => {
    const keyOf: Record<string, (p: Row) => string> = {
      status: p => p.status,
      priority: p => p.priority || 'none',
      health: p => p.health,
      lead: p => p.lead || 'none',
      team: p => p.team,
      initiative: p => p.initiative || 'none',
    }
    const readKey = keyOf[grouping]
    if (!readKey) return null
    const defs: Record<string, () => Group[]> = {
      status: () => PROJECT_STATUS.map(st => ({ id: st.id, label: st.label, glyph: <ProjectStatusIcon status={st.id} /> })),
      priority: () => PRIORITIES.map(pr => ({ id: pr.id, label: pr.label, glyph: <Icon name={pr.icon} /> })),
      health: () => HEALTH.map(h => ({ id: h.id, label: h.id, glyph: <HealthBadge health={h.health} showLabel={false} /> })),
      lead: () => [...people.map(x => ({ id: x.id, label: x.name, glyph: <Avatar person={x} size={16} /> })), { id: 'none', label: 'No lead', glyph: <Icon name="person" /> }],
      team: () => teams.map(t => ({ id: t.id, label: t.name, glyph: <Icon name={teamIcon(t) || 'teamClient'} /> })),
      initiative: () => [...initiatives.map(i => ({ id: i.id, label: i.name, glyph: <Icon name="initiative14" /> })), { id: 'none', label: 'No initiative', glyph: <Icon name="initiatives" /> }],
    }
    const map = new Map<string, Row[]>()
    for (const p of list) {
      const k = readKey(p)
      const bucket = map.get(k)
      if (bucket) bucket.push(p)
      else map.set(k, [p])
    }
    return defs[grouping]!().map(g => ({ ...g, rows: map.get(g.id) ?? [] }))
  }, [grouping, list, people, teams, initiatives])
  const groups: ShownGroup[] | null = groupBuckets
    ? groupBuckets
      .map(g => ({ ...g, open: !view.collapsed?.[g.id], onToggle: () => setView(v => ({ collapsed: { ...v.collapsed, [g.id]: !v.collapsed?.[g.id] } })), keepEmpty: view.layout === 'board' }))
      .filter(g => g.rows.length || view.layout === 'board')
    : null
  const flat = groups ? groups.filter(g => g.open !== false).flatMap(g => g.rows) : list

  const open = (p: Row) => navigate('/project/' + p.id)
  const rowMenu = (p: Row): MenuItem[] => projectRowMenu(p, ctx, {
    onDate: kind => setDateFor({ kind, id: p.id, anchor: noAnchor(lastClick.current.x, lastClick.current.y) }),
    onDelete: () => deleteProject(p.id),
  })
  const [boardMenu, setBoardMenu] = useState<{ anchor: Anchor; id: string } | null>(null)
  const onBoardContext = (e: MouseEvent<HTMLDivElement>, p: Row) => { e.preventDefault(); lastClick.current = { x: e.clientX, y: e.clientY }; setBoardMenu({ anchor: noAnchor(e.clientX, e.clientY), id: p.id }) }
  const move = (dir: number) => {
    if (!flat.length) return
    const at = flat.findIndex(p => p.id === (focusId ?? hoverId.current))
    const next = flat[Math.min(flat.length - 1, Math.max(0, at < 0 ? (dir > 0 ? 0 : flat.length - 1) : at + dir))]!
    setFocusId(next.id)
    document.querySelector(`[data-project="${next.id}"]`)?.closest('tr')?.scrollIntoView({ block: 'nearest' })
  }
  const live = view.layout === 'list' && !!flat.length
  useHotkey('j|arrowdown', () => move(1), { enabled: live })
  useHotkey('k|arrowup', () => move(-1), { enabled: live })
  useHotkey('enter|o', () => focusId && navigate('/project/' + focusId), { enabled: live && !!focusId })
  useHotkey('escape', () => setFocusId(null), { enabled: !!focusId })
  useHotkey('f', () => setPop('filter'))
  useHotkey('alt+f', () => { const p = all.find(x => x.id === (focusId ?? hoverId.current)); if (p) toggleFavorite(p) })

  const toggleFilter = (field: string, value: string | number) => setFilters(cur => {
    const f = cur.find(x => x.field === field)
    if (!f) return [...cur, { field, values: [value] }]
    const values = f.values.includes(value) ? f.values.filter(v => v !== value) : [...f.values, value]
    return values.length ? cur.map(x => x === f ? { ...f, values } : x) : cur.filter(x => x !== f)
  })
  const chooseFilter: NonNullable<ComponentProps<typeof FilterBar>['onAdd']> = (_, field, option) => toggleFilter(field.id, option!.value)
  const clearFilters = () => setFilters([])
  const barFilters = filters.map(f => {
    const def = fields.find(x => x.id === f.field)
    const names = f.values.map(v => def?.options.find(o => o.value === v)?.label ?? v)
    return { id: f.field, field: def?.label ?? f.field, fieldIcon: def?.icon, operator: f.not ? 'is not' : 'is', value: names.length > 2 ? `${names.length} values` : names.join(', ') }
  })
  const filterStrip = filters.length > 0 && (
    <div className="ws-fstrip">
      <FilterBar filters={barFilters} availableFilters={fields} onClear={clearFilters} onAdd={chooseFilter}
        onRemove={field => setFilters(cur => cur.filter(f => f.field !== field))}
        onToggleOperator={(field, op) => setFilters(cur => cur.map(f => f.field === field ? { ...f, not: op === 'is not' } : f))} />
    </div>
  )

  const shown = PROPS.filter(x => view.props[x.id] && (health || x.id !== 'health'))
  const display = (
    <Popover anchor={displayBtn.current} onClose={() => setPop(null)} align="end" width={330} className="ws-pdisp" label="Display options">
      <DisplayPopover inline={false}
        view={view.layout} onViewChange={v => setView({ layout: v })}
        grouping={view.grouping} groupingOptions={GROUPINGS.map(([value, label]) => ({ value, label }))} onGroupingChange={g => setView({ grouping: g })}
        ordering={view.ordering} orderingOptions={ORDERINGS.map(([value, label]) => ({ value, label }))} onOrderingChange={o => setView({ ordering: o, dir: 'asc' })}
        properties={view.layout === 'list' ? PROPS.filter(x => health || x.id !== 'health').map(x => ({ ...x, visible: !!view.props[x.id] })) : []}
        onToggleProperty={(id, v) => setView(cur => ({ props: { ...cur.props, [id]: v } }))}
        onReset={() => update({ projectsView: undefined })} />
      <div className="dpop-section ws-pdisp-closed">
        <div className="dpop-row">
          <span className="dpop-row-label">Show closed projects</span>
          <Select size="sm" value={view.closed} options={CLOSED_CHOICES} onChange={v => setView({ closed: v })} ariaLabel="Show closed projects" width={180} />
        </div>
      </div>
    </Popover>
  )

  const toggleTeamFavorite = () => {
    update(s => ({ favorites: favorite ? s.favorites.filter(f => !(f.kind === 'team-projects' && f.id === team!.id)) : [...s.favorites, { kind: 'team-projects', id: team!.id, label: team!.name + ' projects' }] }))
    toast(favorite ? 'Removed from favorites' : 'Added to favorites')
  }
  const title = team ? (
    <Crumbs items={[{ label: <span className="ws-crumb"><Icon name={teamIcon(team) || 'teamClient'} size={16} style={{ color: team.color }} /><span className="ws-crumb-name">{team.name}</span></span>, to: '/team/' + team.id }, { label: 'Projects' }]}
      after={<span className="ws-crumb-acts"><IconButton icon="star" label={favorite ? 'Remove from favorites' : 'Favorite'} pressed={favorite} onClick={toggleTeamFavorite} /></span>} />
  ) : 'Projects'
  const create = { label: 'New project', onClick: newProject }
  const tools = (
    <>
      <IconButton ref={filterBtn} icon="filter" label="Filter" keys="F" kind="secondary" pressed={pop === 'filter' || filters.length > 0} onClick={() => setPop(x => x === 'filter' ? null : 'filter')} />
      <IconButton ref={displayBtn} icon="display" label="Display options" kind="secondary" pressed={pop === 'display'} onClick={() => setPop(x => x === 'display' ? null : 'display')} />
      <InfoButton icon="details" label="Details" title="Details" rows={[['Projects', projects.length], ...(health ? HEALTH.map((h): [string, ReactNode] => [h.id, projects.filter(p => p.health === h.id).length]) : [])]} />
      <AgentButton context={team ? { team: team.id } : { type: 'workspace' }} />
    </>
  )
  const overlays = (
    <>
      {pop === 'filter' && <FilterMenu anchor={filterBtn.current} onClose={() => setPop(null)} align="end" width={220}
        placeholder="Add filter…" searchShortcut="F" availableFilters={fields} onAdd={chooseFilter}
        actions={available('localRunner') ? [{ id: 'ask', label: 'Ask Legan to filter', icon: 'sparkle', onSelect: () => actions.askLegan?.('Filter these projects', { kind: 'filter' }) }] : []} />}
      {pop === 'display' && display}
      {dateFor && (() => {
        const p = all.find(x => x.id === dateFor.id)
        if (!p) return null
        const label = dateFor.kind === 'start' ? 'Start date' : 'Target date'
        return <StoryDatePopover anchor={dateFor.anchor} label={label} onClose={() => setDateFor(null)} value={p[dateFor.kind]}
          onChange={v => setProject(p.id, { [dateFor.kind]: v }, v ? `${myName(people)} set the ${label.toLowerCase()} to ${v}` : `${myName(people)} cleared the ${label.toLowerCase()}`)} />
      })()}
      {boardMenu && (() => { const p = all.find(x => x.id === boardMenu.id); return p && <Menu anchor={boardMenu.anchor} onClose={() => setBoardMenu(null)} items={rowMenu(p)} width={232} /> })()}
    </>
  )

  if (!projects.length) {
    return (
      <Collection title={title} label="Projects" create={create} tools={tools}>
        <EmptyState illustration="projects" variant="feature" title={team ? 'No projects in ' + team.name + ' yet' : 'No projects yet'}
          action={<Button kind="primary" onClick={newProject}>Create new project<EmptyChord keys={['N', 'P']} /></Button>} />
        {overlays}
      </Collection>
    )
  }

  const column: Record<string, Column | null> = {
    summary: null,
    health: { key: 'health', label: 'Health', width: compact ? 56 : 136, render: p => <HealthBadge health={healthId(p.health)} showLabel={!compact} interactive title={p.health ? `${p.health}. Write an update.` : 'No updates. Write an update.'} onClick={e => { e.stopPropagation(); navigate('/project/' + p.id + '?tab=activity&compose=1') }} /> },
    priority: { key: 'priority', label: 'Priority', width: 68, render: p => <span className="ws-lpri" role="img" aria-label={PRIORITY_LABEL[p.priority] || 'No priority'} title={PRIORITY_LABEL[p.priority] || 'No priority'}><Icon name={PRIORITY_ICON[p.priority] || 'priorityNone'} /></span> },
    teams: { key: 'teams', label: 'Teams', width: 120, render: p => { const t = teamsById.get(p.team); return t ? <span className="ws-lmeta"><Icon name={teamIcon(t) || 'teamClient'} /><span className="ws-pill-text">{t.name}</span></span> : null } },
    initiatives: { key: 'initiatives', label: 'Initiatives', width: 132, render: p => { const i = p.initiative ? initiativesById.get(p.initiative) : undefined; return i ? <span className="ws-lmeta"><Icon name="initiative14" /><span className="ws-pill-text">{i.name}</span></span> : null } },
    lead: { key: 'lead', label: 'Lead', width: 60, render: p => (p.lead ? <Avatar id={p.lead} size={18} /> : null) },
    members: { key: 'members', label: 'Members', width: 88, render: p => (p.members?.length ? <AvatarStack ids={p.members.slice(0, 3)} size={18} /> : null) },
    start: { key: 'start', label: 'Start date', width: 93, render: p => <span className="ws-ldate">{p.start || ''}</span> },
    target: { key: 'target', label: 'Target date', width: 93, render: p => <span className="ws-ldate">{p.target || ''}</span> },
    issues: { key: 'issues', label: 'Issues', width: 63, render: p => <span className="ws-lcount">{p.issues ?? 0}</span> },
    labels: { key: 'labels', label: 'Labels', width: 140, render: p => <span className="ws-llabels">{(p.labels || []).map(id => labelsById.get(id)).filter(l => !!l).slice(0, 2).map(l => <span key={l.id} className="ws-plabel"><i className="ws-ldot" style={{ background: l.color }} /><span className="ws-pill-text">{l.name}</span></span>)}</span> },
    status: { key: 'status', label: 'Status', width: compact ? 56 : 133, render: p => <StatusCell p={p} compact={compact} changes={history.of(p)} /> },
  }
  const columns: Column[] = [
    { key: 'name', label: 'Name', render: p => (
      <span className="ws-lname" data-project={p.id} data-focused={focusId === p.id || undefined}>
        <Icon name="project" size={16} className="ws-pjicon" color={projectColor(p)} /><b>{p.name}</b>
        {view.props['summary'] && p.summary && <span className="ws-lsummary">{p.summary}</span>}
      </span>
    ) },
    ...['health', 'priority', 'teams', 'initiatives', 'lead', 'members', 'start', 'target', 'issues', 'labels', 'status'].filter(k => shown.some(x => x.id === k)).map(k => column[k]!),
  ]
  const fitted = fitColumns(columns, width, LIST_GIVES_WAY)

  const body = !list.length ? (
    <EmptyState variant="compact" illustration="filter" title="No matching projects" action={<Button onClick={() => { clearFilters(); setView({ closed: 'all' }) }}>Clear filters</Button>} />
  ) : view.layout === 'board' ? (
    <ProjectBoard groups={groups!} onOpen={open} onContext={onBoardContext} />
  ) : (
    <div ref={wrapRef} className="ws-ptable-wrap" onContextMenuCapture={e => { lastClick.current = { x: e.clientX, y: e.clientY } }}
      onMouseOver={e => { hoverId.current = (e.target as HTMLElement).closest?.('tr')?.querySelector<HTMLElement>('[data-project]')?.dataset['project'] ?? hoverId.current }}
      onFocus={e => { hoverId.current = (e.target as HTMLElement).closest?.('tr')?.querySelector<HTMLElement>('[data-project]')?.dataset['project'] ?? hoverId.current }}
      onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) hoverId.current = null }}
      onMouseLeave={() => { hoverId.current = null }}>
      <DataTable label="Projects" className="ws-dtable ws-ptable" columns={fitted} rows={groups ? undefined : list} groups={groups || undefined}
        selectedIds={focusId ? [focusId] : undefined} onRowClick={open} rowActions={rowMenu} />
    </div>
  )

  return (
    <Collection title={title} label="Projects" create={create} tools={tools} filters={filterStrip} contained={view.layout === 'board'}>
      {body}
      {overlays}
    </Collection>
  )
}

const myName = (people: { id: string; first: string }[]) => people.find(x => x.id === getState().session.me)?.first || 'Someone'

type ProjectTableProps = { projects: Row[] }

export function ProjectTable({ projects }: ProjectTableProps) {
  const people = useDisplayPeople()
  const teams = useStore(s => s.teams)
  const labels = useStore(s => s.labels)
  const initiatives = useStore(s => s.initiatives)
  const history = useProjectHistory()
  const [dateFor, setDateFor] = useState<DateFor | null>(null)
  const lastClick = useRef({ x: 0, y: 0 })
  const sharing = useStore(s => available('sharing', s))
  const ctx = { people, teams, labels, initiatives, sharing }
  const [wrapRef, width] = useWidth()
  const narrow = width > 0 && width < 640
  const rowMenu = (p: Row): MenuItem[] => projectRowMenu(p, ctx, {
    onDate: kind => setDateFor({ kind, id: p.id, anchor: noAnchor(lastClick.current.x, lastClick.current.y) }),
    onDelete: () => deleteProject(p.id),
  })
  const columns: Column[] = [
    { key: 'name', label: 'Name', render: p => <span className="ws-lname" data-project={p.id}><Icon name="project" size={16} className="ws-pjicon" color={projectColor(p)} /><b>{p.name}</b></span> },
    { key: 'health', label: 'Health', width: narrow ? 64 : 136, render: p => <HealthBadge health={healthId(p.health)} showLabel={!narrow} /> },
    { key: 'lead', label: 'Lead', width: 60, render: p => (p.lead ? <Avatar id={p.lead} size={18} /> : null) },
    { key: 'target', label: 'Target date', width: 93, render: p => <span className="ws-ldate">{p.target || ''}</span> },
    { key: 'progress', label: 'Progress', width: narrow ? 92 : 133, render: p => <StatusCell p={p} changes={narrow ? null : history.of(p)} /> },
  ]
  const p = dateFor && projects.find(x => x.id === dateFor.id)
  return (
    <div ref={wrapRef} className="ws-ptable-wrap" onContextMenuCapture={e => { lastClick.current = { x: e.clientX, y: e.clientY } }}>
      <DataTable label="Projects" className="ws-dtable ws-ptable" columns={fitColumns(columns, width, TABLE_GIVES_WAY)} rows={projects} onRowClick={x => navigate('/project/' + x.id)} rowActions={rowMenu} />
      {p && <StoryDatePopover anchor={dateFor.anchor} label={dateFor.kind === 'start' ? 'Start date' : 'Target date'} onClose={() => setDateFor(null)} value={p[dateFor.kind]}
        onChange={v => setProject(p.id, { [dateFor.kind]: v })} />}
    </div>
  )
}

function useWidth(): readonly [(node: HTMLElement | null) => void, number] {
  const [el, setEl] = useState<HTMLElement | null>(null)
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    if (!el) return
    const measure = () => setWidth(el.clientWidth)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [el])
  return [setEl, width] as const
}
