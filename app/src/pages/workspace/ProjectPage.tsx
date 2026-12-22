import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Issue, Milestone, Project } from '../../../../shared/index.ts'
import { copyWithToast, Avatar, AvatarStack, Button, Crumbs, EmptyState, Icon, IconButton, Input, Menu, Panel, ProgressRing, PropertyList, SegmentedControl, Tabs, Tooltip, useCut, useHotkey } from '../../design-system/index.ts'
import { useDisplayPeople } from '../../lib/presentation.ts'
import { navigate } from '../../lib/router.ts'
import { uid, useStore } from '../../lib/store.ts'
import { available, factoryOn } from '../../lib/available.ts'
import { actions } from '../../shell/actions.ts'
import { AgentButton } from '../../shell/AgentButton.tsx'
import { pageLink } from '../../lib/pageLink.ts'
import { FACTORY_TABS, type FactoryTab } from '../factory/tabs.ts'
import { Insights } from '../issues-list/SidePanels.tsx'
import { useProjects, PRIORITY_ICON, PRIORITY_LABEL, PRIORITY_MENU, STATUS_MENU, DateButton, ProjectStatusIcon, StoryDatePopover, pctOf, projectColor, projectStatus } from './common.tsx'
import { TODAY_SHORT, dayOf, dv, shortDate, toIso } from './kit/dates.ts'
import { todayISO } from '../../lib/issueFields.ts'
import { PickButton } from './kit/pick.tsx'
import { DescriptionEditor, Editable, IconTile, InspectorCard, LatestCard, MoreButton, PropRow } from './DetailParts.tsx'
import { UpdatesTab } from './Updates.tsx'
import { ProjectEngagement } from './ProjectEngagement.tsx'
import './ProjectPage.css'
import { useProjectIssues } from './ProjectIssues.tsx'
import { deleteProject, projectMoreMenu, projectPickers, setProject, teamIcon, toggleFavorite, toggleSubscribed } from './projectActions.tsx'

type Row = ReturnType<typeof useProjects>[number]
type Tab = 'overview' | 'activity' | 'issues' | FactoryTab['id']
type Side = 'insights' | 'details'
type CutRef = ReturnType<typeof useCut<HTMLSpanElement>>[0]

const ACTIVITY_TABS: (string | undefined)[] = ['activity', 'updates']

function PillTip({ name, children }: { name?: string | undefined; children: (ref: CutRef) => ReactNode }) {
  const [ref, cut] = useCut<HTMLSpanElement>()
  return <Tooltip label={cut && name ? name : ''}>{children(ref)}</Tooltip>
}

type ProjectPageProps = { params: { id: string }; query: { tab?: string | undefined; compose?: string | undefined } }

export function ProjectPage({ params, query }: ProjectPageProps) {
  const p = useProjects().find(x => x.id === params.id)
  const factory = useStore(factoryOn)
  if (!p) return <Panel title={<Crumbs items={[{ label: 'Projects', to: '/projects' }, { label: 'Not found' }]} />}><EmptyState title="Project not found" text="It may have been deleted." action={<Button kind="primary" onClick={() => navigate('/projects')}>Back to projects</Button>} /></Panel>
  const tab = factory && FACTORY_TABS.some(t => t.id === query.tab) ? query.tab as FactoryTab['id'] : query.tab === 'issues' ? 'issues' : ACTIVITY_TABS.includes(query.tab) ? 'activity' : 'overview'
  const compose = query.compose === 'comment' ? 'comment' : query.compose ? 'update' : null
  return <ProjectBody key={p.id} p={p} tab={tab} compose={compose} />
}

function Diamond({ done }: { done?: boolean }) {
  return (
    <svg className={'ws-diamond' + (done ? ' is-done' : '')} viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
      <path d="M6 .9 11.1 6 6 11.1.9 6Z" strokeWidth="1.4" strokeLinejoin="round" />
    </svg>
  )
}

type MilestoneProps = { p: Pick<Project, 'id' | 'milestones'>; adding: boolean; setAdding: (adding: boolean) => void }

function MilestoneList({ p, adding, setAdding }: MilestoneProps) {
  const [name, setName] = useState('')
  const [date, setDate] = useState('')
  const ms = p.milestones || []
  const set = (next: Milestone[]) => setProject(p.id, { milestones: next })
  const add = () => {
    if (name.trim()) set([...ms, { id: uid('m'), name: name.trim(), date, done: false, count: 0, total: 0 }])
    setName(''); setDate(''); setAdding(false)
  }
  return (
    <>
      {ms.map(m => (
        <div key={m.id} className="ws-mrow">
          {/* oxlint-disable-next-line outtrue/no-rebuilt-primitives */}
          <button type="button" className="ws-mtoggle halo sq" aria-pressed={m.done} aria-label={m.done ? `Mark ${m.name} as not done` : `Mark ${m.name} as done`}
            onClick={() => set(ms.map(x => (x.id === m.id ? { ...x, done: !x.done, count: !x.done ? x.total : x.count } : x)))}>
            <Diamond done={m.done} />
          </button>
          <span className="ws-mname">{m.name}</span>
          <span className="ws-mcount">{m.total ? `${Math.round(m.count / m.total * 100)}% of ${m.total}` : ''}</span>
          <DateButton className="ws-mdate" value={m.date} onChange={v => set(ms.map(x => (x.id === m.id ? { ...x, date: v } : x)))} label={`Date for ${m.name}`}>{m.date || 'No date'}</DateButton>
          {/* oxlint-disable-next-line outtrue/no-rebuilt-primitives */}
          <button type="button" className="ws-mrm" aria-label={'Remove ' + m.name} onClick={() => set(ms.filter(x => x.id !== m.id))}><Icon name="close" /></button>
        </div>
      ))}
      {adding && (
        <div className="ws-mrow wx-adding">
          <span className="ws-mtoggle"><Diamond /></span>
          <Input bare autoFocus className="ws-mname" placeholder="Milestone name" value={name} aria-label="Milestone name" onChange={e => setName(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') add(); if (e.key === 'Escape') { e.stopPropagation(); setAdding(false); setName('') } }} />
          <DateButton className="ws-mdate" value={date} onChange={setDate} label="Milestone date">{date || 'Date'}</DateButton>
          <Button size="sm" kind="primary" onClick={add}>Add</Button>
        </div>
      )}
    </>
  )
}

function MilestonesCard({ p, adding, setAdding }: MilestoneProps) {
  return (
    <InspectorCard title="Milestones" action={<IconButton icon="plus" size="sm" label="Add milestone" onClick={() => setAdding(true)} />}>
      {!(p.milestones || []).length && !adding && (
        <p className="ws-icard-note">
          Add milestones to organize work within your project and break it into more granular stages.
          {available('localRunner') && <>{' '}
            {/* oxlint-disable-next-line outtrue/no-rebuilt-primitives */}
            <button type="button" className="ws-learn" onClick={() => actions.askLegan?.('How should I use milestones in a project?')}>Learn more</button>
          </>}
        </p>
      )}
      <MilestoneList p={p} adding={adding} setAdding={setAdding} />
    </InspectorCard>
  )
}

type ProgressProps = { p: Row; linked: Issue[] }

function BurnUp({ p, linked }: ProgressProps) {
  const c = p.counts || { done: 0, active: 0, todo: 0 }
  const scope = c.done + c.active + c.todo
  const started = c.done + c.active
  const created = linked.map(i => i.created).filter(Boolean).sort((a, b) => dv(a) - dv(b))[0]
  const todayIso = todayISO(toIso(TODAY_SHORT))
  const today = shortDate(todayIso)
  const startLabel = p.start || (created && shortDate(toIso(created))) || shortDate(new Date(Date.parse(todayIso) - 14 * 864e5).toISOString().slice(0, 10))
  const s0 = dayOf(startLabel), nowRaw = Math.max(dayOf(today), s0 + 1)
  const endLabel = p.target || null
  const targetDay = endLabel ? dayOf(endLabel) : nowRaw + 14
  const end = Math.max(targetDay, nowRaw + 14)
  const now = endLabel && targetDay <= nowRaw ? Math.max(s0 + 1, Math.round(s0 + (end - s0) * 0.65)) : nowRaw
  const W = 356, H = 150, top = 8, base = H - 18
  const x = (d: number) => ((d - s0) / (end - s0)) * W
  const y = (v: number) => base - (scope ? v / scope : 0) * (base - top)
  const tx = x(now)
  const rise = (v: number, from: number) => `M${x(from)} ${base} C${(x(from) + tx) / 2} ${base} ${(x(from) + tx) / 2} ${y(v)} ${tx} ${y(v)}`
  const mid = s0 + (now - s0) * .45
  const scopePath = `${rise(scope, s0 + (now - s0) * .2)} L${W} ${y(scope)}`
  const startedPath = rise(started, mid)
  const donePath = c.done ? rise(c.done, s0 + (now - s0) * .6) : `M${x(s0)} ${base} L${tx} ${base}`
  return (
    <svg className="ws-burnup" viewBox={`0 0 ${W} ${H}`} width="100%" role="img"
      aria-label={`${scope} in scope, ${started} started, ${c.done} completed as of ${today}`}>
      <line className="wx-axis" x1="0" x2={W} y1={base} y2={base} />
      <line className="wx-today" x1={tx} x2={tx} y1={top} y2={base} />
      <path className="wx-proj-area" d={`M${tx} ${y(c.done)} L${W} ${y(scope)} L${W} ${y(c.done + (scope - c.done) * .55)} Z`} />
      <path className="wx-proj" d={`M${tx} ${y(c.done)} L${W} ${y(scope)}`} />
      <path className="wx-proj" d={`M${tx} ${y(c.done)} L${W} ${y(c.done + (scope - c.done) * .55)}`} />
      <path className="wx-started-area" d={`${startedPath} L${tx} ${base} Z`} />
      <path className="wx-scope" d={scopePath} />
      <path className="wx-started" d={startedPath} />
      <path className="wx-done" d={donePath} />
      <circle className="wx-started-dot" cx={tx} cy={y(started)} r="3" />
      <circle className="wx-done-dot" cx={tx} cy={y(c.done)} r="3" />
      <text className="wx-tick" x="0" y={H - 2}>{startLabel}</text>
      <text className="wx-tick" x={tx} y={H - 2} textAnchor="middle">{today}</text>
      <text className="wx-tick" x={W} y={H - 2} textAnchor="end">{endLabel || 'No target'}</text>
    </svg>
  )
}

function ProgressInspector({ p, linked }: ProgressProps) {
  const people = useDisplayPeople()
  const labels = useStore(s => s.labels)
  const [by, setBy] = useState('assignees')
  const c = p.counts || { done: 0, active: 0, todo: 0 }
  const groups = useMemo(() => {
    const map = new Map<string, { done: number; total: number }>()
    linked.forEach(i => {
      const keys = by === 'assignees' ? [i.assignee || 'none'] : (i.labels?.length ? i.labels : ['none'])
      keys.forEach(k => { const g = map.get(k) || { done: 0, total: 0 }; g.total++; if (i.status === 'done') g.done++; map.set(k, g) })
    })
    return [...map].sort((a, b) => b[1].total - a[1].total)
  }, [linked, by])
  if (!(c.done + c.active + c.todo) && !linked.length) return (
    <InspectorCard title="Progress" className="wx-progress">
      <p className="ws-icard-note">Progress appears once the project has issues.</p>
    </InspectorCard>
  )
  return (
    <InspectorCard title="Progress" className="wx-progress">
      <div className="ws-legend">
        <div><span><i className="wx-sq wx-scope" />Scope</span><b>{c.done + c.active + c.todo}</b></div>
        <div><span><i className="wx-sq wx-started" />Started</span><b>{c.done + c.active}</b></div>
        <div><span><i className="wx-sq wx-done" />Completed</span><b>{c.done}</b></div>
      </div>
      <BurnUp p={p} linked={linked} />
      <SegmentedControl className="ws-pby" label="Group progress by" options={[{ id: 'assignees', label: 'Assignees' }, { id: 'labels', label: 'Labels' }]} value={by} onChange={setBy} />
      <div className="ws-pgroups">
        {groups.map(([k, g]) => {
          const person = by === 'assignees' ? people.find(x => x.id === k) : undefined
          const label = by === 'labels' ? labels.find(l => l.id === k) : undefined
          return (
            <div key={k} className="ws-pgroup">
              {by === 'assignees' ? (person ? <Avatar person={person} size={16} /> : <Icon name="person" />) : <i className="ws-ldot" style={{ background: label?.color }} />}
              <span>{person?.name || label?.name || (by === 'assignees' ? 'No assignee' : 'No label')}</span>
              <ProgressRing done={g.done} total={g.total} size="sm" />
            </div>
          )
        })}
        {!groups.length && <div className="ws-icard-note">No issues in this project yet.</div>}
      </div>
    </InspectorCard>
  )
}

type ProjectBodyProps = { p: Row; tab: Tab; compose: 'comment' | 'update' | null }

function ProjectBody({ p, tab, compose }: ProjectBodyProps) {
  const people = useDisplayPeople()
  const teams = useStore(s => s.teams)
  const updates = useStore(s => s.updates)
  const initiatives = useStore(s => s.initiatives)
  const labels = useStore(s => s.labels)
  const meId = useStore(s => s.session.me)
  const agentOpen = useStore(s => !!s.agentPanel)
  const factory = useStore(factoryOn)
  const [side, setSide] = useState<Side | null>(null)
  const shown = agentOpen ? null : side
  const toggleSide = (id: Side) => {
    if (agentOpen) actions.askLegan?.()
    setSide(shown === id ? null : id)
  }
  const [addingMs, setAddingMs] = useState(false)
  const [descOpen, setDescOpen] = useState(true)
  const [msOpen, setMsOpen] = useState(true)
  const [datePick, setDatePick] = useState<'start' | null>(null)
  const [keyPick, setKeyPick] = useState<'labels' | null>(null)
  const plusRef = useRef<HTMLSpanElement>(null)
  const issueList = useProjectIssues(p, { active: tab === 'issues' })
  const who = people.find(x => x.id === meId)?.first || 'Someone'
  const latest = updates.find(u => u.kind === 'project' && u.target === p.id)
  const lead = people.find(x => x.id === p.lead)
  const team = teams.find(t => t.id === p.team)
  const ini = initiatives.find(i => i.id === p.initiative)
  const members = (p.members || []).map(id => people.find(x => x.id === id)).filter(x => !!x)
  const plabels = (p.labels || []).map(id => labels.find(l => l.id === id)).filter(l => !!l)
  const st = projectStatus(p.status)
  const pct = pctOf(p.counts)
  const pick = projectPickers(p, { people, teams, labels, initiatives })
  const set = (changes: Partial<Project>, note?: string) => setProject(p.id, changes, note)
  const setDate = (field: 'start' | 'target', v: string) => set({ [field]: v }, field === 'target'
    ? (v ? `${who} set the target to ${v}` : `${who} cleared the target`)
    : (v ? `${who} set the start date to ${v}` : `${who} cleared the start date`))
  const go = (t: string, write?: string) => navigate('/project/' + p.id + (t === 'overview' ? '' : '?tab=' + t + (write ? '&compose=' + write : '')))
  const del = () => { deleteProject(p.id, { onRestore: () => navigate('/project/' + p.id) }); navigate('/projects') }
  const link = pageLink()
  const overview = tab === 'overview'

  useHotkey('escape', () => navigate(team ? '/team/' + team.id + '/projects' : '/projects'), { enabled: !issueList.busy })
  useHotkey('alt+f', () => toggleFavorite(p), { enabled: tab !== 'issues' })
  useHotkey('p l', () => setKeyPick('labels'), { enabled: overview && !shown && !plabels.length })

  const leadMenu = { width: 240, search: true, placeholder: 'Set project lead…', searchShortcut: 'P A', hotkey: 'p a' }
  const membersMenu = { width: 240, search: true, placeholder: 'Add members…', searchShortcut: 'P M', hotkey: 'p m' }
  const teamsMenu = { width: 220, search: true, placeholder: 'Change team…', searchShortcut: 'P T', hotkey: 'p t' }
  const labelsMenu = { width: 240, search: true, placeholder: 'Add labels…', searchShortcut: 'P L', hotkey: 'p l' }
  const membersLabel = members.length ? `${members.length} ${members.length === 1 ? 'member' : 'members'}` : null
  const statusIcon = (size: number) => <ProjectStatusIcon status={p.status} progress={pct} size={size} />

  const title = (
    <Crumbs items={[
      { label: <span className="ws-crumb"><Icon name={teamIcon(team) || 'teamClient'} size={16} /><span className="ws-crumb-name">{team?.name || 'Projects'}</span></span>, to: team ? '/team/' + team.id + '/projects' : '/projects' },
      { label: <span className="ws-crumb"><Icon name="project" size={16} className="ws-pjicon" style={{ color: projectColor(p) }} /><span className="ws-crumb-name">{p.name}</span></span> },
    ]} after={
      <span className="ws-crumb-acts">
        <IconButton icon="star" label={p.starred ? 'Remove from favorites' : 'Add to favorites'} pressed={!!p.starred} onClick={() => toggleFavorite(p)} />
        <MoreButton label="Project actions" items={projectMoreMenu(p, { onDelete: del, onActivity: () => go('activity') })} />
      </span>
    } />
  )
  const actionsRight = (
    <>
      <IconButton icon="link" label="Copy project link" onClick={() => copyWithToast(link, 'Link copied')} />
      {available('members') && <IconButton icon="bell" label={p.unsubscribed ? 'Subscribe to notifications' : 'Unsubscribe from notifications'} onClick={() => toggleSubscribed(p)} />}
    </>
  )
  const tabs = [{ id: 'overview', label: 'Overview' }, { id: 'activity', label: 'Activity' }, { id: 'issues', label: 'Issues' }, ...(factory ? FACTORY_TABS : [])]
  const made = FACTORY_TABS.find(t => t.id === tab)
  const toolbar = (
    <>
      <Tabs className="ws-ptabs scroll-fade-x" tabs={tabs} value={tab} onChange={t => go(t)} />
      <div className="panel-tool-group">
        {tab === 'issues' && issueList.tools}
        {made && <Button icon="plus" className="ws-new" onClick={() => made.action.run(p)}><span className="ws-new-label">{made.action.label}</span></Button>}
        {!made && <IconButton icon="insights" kind="secondary" label={shown === 'insights' ? 'Close project insights' : 'Open project insights'} pressed={shown === 'insights'} onClick={() => toggleSide('insights')} />}
        {!made && <IconButton icon="details" kind="secondary" label={shown === 'details' ? 'Close project details' : 'Open project details'} pressed={shown === 'details'} onClick={() => toggleSide('details')} />}
        <AgentButton className="ws-agent" context={{ type: 'project', id: p.id }} />
      </div>
    </>
  )

  useEffect(() => {
    const open = document.querySelector('.ws-ptabs > [aria-selected=true]')
    if (!open?.parentElement) return
    const show = () => open.scrollIntoView({ block: 'nearest', inline: 'center' })
    show()
    const resized = new ResizeObserver(show)
    resized.observe(open.parentElement)
    return () => resized.disconnect()
  }, [tab])

  const plusItems = [
    ...(!p.start ? [{ id: 'start', label: 'Start date', icon: 'calendar', onSelect: () => setDatePick('start') }] : []),
    ...(!ini ? [{ id: 'ini', label: 'Initiative', icon: 'initiatives', submenu: pick.initiatives, submenuWidth: 220 }] : []),
    ...(!plabels.length ? [{ id: 'labels', label: 'Labels', icon: 'tag', submenu: pick.labels, submenuWidth: 220, submenuSearch: pick.labels.length > 6 }] : []),
  ]
  const chips = (
    <div className="ws-pills">
      <PickButton className="ws-pill" items={pick.status} {...STATUS_MENU} label="Status">{statusIcon(14)}{st.label}</PickButton>
      <PickButton className={'ws-pill' + (p.priority && p.priority !== 'none' ? '' : ' noval')} items={pick.priority} {...PRIORITY_MENU} label="Priority">
        <Icon name={PRIORITY_ICON[p.priority] || 'priorityNone'} />{PRIORITY_LABEL[p.priority] || 'No priority'}
      </PickButton>
      <PillTip name={lead?.name}>{ref => <PickButton className={'ws-pill' + (lead ? '' : ' noval')} items={pick.lead} {...leadMenu} label="Lead">
        {lead ? <Avatar person={lead} size={14} /> : <Icon name="wsLead" />}<span ref={ref} className="ws-pill-text">{lead?.name || 'Lead'}</span>
      </PickButton>}</PillTip>
      {available('members') && <PickButton className={'ws-pill' + (members.length ? '' : ' noval')} items={pick.members} {...membersMenu} label="Members">
        {members.length ? <AvatarStack ids={members.slice(0, 3).map(m => m.id)} size={14} /> : <Icon name="members" />}<span className="ws-pill-text">{membersLabel || 'Members'}</span>
      </PickButton>}
      {p.start && <DateButton className="ws-pill" value={p.start} onChange={v => setDate('start', v)} label="Start date"><Icon name="calendar" />{p.start}</DateButton>}
      <DateButton className={'ws-pill' + (p.target ? '' : ' noval')} value={p.target} onChange={v => setDate('target', v)} label="Target date"><Icon name="calendar" />{p.target || 'Target date'}</DateButton>
      <PillTip name={team?.name}>{ref => <PickButton className="ws-pill" items={pick.teams} {...teamsMenu} label="Team"><Icon name={teamIcon(team) || 'teamClient'} /><span ref={ref} className="ws-pill-text">{team?.name || 'Team'}</span></PickButton>}</PillTip>
      {ini && <PillTip name={ini.name}>{ref => <PickButton className="ws-pill" items={pick.initiatives} width={240} label="Initiative"><Icon name="initiative14" /><span ref={ref} className="ws-pill-text">{ini.name}</span></PickButton>}</PillTip>}
      {plabels.length > 0 && (
        <PillTip name={plabels.map(l => l.name).join(', ')}>{ref => <PickButton className="ws-pill" items={pick.labels} {...labelsMenu} label="Labels">
          <span className="ws-pill-dots">{plabels.slice(0, 3).map(l => <i key={l.id} className="ws-ldot" style={{ background: l.color }} />)}</span>
          <span ref={ref} className="ws-pill-text">{plabels.length === 1 ? plabels[0]!.name : `${plabels.length} labels`}</span>
        </PickButton>}</PillTip>
      )}
      {plusItems.length > 0 && <span ref={plusRef} className="ws-pill-plus"><PickButton className="ws-pill wx-plus" width={200} label="Add property" items={plusItems}><Icon name="plus" /></PickButton></span>}
      {datePick && <StoryDatePopover anchor={plusRef.current} label="Start date" value={p[datePick]} onClose={() => setDatePick(null)} onChange={v => { setDate(datePick, v); setDatePick(null) }} />}
      {keyPick === 'labels' && plusRef.current && <Menu anchor={plusRef.current} onClose={() => setKeyPick(null)} items={pick.labels} width={240} search placeholder="Add labels…" />}
    </div>
  )

  const details = (
    <aside className="ws-insp" aria-label="Project details">
      <InspectorCard title="Properties">
        <PropertyList className="ws-plist">
          <PropRow label="Status" icon={statusIcon(16)} items={pick.status} {...STATUS_MENU}>{st.label}</PropRow>
          <PropRow label="Priority" icon={PRIORITY_ICON[p.priority] || 'priorityNone'} items={pick.priority} {...PRIORITY_MENU} empty="No priority">{p.priority && p.priority !== 'none' ? PRIORITY_LABEL[p.priority] : null}</PropRow>
          <PropRow label="Lead" icon={lead ? <Avatar person={lead} size={16} /> : 'wsLead'} items={pick.lead} {...leadMenu} empty="Add lead">{lead?.name}</PropRow>
          {available('members') && <PropRow label="Members" icon={members.length ? <AvatarStack ids={members.slice(0, 3).map(m => m.id)} size={16} /> : 'members'} items={pick.members} {...membersMenu} empty="Add members">{membersLabel}</PropRow>}
          <div className="ws-prow">
            <span className="ws-pk">Dates</span>
            <div className="ws-pv ws-pdates">
              <DateButton className="ws-pdate" value={p.start} onChange={v => setDate('start', v)} label="Start date"><Icon name="calendar" /><span className={p.start ? '' : 'wx-ph'}>{p.start || 'Start'}</span></DateButton>
              <Icon name="arrowRight" className="wx-arrow" />
              <DateButton className="ws-pdate" value={p.target} onChange={v => setDate('target', v)} label="Target date"><Icon name="calendar" /><span className={p.target ? '' : 'wx-ph'}>{p.target || 'Target'}</span></DateButton>
            </div>
          </div>
          <PropRow label="Teams" icon={teamIcon(team) || 'teamClient'} items={pick.teams} {...teamsMenu} empty="Add team">{team?.name}</PropRow>
          <PropRow label="Initiatives" icon="initiatives" items={pick.initiatives} width={240} empty="Add initiative">{ini?.name}</PropRow>
          <PropRow label="Labels" icon="tag" items={pick.labels} {...labelsMenu} empty="Add label">
            {plabels.length ? plabels.map(l => <span key={l.id} className="ws-plabel"><i className="ws-ldot" style={{ background: l.color }} />{l.name}</span>) : null}
          </PropRow>
        </PropertyList>
      </InspectorCard>
      <MilestonesCard p={p} adding={addingMs} setAdding={setAddingMs} />
      <ProgressInspector p={p} linked={issueList.all} />
    </aside>
  )

  const content = made ? <made.Body project={p} /> : tab === 'activity' ? (
    <UpdatesTab key={p.id} kind="project" target={p.id} record={p} compose={compose} />
  ) : tab === 'issues' ? (
    <div className={'ws-pissues-tab' + (issueList.board ? ' wx-board' : '')}>{issueList.strip}{issueList.body}{issueList.overlays}</div>
  ) : (
    <div className="ws-pmain">
      <IconTile icon="project" color={projectColor(p)} colorId={p.color} label="Choose icon" onColor={color => set({ color })} />
      <Editable className="ws-ptitle type-title" value={p.name} label="Name" required placeholder="Project name" onChange={v => set({ name: v })} />
      <Editable className="ws-psub type-reading" value={p.summary || ''} label="Summary" placeholder="Add a short summary…" onChange={v => set({ summary: v })} />
      {shown !== 'details' && chips}

      <ProjectEngagement p={p} who={who} set={set} />

      {latest
        ? <div className="ws-pupdate"><LatestCard u={latest} onOpen={() => go('activity')} /></div>
        // oxlint-disable-next-line outtrue/no-rebuilt-primitives
        : <div className="ws-pupdate ws-firstupd"><button type="button" onClick={() => go('activity', 'update')}><Icon name="edit" />Write first project update</button></div>}

      <section className="ws-psec">
        <div className="ws-psec-head">
          {/* oxlint-disable-next-line outtrue/no-rebuilt-primitives */}
          <button type="button" className="ws-psec-title" aria-expanded={descOpen} onClick={() => setDescOpen(o => !o)}>Description<Icon name="caretDown" className={descOpen ? '' : 'wx-shut'} /></button>
        </div>
        {descOpen && <DescriptionEditor record={p} onChange={changes => set(changes)} />}
      </section>

      {shown !== 'details' && ((p.milestones || []).length > 0 || addingMs) && (
        <section className="ws-psec" aria-labelledby="ws-pms-title">
          <div className="ws-psec-head">
            {/* oxlint-disable-next-line outtrue/no-rebuilt-primitives */}
            <button type="button" id="ws-pms-title" className="ws-psec-title" aria-expanded={msOpen} onClick={() => setMsOpen(o => !o)}>Milestones<Icon name="caretDown" className={msOpen ? '' : 'wx-shut'} /></button>
            {/* oxlint-disable-next-line outtrue/no-rebuilt-primitives */}
            <button type="button" className="ws-psec-add" aria-label="Add milestone" onClick={() => { setMsOpen(true); setAddingMs(true) }}><Icon name="plus" /></button>
          </div>
          {msOpen && <div className="ws-pms-main"><MilestoneList p={p} adding={addingMs} setAdding={setAddingMs} /></div>}
        </section>
      )}
      {/* oxlint-disable-next-line outtrue/no-rebuilt-primitives */}
      <button type="button" className="ws-addmilestone" onClick={() => { setMsOpen(true); setAddingMs(true) }}><Icon name="plus" size={16} />Milestone</button>
    </div>
  )

  return (
    <Panel className={'ws-detail-panel' + (tab === 'issues' ? '' : ' ws-one-line')} data-drawer={agentOpen || undefined} title={title} actions={actionsRight} toolbar={toolbar}>
      <div className={'ws-pdetail' + (shown ? '' : ' wx-full') + ' wx-' + tab}>
        {content}
        {!made && shown === 'details' && details}
        {!made && shown === 'insights' && <Insights issues={tab === 'issues' ? issueList.issues : issueList.all} state={issueList.ctx} onClose={() => setSide(null)} />}
      </div>
    </Panel>
  )
}
