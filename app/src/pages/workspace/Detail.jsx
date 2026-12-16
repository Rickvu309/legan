import { availableTeam } from '../org/teamState.js'
import { useDisplayPeople, useTime } from '../../lib/presentation.js'
import { useMemo, useState } from 'react'
import { pageLink } from '../pageLink.js'
import { copyWithToast, PRIORITIES, HealthBadge, Textarea, Input, Avatar, AvatarStack, Button, EmptyState, Icon, IconButton, PropertyList, PropertyRow, ProgressRing, ResourceLink, SegmentedControl, IssueRow, Tabs, Menu, toast, usePopover, Panel, Crumbs } from '../../design-system'
import { navigate } from '../../lib/router.js'
import { patch, update, uid, useStore } from '../../lib/store.js'
import { actions } from '../../shell/actions.js'
import { AgentButton } from '../../shell/AgentButton.jsx'
import { useProjects, HEALTH, Health, INITIATIVE_STATUS, PRIORITY_ICON, PRIORITY_LABEL, PROJECT_STATUS, DateButton, InfoButton, PickButton, Ring, TODAY_SHORT, dayOf, dv, longDate, pctOf, personItems } from './common.jsx'
import { UpdatesTab, addActivity } from './Updates.jsx'
import { documentRole } from './documents/documentState.js'
import { sumCounts } from './Initiatives.jsx'


function Prop({ label, children, items, width = 220, date, onDate, search, placeholder, disabled }) {
  return (
    <div className="ws-prop">
      <span className="wx-k">{label}</span>
      {date ? <DateButton className="ws-propval" value={date.value} onChange={onDate} label={label}>{children}</DateButton>
        : items ? <PickButton className="ws-propval" items={items} width={width} search={search} placeholder={placeholder} label={label}>{children}</PickButton>
          : <span className="ws-propval wx-static" aria-disabled={disabled}>{children}</span>}
    </div>
  )
}

function ProgressCard({ c, label }) {
  const total = c.done + c.active + c.todo
  const d = total ? (c.done / total) * 100 : 0
  const a = total ? ((c.done + c.active) / total) * 100 : 0
  if (!total) return (
    <div className="ws-progress">
      <div className="ws-sidehead">Progress</div>
      <div className="ws-side-note">Progress appears once its projects have issues.</div>
    </div>
  )
  return (
    <div className="ws-progress">
      <div className="ws-sidehead">Progress for {total} {total === 1 ? 'issue' : 'issues'}</div>
      <div className="ws-stats" role="group" aria-label={label}>
        <div className="wx-c1"><span><i className="wx-dot wx-done" />Completed</span><b>{c.done}</b></div>
        <div className="wx-c2" style={{ left: `max(${d}%, 84px)` }}><span><i className="wx-dot wx-prog" />In progress</span><b>{c.active}</b></div>
        <div className="wx-c3" style={{ left: `min(max(${a}%, 170px), calc(100% - 88px))` }}><span><i className="wx-dot wx-todo" />Not started</span><b>{c.todo}</b></div>
      </div>
      <div className="ws-bar" role="img" aria-label={`${c.done} completed, ${c.active} in progress, ${c.todo} not started`}><i className="wx-prog" style={{ width: a + '%' }} /><i className="wx-done" style={{ width: d + '%' }} /></div>
    </div>
  )
}

function Activity({ items }) {
  const time = useTime()
  return (
    <div className="ws-activity">
      <div className="ws-sidehead">Activity</div>
      {items?.map(a => (
        <div key={a.id} className="ws-act">
          <Avatar id={a.who} size={18} />
          <div><span>{a.text}</span><small>{time(a.time)}</small></div>
        </div>
      ))}
      {!items?.length && <div className="ws-side-note">No activity yet.</div>}
    </div>
  )
}

function LatestCard({ u, onOpen }) {
  const people = useDisplayPeople()
  const who = people.find(p => p.id === u.who)
  return (
    <button className="ws-latest" onClick={onOpen}>
      <span className="sr-only">Open updates </span>
      <header><Avatar person={who} id={u.who} size={20} /><b>{who?.name}</b><span>{u.date}</span><span className="wx-hl"><Health value={u.health} gap={8} /></span></header>
      <div className="wx-body">{u.lines.map((l, i) => <p key={i}>{l}</p>)}</div>
    </button>
  )
}

function MoreMenu({ onDelete, label, link }) {
  const p = usePopover()
  return (
    <>
      <IconButton ref={p.ref} icon="more" label="More" pressed={p.open} onClick={p.toggle} />
      {p.open && <Menu anchor={p.anchor} onClose={p.close} width={208} align="end" items={[
        { id: 'copy', label: 'Copy link', onSelect: () => copyWithToast(link, 'Link copied') },
        { separator: true },
        { id: 'del', label: label, danger: true, onSelect: onDelete },
      ]} />}
    </>
  )
}

function Editable({ value, onChange, className, placeholder, multiline, label, required }) {
  return (
    <Textarea bare autoSize rows={1} className={className} placeholder={placeholder} aria-label={label} value={value}
      onChange={e => onChange(multiline ? e.target.value : e.target.value.replace(/\n/g, ' '))}
      onKeyDown={e => {
        if (!multiline && e.key === 'Enter' && !e.nativeEvent.isComposing) {
          e.preventDefault()
          e.currentTarget.blur()
        }
      }}
      onBlur={() => { if (required && !value.trim()) onChange('Untitled') }} />
  )
}

/* ---------- initiative ---------- */

export function InitiativePage({ params, query }) {
  const ini = useStore(s => s.initiatives.find(i => i.id === params.id))
  const projects = useProjects()
  const people = useDisplayPeople()
  const updates = useStore(s => s.updates)
  if (!ini) return <Panel title={<Crumbs items={[{ label: 'Initiatives', to: '/initiatives' }, { label: 'Not found' }]} />}><EmptyState title="Initiative not found" text="It may have been deleted."><Button kind="primary" onClick={() => navigate('/initiatives')}>Back to initiatives</Button></EmptyState></Panel>
  return <InitiativeBody ini={ini} projects={projects} people={people} updates={updates} tab={['projects', 'updates'].includes(query.tab) ? query.tab : 'overview'} compose={query.compose === '1'} />
}

function InitiativeBody({ ini, projects, people, updates, tab, compose }) {
  const ps = useMemo(() => projects.filter(p => p.initiative === ini.id), [projects, ini.id])
  const counts = sumCounts(ps)
  const latest = updates.find(u => u.kind === 'initiative' && u.target === ini.id)
  const owner = people.find(p => p.id === ini.owner)
  const set = (changes, note) => { patch('initiatives', ini.id, changes); if (note) addActivity('initiatives', ini.id, note) }
  const meId = useStore(s => s.session.me)
  const me = people.find(p => p.id === meId)
  const who = me?.first || 'Someone'
  const st = INITIATIVE_STATUS.find(s => s.id === ini.status) || INITIATIVE_STATUS[1]
  const go = (t, write) => navigate('/initiative/' + ini.id + (t === 'overview' ? '' : '?tab=' + t) + (write ? '&compose=1' : ''))
  const del = () => {
    update(s => ({ initiatives: s.initiatives.filter(i => i.id !== ini.id), projects: s.projects.map(p => (p.initiative === ini.id ? { ...p, initiative: null } : p)), updates: s.updates.filter(u => !(u.kind === 'initiative' && u.target === ini.id)) }))
    toast('Initiative deleted')
    navigate('/initiatives')
  }
  const tabs = [{ id: 'overview', label: 'Overview' }, { id: 'projects', label: 'Projects' }, { id: 'updates', label: 'Updates' }]
  const actionsRight = (
    <>
      <IconButton icon="star" label={ini.starred ? 'Remove from favorites' : 'Add to favorites'} pressed={!!ini.starred} onClick={() => patch('initiatives', ini.id, { starred: !ini.starred })} />
      <MoreMenu label="Delete initiative" onDelete={del} link={pageLink()} />
    </>
  )
  const newProject = () => actions.newProject({ initiative: ini.id })
  const projectsTable = !ps.length ? null : (
    <div className="ws-minitable">
      <div className="wx-head"><span>Name</span><span>Health</span><span>Lead</span><span>Target</span><span>Progress</span></div>
      {ps.map(p => (
        <a key={p.id} className="wx-r" href={'#/project/' + p.id}>
          <span className="wx-nm"><Icon name="project" /><span>{p.name}</span></span><span><Health value={p.health} gap={8} /></span><span className="wx-ow"><Avatar id={p.lead} size={18} /></span>
          <span className="wx-m">{p.target}</span><span className="wx-m wx-pr"><Ring pct={pctOf(p.counts)} />{pctOf(p.counts)}%</span>
        </a>
      ))}
    </div>
  )
  const toolbar = <>
    <Tabs tabs={tabs} value={tab} onChange={go} />
    {tab === 'projects' && ps.length > 0 && <Button icon="plus" onClick={newProject}>New project</Button>}
  </>

  return (
    <Panel className="ws-detail-panel" title={<Crumbs items={[{ label: 'Initiatives', to: '/initiatives' }, { label: ini.name }]} />} actions={actionsRight} toolbar={toolbar}>
      {tab === 'updates' ? <UpdatesTab key={ini.id} kind="initiative" target={ini.id} record={ini} compose={compose} /> : tab === 'projects' ? (
        ps.length ? <div className="ws-wide"><h3 className="ws-h3">Projects <span>{ps.length}</span></h3>{projectsTable}</div> : (
          <EmptyState illustration="projects" variant="feature" title="No projects in this initiative"
            text="Add the projects that work toward this goal to follow their health and progress together.">
            <Button kind="primary" onClick={newProject}>New project</Button>
          </EmptyState>
        )
      ) : (
        <div className="ws-detail">
          <div className="ws-main">
            <div className="ws-dtile"><Icon name="initiative14" /></div>
            <Editable className="ws-dtitle type-title" value={ini.name} label="Name" required placeholder="Initiative name" onChange={v => set({ name: v })} />
            <Editable className="ws-dsummary type-reading" value={ini.summary || ''} label="Summary" placeholder="Add a short summary…" onChange={v => set({ summary: v })} />
            {latest && <><h3 className="ws-h3">Latest update</h3><LatestCard u={latest} onOpen={() => go('updates')} /></>}
            {!latest && <button className="ws-postfirst" onClick={() => go('updates', true)}>Post the first update</button>}
            <h3 className="ws-h3">Projects {ps.length > 0 && <span>{ps.length}</span>}</h3>
            {projectsTable || <p className="ws-section-note">No projects yet. <button type="button" className="ws-learn" onClick={newProject}>Create a project</button></p>}
            <h3 className="ws-h3">Description</h3>
            <Editable className="ws-ddesc type-reading" multiline value={ini.description || ''} label="Description" placeholder="Add a description…" onChange={v => set({ description: v })} />
          </div>
          <aside className="ws-side">
            <div className="ws-sidehead">Properties</div>
            <Prop label="Status" width={200} items={INITIATIVE_STATUS.map(s => ({ id: s.id, label: s.label, icon: s.icon, checked: ini.status === s.id, onSelect: () => set({ status: s.id }, `${who} changed status to ${s.label}`) }))}><Icon name={st.icon} />{st.label}</Prop>
            <Prop label="Health" width={200} items={HEALTH.map(h => ({ id: h.id, label: h.id, iconNode: <HealthBadge health={h.health} dotSize={8} showLabel={false} />, checked: ini.health === h.id, onSelect: () => set({ health: h.id }, `${who} changed health to ${h.id}`) }))}><Health value={ini.health} gap={9} size={9} /></Prop>
            <Prop label="Owner" width={240} items={personItems(people, ini.owner, id => set({ owner: id }, `${who} changed the owner to ${people.find(p => p.id === id).first}`))}><Avatar person={owner} size={16} />{owner?.name}</Prop>
            <Prop label="Target" date={{ value: ini.target }} onDate={v => set({ target: v }, v ? `${who} set the target to ${v}` : `${who} cleared the target`)}><Icon name="calendar" />{ini.target ? longDate(ini.target) : 'No date'}</Prop>
            <Prop label="Projects" items={[{ id: 'go', label: 'View projects', onSelect: () => go('projects') }]} width={180}><Icon name="project" />{ps.length}</Prop>
            <ProgressCard c={counts} label="Initiative progress" />
            <Activity items={ini.activity} />
          </aside>
        </div>
      )}
    </Panel>
  )
}

/* ---------- project ---------- */

export function ProjectPage({ params, query }) {
  const p = useProjects().find(x => x.id === params.id)
  if (!p) return <Panel title={<Crumbs items={[{ label: 'Projects', to: '/projects' }, { label: 'Not found' }]} />}><EmptyState title="Project not found" text="It may have been deleted."><Button kind="primary" onClick={() => navigate('/projects')}>Back to projects</Button></EmptyState></Panel>
  // "updates" is the old name of the Activity tab; keep its links working.
  const tab = query.tab === 'issues' ? 'issues' : ['activity', 'updates'].includes(query.tab) ? 'activity' : 'overview'
  return <ProjectBody key={p.id} p={p} tab={tab} compose={query.compose === '1'} />
}

const teamIcon = t => (t?.id === 'fin' ? 'finance' : t?.icon)

// A raised inspector card with a collapsible title and an optional action on the right.
function InspectorCard({ title, action, children, className = '' }) {
  const [open, setOpen] = useState(true)
  return (
    <section className={'ws-icard ' + className} aria-label={title}>
      <header className="ws-icard-head">
        <button type="button" className="ws-icard-title" aria-expanded={open} onClick={() => setOpen(o => !o)}>
          {title}<Icon name="caretDown" className={open ? '' : 'wx-shut'} />
        </button>
        <span className="spacer" />
        {action}
      </header>
      {open && <div className="ws-icard-body">{children}</div>}
    </section>
  )
}

// One labelled property: label column, then a PropertyRow value that opens a menu.
function PropRow({ label, icon, items, width = 220, search, placeholder, children }) {
  const pop = usePopover()
  return (
    <div className="ws-prow">
      <span className="ws-pk">{label}</span>
      <div className="ws-pv" ref={pop.ref}>
        <PropertyRow icon={icon} label={label} placeholder={placeholder} onClick={pop.toggle} aria-haspopup="menu" aria-expanded={pop.open}>{children}</PropertyRow>
      </div>
      {pop.open && <Menu anchor={pop.anchor} onClose={pop.close} items={items} width={width} search={search} placeholder={search ? 'Search…' : undefined} />}
    </div>
  )
}

function Diamond({ done }) {
  return (
    <svg className={'ws-diamond' + (done ? ' is-done' : '')} viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
      <path d="M6 .9 11.1 6 6 11.1.9 6Z" strokeWidth="1.4" strokeLinejoin="round" />
    </svg>
  )
}

function MilestonesCard({ p, adding, setAdding }) {
  const [name, setName] = useState('')
  const [date, setDate] = useState('')
  const ms = p.milestones || []
  const set = next => patch('projects', p.id, { milestones: next })
  const add = () => {
    if (name.trim()) set([...ms, { id: uid('m'), name: name.trim(), date, done: false, count: 0, total: 0 }])
    setName(''); setDate(''); setAdding(false)
  }
  return (
    <InspectorCard title="Milestones" action={<IconButton icon="plus" size="sm" label="Add milestone" onClick={() => setAdding(true)} />}>
      {!ms.length && !adding && (
        <p className="ws-icard-note">
          Add milestones to organize work within your project and break it into more granular stages.{' '}
          <button type="button" className="ws-learn" onClick={() => actions.askLegan?.('How should I use milestones in a project?')}>Learn more</button>
        </p>
      )}
      {ms.map(m => (
        <div key={m.id} className="ws-mrow">
          <button type="button" className="ws-mtoggle halo sq" aria-pressed={m.done} aria-label={m.done ? `Mark ${m.name} as not done` : `Mark ${m.name} as done`}
            onClick={() => set(ms.map(x => (x.id === m.id ? { ...x, done: !x.done, count: !x.done ? x.total : x.count } : x)))}>
            <Diamond done={m.done} />
          </button>
          <span className="ws-mname">{m.name}</span>
          <span className="ws-mcount">{m.total ? `${Math.round(m.count / m.total * 100)}% of ${m.total}` : ''}</span>
          <DateButton className="ws-mdate" value={m.date} onChange={v => set(ms.map(x => (x.id === m.id ? { ...x, date: v } : x)))} label={`Date for ${m.name}`}>{m.date || 'No date'}</DateButton>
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
    </InspectorCard>
  )
}

// Burn-up: scope, started and completed issues from the start date to today, then the completed line projected to the target.
function BurnUp({ p, linked }) {
  const c = p.counts || { done: 0, active: 0, todo: 0 }
  const scope = c.done + c.active + c.todo
  const started = c.done + c.active
  const created = linked.map(i => i.created).filter(Boolean).sort((a, b) => dv(a) - dv(b))[0]
  const startLabel = p.start || created || 'Jan 1'
  const s0 = dayOf(startLabel), nowRaw = Math.max(dayOf(TODAY_SHORT), s0 + 1)
  const endLabel = p.target || null
  const targetDay = endLabel ? dayOf(endLabel) : nowRaw + 14
  const end = Math.max(targetDay, nowRaw + 14)
  const now = endLabel && targetDay <= nowRaw ? Math.max(s0 + 1, Math.round(s0 + (end - s0) * 0.65)) : nowRaw
  const W = 356, H = 150, top = 8, base = H - 18
  const x = d => ((d - s0) / (end - s0)) * W
  const y = v => base - (scope ? v / scope : 0) * (base - top)
  const tx = x(now)
  const todayLabel = endLabel === TODAY_SHORT ? 'Jan 13' : TODAY_SHORT
  const rise = (v, from) => `M${x(from)} ${base} C${(x(from) + tx) / 2} ${base} ${(x(from) + tx) / 2} ${y(v)} ${tx} ${y(v)}`
  const mid = s0 + (now - s0) * .45
  const scopePath = `${rise(scope, s0 + (now - s0) * .2)} L${W} ${y(scope)}`
  const startedPath = rise(started, mid)
  const donePath = c.done ? rise(c.done, s0 + (now - s0) * .6) : `M${x(s0)} ${base} L${tx} ${base}`
  return (
    <svg className="ws-burnup" viewBox={`0 0 ${W} ${H}`} width="100%" role="img"
      aria-label={`${scope} in scope, ${started} started, ${c.done} completed as of ${TODAY_SHORT}`}>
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
      <text className="wx-tick" x={tx} y={H - 2} textAnchor="middle">{todayLabel}</text>
      <text className="wx-tick" x={W} y={H - 2} textAnchor="end">{endLabel || 'No target'}</text>
    </svg>
  )
}

function ProgressInspector({ p, linked }) {
  const people = useDisplayPeople()
  const labels = useStore(s => s.labels)
  const [by, setBy] = useState('assignees')
  const c = p.counts || { done: 0, active: 0, todo: 0 }
  const groups = useMemo(() => {
    const map = new Map()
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
          const person = by === 'assignees' && people.find(x => x.id === k)
          const label = by === 'labels' && labels.find(l => l.id === k)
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

function ProjectBody({ p, tab, compose }) {
  const people = useDisplayPeople()
  const teams = useStore(s => s.teams)
  const documents = useStore(s => s.documents)
  const issues = useStore(s => s.issues)
  const updates = useStore(s => s.updates)
  const initiatives = useStore(s => s.initiatives)
  const labels = useStore(s => s.labels)
  const meId = useStore(s => s.session.me)
  const agentOpen = useStore(s => !!s.agentPanel)
  const [showDetails, setShowDetails] = useState(true)
  const inspector = showDetails && !agentOpen
  const toggleDetails = () => {
    if (agentOpen) actions.askLegan?.()
    setShowDetails(!inspector)
  }
  const [addingMs, setAddingMs] = useState(false)
  const [resOpen, setResOpen] = useState(true)
  const addRes = usePopover()
  const me = people.find(x => x.id === meId)
  const who = me?.first || 'Someone'
  const latest = updates.find(u => u.kind === 'project' && u.target === p.id)
  const lead = people.find(x => x.id === p.lead)
  const team = teams.find(t => t.id === p.team)
  const ini = initiatives.find(i => i.id === p.initiative)
  const members = (p.members || []).map(id => people.find(x => x.id === id)).filter(Boolean)
  const linked = useMemo(() => issues.filter(i => i.project === p.id), [issues, p.id])
  const st = PROJECT_STATUS.find(s => s.id === p.status) || PROJECT_STATUS[0]
  const plabels = (p.labels || []).map(id => labels.find(l => l.id === id)).filter(Boolean)
  const set = (changes, note) => { patch('projects', p.id, changes); if (note) addActivity('projects', p.id, note) }
  const go = (t, write) => navigate('/project/' + p.id + (t === 'overview' ? '' : '?tab=' + t) + (write ? '&compose=1' : ''))
  const resources = (p.resources || []).map(id => documents.find(d => d.id === id)).filter(Boolean)
  const link = pageLink()
  const del = () => {
    update(s => ({
      projects: s.projects.filter(x => x.id !== p.id),
      initiatives: s.initiatives.map(i => ({ ...i, projects: (i.projects || []).filter(x => x !== p.id) })),
      updates: s.updates.filter(u => !(u.kind === 'project' && u.target === p.id)),
      issues: s.issues.map(i => i.project === p.id ? { ...i, project: null } : i),
      documents: s.documents.map(d => d.project === p.id ? { ...d, project: undefined, team: d.team || p.team } : d),
      drafts: Object.fromEntries(Object.entries(s.drafts).filter(([id]) => id !== p.id)),
    }))
    toast('Project deleted')
    navigate('/projects')
  }

  const statusItems = PROJECT_STATUS.map(s => ({ id: s.id, label: s.label, icon: s.icon, checked: p.status === s.id, onSelect: () => set({ status: s.id }, `${who} changed status to ${s.label}`) }))
  const priorityItems = PRIORITIES.map(({ id: k, label, icon }) => ({ id: k, label, icon, checked: p.priority === k, onSelect: () => set({ priority: k }, `${who} changed priority to ${PRIORITY_LABEL[k]}`) }))
  const leadItems = personItems(people, p.lead, id => set({ lead: id, members: [...new Set([id, ...(p.members || [])])] }, `${who} changed the lead to ${people.find(x => x.id === id).first}`),
    [{ id: 'nolead', label: 'No lead', icon: 'person', checked: !p.lead, onSelect: () => set({ lead: null }, `${who} removed the lead`) }])
  const memberItems = people.map(x => ({ id: x.id, label: x.name, iconNode: <Avatar person={x} size={16} />, checked: members.some(m => m.id === x.id), keepOpen: true, disabled: x.id === p.lead, onSelect: () => set({ members: members.some(m => m.id === x.id) ? members.filter(m => m.id !== x.id).map(m => m.id) : [...members.map(m => m.id), x.id] }) }))
  const teamItems = teams.filter(availableTeam).map(t => ({ id: t.id, label: t.name, icon: teamIcon(t), checked: p.team === t.id, onSelect: () => set({ team: t.id }, `${who} moved the project to ${t.name}`) }))
  const setIni = id => update(s => ({
    projects: s.projects.map(x => (x.id === p.id ? { ...x, initiative: id } : x)),
    initiatives: s.initiatives.map(i => ({ ...i, projects: i.id === id ? [...new Set([...(i.projects || []), p.id])] : (i.projects || []).filter(x => x !== p.id) })),
  }))
  const iniItems = [{ id: 'none', label: 'No initiative', icon: 'initiatives', checked: !p.initiative, onSelect: () => setIni(null) },
    ...initiatives.map(i => ({ id: i.id, label: i.name, icon: 'initiative14', checked: p.initiative === i.id, onSelect: () => { setIni(i.id); addActivity('projects', p.id, `${who} added the project to ${i.name}`) } }))]
  const labelItems = labels.map(l => ({ id: l.id, label: l.name, iconNode: <i className="ws-ldot" style={{ background: l.color }} />, checked: (p.labels || []).includes(l.id), keepOpen: true,
    onSelect: () => set({ labels: (p.labels || []).includes(l.id) ? p.labels.filter(x => x !== l.id) : [...(p.labels || []), l.id] }) }))
  const resItems = documents.filter(d => documentRole(d, meId) && !(p.resources || []).includes(d.id)).map(d => ({ id: d.id, label: d.title, icon: 'docChip', onSelect: () => set({ resources: [...(p.resources || []), d.id] }, `${who} linked ${d.title}`) }))
  const leadName = lead?.name
  const membersLabel = members.length ? (members.length === 1 ? members[0].name : `${members.length} members`) : null

  const title = (
    <Crumbs items={[
      { label: <span className="ws-crumb"><Icon name={teamIcon(team) || 'teamClient'} />{team?.name || 'Projects'}</span>, to: team ? '/team/' + team.id : '/projects' },
      { label: <span className="ws-crumb"><Icon name="project" className="ws-pjicon" />{p.name}</span> },
    ]} after={
      <span className="ws-crumb-acts">
        <IconButton icon="star" size="sm" label={p.starred ? 'Remove from favorites' : 'Add to favorites'} pressed={!!p.starred} onClick={() => patch('projects', p.id, { starred: !p.starred })} />
        <MoreMenu label="Delete project" onDelete={del} link={link} />
      </span>
    } />
  )
  const actionsRight = (
    <>
      <IconButton icon="link" label="Copy project link" onClick={() => copyWithToast(link, 'Link copied')} />
      <IconButton icon="bell" label={p.unsubscribed ? 'Subscribe to notifications' : 'Unsubscribe from notifications'}
        onClick={() => { patch('projects', p.id, { unsubscribed: !p.unsubscribed }); toast(p.unsubscribed ? 'Subscribed' : 'Unsubscribed') }} />
    </>
  )
  const tabs = [{ id: 'overview', label: 'Overview' }, { id: 'activity', label: 'Activity' }, { id: 'issues', label: 'Issues' }]
  const c = p.counts || { done: 0, active: 0, todo: 0 }
  const toolbar = (
    <>
      <Tabs tabs={tabs} value={tab} onChange={go} />
      <div className="panel-tool-group">
        {tab === 'issues' && linked.length > 0 && <Button icon="plus" onClick={() => actions.newIssue({ project: p.id, team: p.team })}>New issue</Button>}
        <InfoButton icon="insights" label="Insights" title="Insights" rows={[['Scope', c.done + c.active + c.todo], ['Started', c.done + c.active], ['Completed', c.done], ['Milestones', (p.milestones || []).length]]} />
        {tab === 'overview' && <IconButton icon="details" kind="secondary" label={inspector ? 'Hide details' : 'Show details'} pressed={inspector} onClick={toggleDetails} />}
        <AgentButton className="ws-agent" onOpen={() => actions.askLegan?.(`Summarize the ${p.name} project`, { type: 'project', id: p.id })} />
      </div>
    </>
  )

  return (
    <Panel className="ws-detail-panel" data-drawer={agentOpen || undefined} title={title} actions={actionsRight} toolbar={toolbar}>
      {tab === 'activity' ? (
        <div className="ws-pact">
          <UpdatesTab key={p.id} kind="project" target={p.id} record={p} compose={compose} />
          <div className="ws-pact-feed"><Activity items={p.activity} /></div>
        </div>
      ) : tab === 'issues' ? (
        <div className={'ws-issues' + (linked.length ? '' : ' wx-empty')}>
          {linked.map(i => (
            <IssueRow key={i.id} id={i.id} title={i.title} status={i.status} priority={i.priority} assignee={i.assignee}
              due={i.due} href={'#/issue/' + i.id} onOpen={() => navigate('/issue/' + i.id)} />
          ))}
          {!linked.length && (
            <EmptyState illustration="issues" variant="feature" title="No issues in this project yet"
              text="Break the project into issues you can assign, schedule and track to done.">
              <Button kind="primary" onClick={() => actions.newIssue?.({ project: p.id, team: p.team })}>Create issue</Button>
            </EmptyState>
          )}
        </div>
      ) : (
        <div className={'ws-pdetail' + (inspector ? '' : ' wx-full')}>
          <div className="ws-pmain">
            <div className="ws-ptile2"><Icon name="project" /></div>
            <Editable className="ws-ptitle type-title" value={p.name} label="Name" required placeholder="Project name" onChange={v => set({ name: v })} />
            <Editable className="ws-psub type-reading" value={p.summary || ''} label="Summary" placeholder="Add a short summary…" onChange={v => set({ summary: v })} />
            <div className="ws-pills">
              <PickButton className="ws-pill" width={200} items={statusItems} label="Status"><Icon name={st.icon} className="ws-sticon" />{st.label}</PickButton>
              <PickButton className="ws-pill" width={200} items={priorityItems} label="Priority"><Icon name={PRIORITY_ICON[p.priority] || 'priorityNone'} />{PRIORITY_LABEL[p.priority] || 'No priority'}</PickButton>
              <PickButton className={'ws-pill' + (lead ? '' : ' wx-empty')} width={240} items={leadItems} label="Lead" search>{lead ? <Avatar person={lead} size={16} /> : <Icon name="person" />}{leadName || 'Lead'}</PickButton>
              <PickButton className={'ws-pill' + (members.length ? '' : ' wx-empty')} width={240} items={memberItems} label="Members" search>{members.length ? <AvatarStack ids={members.slice(0, 3).map(m => m.id)} size={16} /> : <Icon name="members" />}{membersLabel || 'Members'}</PickButton>
              <span className="ws-pill wx-range">
                <DateButton className="ws-pill-date" value={p.start} onChange={v => set({ start: v }, v ? `${who} set the start date to ${v}` : `${who} cleared the start date`)} label="Start date"><Icon name="calendar" />{p.start || 'Start date'}</DateButton>
                <Icon name="arrowRight" className="wx-arrow" />
                <DateButton className="ws-pill-date" value={p.target} onChange={v => set({ target: v }, v ? `${who} set the target to ${v}` : `${who} cleared the target`)} label="Target date"><Icon name="calendar" />{p.target || 'Target date'}</DateButton>
              </span>
              <PickButton className="ws-pill" width={200} items={teamItems} label="Team"><Icon name={teamIcon(team) || 'teamClient'} />{team?.name || 'Team'}</PickButton>
              <PickButton className="ws-pill wx-plus" width={220} label="Add property" items={[
                { id: 'ini', label: 'Initiative', icon: 'initiatives', submenu: iniItems, submenuWidth: 220 },
                { id: 'labels', label: 'Labels', icon: 'tag', submenu: labelItems, submenuWidth: 200 },
              ]}><Icon name="plus" /></PickButton>
            </div>

            <section className="ws-psec">
              <div className="ws-psec-head">
                <button type="button" className="ws-psec-title" aria-expanded={resOpen} onClick={() => setResOpen(o => !o)}>Resources<Icon name="caretDown" className={resOpen ? '' : 'wx-shut'} /></button>
                <button type="button" ref={addRes.ref} className="ws-psec-add" aria-label="Add resource" aria-expanded={addRes.open} onClick={addRes.toggle}><Icon name="plus" /></button>
                {addRes.open && <Menu anchor={addRes.anchor} onClose={addRes.close} search placeholder="Add a document…" width={280} items={resItems.length ? resItems : [{ id: 'none', label: 'All documents are linked', disabled: true }]} />}
              </div>
              {resOpen && (
                <div className="ws-reslist">
                  {resources.map(d => (
                    <ResourceLink key={d.id} className="ws-res" icon="docRow" title={d.title} onClick={() => navigate('/document/' + d.id)}
                      onRemove={() => set({ resources: p.resources.filter(x => x !== d.id) }, `${who} removed ${d.title}`)} />
                  ))}
                  {!resources.length && <button type="button" className="ws-res-empty" onClick={addRes.toggle}>Add a document…</button>}
                </div>
              )}
            </section>

            {latest
              ? <section className="ws-psec"><div className="ws-psec-head"><span className="ws-psec-title wx-static">Latest update</span></div><LatestCard u={latest} onOpen={() => go('activity')} /></section>
              : <button type="button" className="ws-firstupd" onClick={() => go('activity', true)}><Icon name="edit" />Write first project update</button>}

            <section className="ws-psec">
              <div className="ws-psec-head"><span className="ws-psec-title wx-static">Description</span></div>
              <Editable className="ws-pdesc2 type-reading" multiline value={p.description || ''} label="Description" placeholder="Add description…" onChange={v => set({ description: v })} />
            </section>

            <button type="button" className="ws-addmilestone" onClick={() => { if (!inspector) toggleDetails(); setAddingMs(true) }}><Icon name="plus" />Milestone</button>
          </div>

          {inspector && (
            <aside className="ws-insp" aria-label="Project details">
              <InspectorCard title="Properties" action={<PickButton className="ws-icard-add" width={220} label="Add property" items={[
                { id: 'ini', label: 'Initiative', icon: 'initiatives', submenu: iniItems, submenuWidth: 220 },
                { id: 'labels', label: 'Labels', icon: 'tag', submenu: labelItems, submenuWidth: 200 },
              ]}><Icon name="plus" /></PickButton>}>
                <PropertyList className="ws-plist">
                  <PropRow label="Status" icon={<Icon name={st.icon} className="ws-sticon" />} items={statusItems} width={200}>{st.label}</PropRow>
                  <PropRow label="Priority" icon={PRIORITY_ICON[p.priority] || 'priorityNone'} items={priorityItems} width={200}>{PRIORITY_LABEL[p.priority] || 'No priority'}</PropRow>
                  <PropRow label="Lead" icon={lead ? <Avatar person={lead} size={16} /> : 'person'} items={leadItems} width={240} search placeholder="Add lead">{leadName}</PropRow>
                  <PropRow label="Members" icon={members.length ? <AvatarStack ids={members.slice(0, 3).map(m => m.id)} size={16} /> : 'members'} items={memberItems} width={240} search placeholder="Add members">{membersLabel}</PropRow>
                  <div className="ws-prow">
                    <span className="ws-pk">Dates</span>
                    <div className="ws-pv ws-pdates">
                      <DateButton className="ws-pdate" value={p.start} onChange={v => set({ start: v })} label="Start date"><Icon name="calendar" /><span className={p.start ? '' : 'wx-ph'}>{p.start || 'Start'}</span></DateButton>
                      <Icon name="arrowRight" className="wx-arrow" />
                      <DateButton className="ws-pdate" value={p.target} onChange={v => set({ target: v }, v ? `${who} set the target to ${v}` : `${who} cleared the target`)} label="Target date"><Icon name="calendar" /><span className={p.target ? '' : 'wx-ph'}>{p.target || 'Target'}</span></DateButton>
                    </div>
                  </div>
                  <PropRow label="Teams" icon={teamIcon(team) || 'teamClient'} items={teamItems} width={200} placeholder="Add team">{team?.name}</PropRow>
                  <PropRow label="Initiatives" icon="initiatives" items={iniItems} width={220} placeholder="No initiative">{ini?.name}</PropRow>
                  <PropRow label="Labels" icon="tag" items={labelItems} width={200} search placeholder="Add label">
                    {plabels.length ? plabels.map(l => <span key={l.id} className="ws-plabel"><i className="ws-ldot" style={{ background: l.color }} />{l.name}</span>) : null}
                  </PropRow>
                </PropertyList>
              </InspectorCard>
              <MilestonesCard p={p} adding={addingMs} setAdding={setAddingMs} />
              <ProgressInspector p={p} linked={linked} />
            </aside>
          )}
        </div>
      )}
    </Panel>
  )
}
