import { useDisplayPeople } from '../../lib/presentation.js'
import { useMemo, useState } from 'react'
import { PRIORITIES, Input, Textarea, Avatar, Button, Crumbs, DataTable, EmptyChord, EmptyState, HealthBadge, Icon, ProgressRing, Sparkline, Collection, openDialog, toast } from '../../design-system'
import { navigate } from '../../lib/router.js'
import { getState, insert, patch, uid, useStore } from '../../lib/store.js'
import { availableTeam } from '../org/teamState.js'
import { documentRole } from './documents/documentState.js'
import { useProjects, HEALTH, InfoButton, MenuButton, PRIORITY_ICON, PRIORITY_LABEL, PRIORITY_RANK, PROJECT_STATUS, PickButton, DateButton, WsDialog, dv, healthId, healthRank, pctOf, personItems, progressSeries, slug, sortBy } from './common.jsx'


function NewProject({ close, teamId, initiative }) {
  const people = useDisplayPeople()
  const teams = useStore(s => s.teams).filter(availableTeam)
  const documents = useStore(s => s.documents)
  const me = useStore(s => s.session.me)
  const [f, setF] = useState({ name: '', summary: '', status: 'planned', priority: 'none', lead: me, members: [me], target: '', team: teams.find(t => t.id === teamId)?.id || teams.find(t => t.joined)?.id || teams[0]?.id, description: '', resources: [], milestones: [] })
  const [ms, setMs] = useState({ name: '', date: '' })
  const [error, setError] = useState(false)
  const set = c => setF(x => ({ ...x, ...c }))
  const lead = people.find(p => p.id === f.lead)
  const team = teams.find(t => t.id === f.team)
  const members = [...new Set([f.lead, ...f.members])]
  const addMs = () => {
    if (!ms.name.trim()) return
    set({ milestones: [...f.milestones, { id: uid('m'), name: ms.name.trim(), date: ms.date, done: false, count: 0, total: 0 }] })
    setMs({ name: '', date: '' })
  }
  const create = () => {
    if (!f.team) return
    if (!f.name.trim()) { setError(true); return }
    const s = getState()
    const id = slug(f.name, s.projects.map(p => p.id))
    const milestones = ms.name.trim() ? [...f.milestones, { id: uid('m'), name: ms.name.trim(), date: ms.date, done: false, count: 0, total: 0 }] : f.milestones
    insert('projects', {
      id, name: f.name.trim(), team: f.team, health: 'On track', priority: f.priority, lead: f.lead, target: f.target, issues: 0, progress: 0, status: f.status, initiative: initiative || null,
      summary: f.summary.trim(), description: f.description.trim(), members, resources: f.resources, milestones, counts: { done: 0, active: 0, todo: 0 },
      activity: [{ id: uid('act'), who: me, text: `${people.find(p => p.id === me)?.first} created the project`, time: 'Today' }],
    })
    if (initiative) patch('initiatives', initiative, current => ({ projects: [...(current.projects || []), id] }))
    close()
    toast('Project created')
    navigate('/project/' + id)
  }
  return (
    <WsDialog title="New project" onClose={close} width={720} top={128}>
      <div className="ws-pform">
        <div className="ws-ptile"><Icon name="project" /></div>
        <Input bare className={'ws-pname' + (error ? ' error' : '')} autoFocus placeholder="Project name" aria-label="Project name" value={f.name} onChange={e => { set({ name: e.target.value }); setError(false) }} onKeyDown={e => { if (e.key === 'Enter') create() }} />
        {error && <div className="ws-ferr">Enter a name for the project.</div>}
        <Input bare className="ws-psummary" placeholder="Add a short summary…" aria-label="Summary" value={f.summary} onChange={e => set({ summary: e.target.value })} />
        <div className="ws-pchips">
          <PickButton className="ws-pchip" width={180} items={PROJECT_STATUS.slice(0, 2).map(s => ({ id: s.id, label: s.label, icon: s.icon, checked: f.status === s.id, onSelect: () => set({ status: s.id }) }))}>
            <Icon name={PROJECT_STATUS.find(s => s.id === f.status).icon} />{PROJECT_STATUS.find(s => s.id === f.status).label}
          </PickButton>
          <PickButton className="ws-pchip" width={180} items={PRIORITIES.map(({ id: p, label, icon }) => ({ id: p, label, icon, checked: f.priority === p, onSelect: () => set({ priority: p }) }))}>
            <Icon name={PRIORITY_ICON[f.priority]} />{f.priority === 'none' ? 'Priority' : PRIORITY_LABEL[f.priority]}
          </PickButton>
          <PickButton className="ws-pchip" width={220} items={personItems(people, f.lead, id => set({ lead: id, members: [...new Set([id, ...f.members])] }))}>
            <Avatar person={lead} size={16} />{lead?.name}
          </PickButton>
          <PickButton className="ws-pchip" width={220} items={people.map(p => ({ id: p.id, label: p.name, iconNode: <Avatar person={p} size={16} />, checked: members.includes(p.id), keepOpen: true, disabled: p.id === f.lead, onSelect: () => set({ members: f.members.includes(p.id) ? f.members.filter(x => x !== p.id) : [...f.members, p.id] }) }))}>
            <Icon name="members" />{members.length} {members.length === 1 ? 'member' : 'members'}
          </PickButton>
          <DateButton label="Target date" className="ws-pchip" value={f.target} onChange={v => set({ target: v })}>
            <Icon name="calendar" />{f.target ? `Target ${f.target}` : 'Target date'}
          </DateButton>
          <PickButton className="ws-pchip" width={200} items={teams.map(t => ({ id: t.id, label: t.name, icon: t.id === 'fin' ? 'finance' : t.icon, checked: f.team === t.id, onSelect: () => set({ team: t.id }) }))}>
            <Icon name={team?.id === 'fin' ? 'finance' : team?.icon || 'teamClient'} />{team?.name || 'Team'}
          </PickButton>
        </div>
        <Textarea bare className="ws-pdesc" rows={2} placeholder="Add a description…" aria-label="Description" value={f.description} onChange={e => set({ description: e.target.value })} />
        <div className="ws-pres">
          <span className="wx-lbl">Resources</span>
          {f.resources.map(id => {
            const d = documents.find(x => x.id === id)
            return <span key={id} className="ws-lchip"><a href={'#/document/' + id}><Icon name="docChip" />{d?.title}</a><button aria-label={'Remove ' + d?.title} onClick={() => set({ resources: f.resources.filter(x => x !== id) })}><Icon name="close" /></button></span>
          })}
          <PickButton className="ws-lchip wx-add" width={280} search placeholder="Add a document…" items={documents.filter(d => documentRole(d, me) && !f.resources.includes(d.id)).map(d => ({ id: d.id, label: d.title, icon: 'docChip', onSelect: () => set({ resources: [...f.resources, d.id] }) }))}>
            <Icon name="plus" />Add
          </PickButton>
        </div>
        <div className="ws-pms">
          <span className="wx-lbl">Milestones</span>
          {f.milestones.map(m => (
            <div className="ws-pm" key={m.id}>
              <Icon name="milestone" /><span>{m.name}</span><em>{m.date}</em>
              <button type="button" aria-label={'Remove ' + m.name} onClick={() => set({ milestones: f.milestones.filter(x => x.id !== m.id) })}><Icon name="close" /></button>
            </div>
          ))}
          <div className="ws-pm wx-add">
            <Icon name="milestone" />
            <Input bare placeholder="Add a milestone" aria-label="Milestone name" value={ms.name} onChange={e => setMs({ ...ms, name: e.target.value })} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addMs() } }} />
            <DateButton label="Milestone date" className="ws-pm-date" value={ms.date} onChange={d => setMs({ ...ms, date: d })}>{ms.date || 'Date'}</DateButton>
          </div>
        </div>
      </div>
      <div className="ws-dfoot">
        <Button kind="ghost" onClick={close}>Cancel</Button>
        <Button kind="primary" disabled={!f.team} onClick={create}>Create project</Button>
      </div>
    </WsDialog>
  )
}
export const openNewProject = ({ team, initiative } = {}) =>
  openDialog(close => <NewProject close={close} teamId={team} initiative={initiative} />)

export function Projects({ team }) {
  const health = useStore(s => s.settings.features?.['project-statuses']?.health !== false)
  const all = useProjects()
  const projects = useMemo(() => team ? all.filter(p => p.team === team.id) : all, [all, team])
  const title = team ? <Crumbs items={[{ label: team.name, to: '/team/' + team.id }, { label: 'Projects' }]} /> : 'Projects'
  const newProject = () => openNewProject({ team: team?.id })
  const people = useDisplayPeople()
  const [sort, setSort] = useState({ key: 'manual', dir: 'asc' })
  const [fHealth, setFHealth] = useState([])
  const [fLead, setFLead] = useState([])
  const [fStatus, setFStatus] = useState([])

  const list = useMemo(() => {
    let r = projects
    if (fStatus.length) r = r.filter(p => fStatus.includes(p.status))
    if (fHealth.length) r = r.filter(p => fHealth.includes(p.health))
    if (fLead.length) r = r.filter(p => fLead.includes(p.lead))
    return sortBy(r, sort, {
      name: p => p.name.toLowerCase(), health: p => healthRank(p.health), priority: p => PRIORITY_RANK[p.priority] ?? 9, lead: p => people.find(x => x.id === p.lead)?.name || '',
      target: p => dv(p.target) || 9999, issues: p => p.issues ?? 0, progress: p => pctOf(p.counts),
    })
  }, [projects, fStatus, fHealth, fLead, sort, people])

  const toggleIn = (arr, set, v) => set(arr.includes(v) ? arr.filter(x => x !== v) : [...arr, v])
  const filtering = fHealth.length + fLead.length + fStatus.length > 0
  const clearFilters = () => { setFHealth([]); setFLead([]); setFStatus([]) }
  const filterItems = [
    { header: 'Status' },
    ...PROJECT_STATUS.map(s => ({ id: 's' + s.id, label: s.label, icon: s.icon, checked: fStatus.includes(s.id), keepOpen: true, onSelect: () => toggleIn(fStatus, setFStatus, s.id) })),
    ...(health ? [{ header: 'Health' },
      ...HEALTH.map(h => ({ id: h.id, label: h.id, iconNode: <HealthBadge health={h.health} showLabel={false} />, checked: fHealth.includes(h.id), keepOpen: true, onSelect: () => toggleIn(fHealth, setFHealth, h.id) }))] : []),
    { header: 'Lead' },
    ...people.map(p => ({ id: p.id, label: p.name, iconNode: <Avatar person={p} size={16} />, checked: fLead.includes(p.id), keepOpen: true, onSelect: () => toggleIn(fLead, setFLead, p.id) })),
    ...(filtering ? [{ separator: true }, { id: 'clear', label: 'Clear filters', onSelect: clearFilters }] : []),
  ]
  const orderItems = [['manual', 'Manual'], ['name', 'Name'], ['health', 'Health'], ['priority', 'Priority'], ['lead', 'Lead'], ['target', 'Target date'], ['issues', 'Issues'], ['progress', 'Progress']].filter(([id]) => health || id !== 'health').map(([id, label]) => ({
    id, label, checked: sort.key === id, keepOpen: true, onSelect: () => setSort(s => ({ key: id, dir: s.key === id && id !== 'manual' ? (s.dir === 'asc' ? 'desc' : 'asc') : 'asc' })),
  }))

  const create = { label: 'New project', onClick: newProject }
  const tools = (
    <>
      <MenuButton icon="filter" label="Filter" items={filterItems} active={filtering} />
      <MenuButton icon="display" label="Display" items={[{ header: 'Ordering' }, ...orderItems]} />
      <InfoButton icon="details" label="Details" title="Details" rows={[['Projects', projects.length], ...(health ? HEALTH.map(h => [h.id, projects.filter(p => p.health === h.id).length]) : [])]} note="Open a project to see its updates, milestones and linked issues." />
    </>
  )

  if (!projects.length) {
    return (
      <Collection title={title} label="Projects" create={create} tabs={[{ id: 'all', label: 'All projects' }]} value="all">
        <EmptyState illustration="projects" variant="feature" title={team ? 'No projects in ' + team.name + ' yet' : 'No projects yet'}
          text="Group the issues and documents for one outcome, like a launch, and follow its progress to a target date.">
          <Button kind="primary" onClick={newProject}>Create new project<EmptyChord keys={['N', 'P']} /></Button>
        </EmptyState>
      </Collection>
    )
  }

  const columns = [
    { key: 'name', label: 'Name', sortable: true, render: p => <span className="ws-lname"><Icon name="project" className="ws-pjicon" /><b>{p.name}</b></span> },
    { key: 'health', label: 'Health', width: 136, sortable: true, render: p => <HealthBadge health={healthId(p.health)} /> },
    { key: 'priority', label: 'Priority', width: 88, sortable: true, render: p => <span className="ws-lpri" role="img" aria-label={PRIORITY_LABEL[p.priority] || 'No priority'} title={PRIORITY_LABEL[p.priority] || 'No priority'}><Icon name={PRIORITY_ICON[p.priority] || 'priorityNone'} /></span> },
    { key: 'lead', label: 'Lead', width: 72, sortable: true, render: p => (p.lead ? <Avatar id={p.lead} size={18} /> : null) },
    { key: 'target', label: 'Target date', width: 116, sortable: true, render: p => <span className="ws-lmuted">{p.target || ''}</span> },
    { key: 'issues', label: 'Issues', width: 80, align: 'right', sortable: true, render: p => p.issues ?? 0 },
    { key: 'progress', label: 'Progress', width: 128, sortable: true, render: p => (
      <span className="ws-lstatus"><ProgressRing value={pctOf(p.counts)} tone={p.status === 'completed' ? 'accent' : 'pending'} /><Sparkline data={progressSeries(p.counts)} width={34} showDot={false} label={`${pctOf(p.counts)}% complete`} /></span>
    ) },
  ]

  return (
    <Collection title={title} label="Projects" create={create} tabs={[{ id: 'all', label: 'All projects' }]} value="all" tools={tools}>
      {list.length ? (
        <DataTable label="Projects" stackOnNarrow minWidth={health ? 864 : 728} className="ws-dtable" columns={health ? columns : columns.filter(c => c.key !== 'health')} rows={list} sort={sort.key === 'manual' ? null : sort} onSort={setSort}
          onRowClick={p => navigate('/project/' + p.id)} />
      ) : (
        <EmptyState title="No projects match" text="Try other filters, or clear them to see every project."><Button onClick={clearFilters}>Clear filters</Button></EmptyState>
      )}
    </Collection>
  )
}
