import { useMemo, useState } from 'react'
import { Avatar, Button, EmptyState, Icon, Tabs, openDialog, toast, Panel } from '../../design-system'
import { navigate } from '../../lib/router.js'
import { getState, insert, uid, useStore } from '../../lib/store.js'
import { actions } from '../../shell/actions.js'
import { HEALTH, Health, InfoButton, MenuButton, PRIORITY_ICON, PRIORITY_LABEL, PRIORITY_RANK, PROJECT_STATUS, PickButton, DateButton, Ring, SortHead, WsDialog, dv, healthRank, pctOf, personItems, slug, sortBy, useSort } from './common.jsx'

const PRIORITIES = ['none', 'urgent', 'high', 'medium', 'low']

function NewProject({ close }) {
  const people = useStore(s => s.people)
  const teams = useStore(s => s.teams)
  const documents = useStore(s => s.documents)
  const me = useStore(s => s.session.me)
  const [f, setF] = useState({ name: '', summary: '', status: 'planned', priority: 'none', lead: me, members: [me], target: '', team: teams[0]?.id, description: '', resources: [], milestones: [] })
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
    if (!f.name.trim()) { setError(true); return }
    const s = getState()
    const id = slug(f.name, s.projects.map(p => p.id))
    const milestones = ms.name.trim() ? [...f.milestones, { id: uid('m'), name: ms.name.trim(), date: ms.date, done: false, count: 0, total: 0 }] : f.milestones
    insert('projects', {
      id, name: f.name.trim(), team: f.team, health: 'On track', priority: f.priority, lead: f.lead, target: f.target, issues: 0, progress: 0, status: f.status, initiative: null,
      summary: f.summary.trim(), description: f.description.trim(), members, resources: f.resources, milestones, counts: { done: 0, active: 0, todo: 0 },
      activity: [{ id: uid('act'), who: me, text: `${people.find(p => p.id === me)?.first} created the project`, time: 'Today' }],
    })
    close()
    toast('Project created')
    navigate('/project/' + id)
  }
  return (
    <WsDialog title="New project" onClose={close} width={720} top={128}>
      <div className="ws-pform">
        <div className="ws-ptile"><Icon name="project" /></div>
        <input className={'ws-pname' + (error ? ' error' : '')} autoFocus placeholder="Project name" aria-label="Project name" value={f.name} onChange={e => { set({ name: e.target.value }); setError(false) }} onKeyDown={e => { if (e.key === 'Enter') create() }} />
        {error && <div className="ws-ferr">Enter a name for the project.</div>}
        <input className="ws-psummary" placeholder="Add a short summary…" aria-label="Summary" value={f.summary} onChange={e => set({ summary: e.target.value })} />
        <div className="ws-pchips">
          <PickButton className="ws-pchip" width={180} items={PROJECT_STATUS.slice(0, 2).map(s => ({ id: s.id, label: s.label, icon: s.icon, checked: f.status === s.id, onSelect: () => set({ status: s.id }) }))}>
            <Icon name={PROJECT_STATUS.find(s => s.id === f.status).icon} />{PROJECT_STATUS.find(s => s.id === f.status).label}
          </PickButton>
          <PickButton className="ws-pchip" width={180} items={PRIORITIES.map(p => ({ id: p, label: PRIORITY_LABEL[p], icon: PRIORITY_ICON[p], checked: f.priority === p, onSelect: () => set({ priority: p }) }))}>
            <Icon name={PRIORITY_ICON[f.priority]} />{f.priority === 'none' ? 'Priority' : PRIORITY_LABEL[f.priority]}
          </PickButton>
          <PickButton className="ws-pchip" width={220} items={personItems(people, f.lead, id => set({ lead: id, members: [...new Set([id, ...f.members])] }))}>
            <Avatar person={lead} size={16} />{lead?.name}
          </PickButton>
          <PickButton className="ws-pchip" width={220} items={people.map(p => ({ id: p.id, label: p.name, iconNode: <Avatar person={p} size={16} />, checked: members.includes(p.id), keepOpen: true, disabled: p.id === f.lead, onSelect: () => set({ members: f.members.includes(p.id) ? f.members.filter(x => x !== p.id) : [...f.members, p.id] }) }))}>
            <Icon name="members" />{members.length} {members.length === 1 ? 'member' : 'members'}
          </PickButton>
          <DateButton className="ws-pchip" value={f.target} onChange={v => set({ target: v })}>
            <Icon name="calendar" />{f.target ? `Target ${f.target}` : 'Target date'}
          </DateButton>
          <PickButton className="ws-pchip" width={200} items={teams.map(t => ({ id: t.id, label: t.name, icon: t.id === 'fin' ? 'finance' : t.icon, checked: f.team === t.id, onSelect: () => set({ team: t.id }) }))}>
            <Icon name={team?.id === 'fin' ? 'finance' : team?.icon || 'teamClient'} />{team?.name || 'Team'}
          </PickButton>
        </div>
        <textarea className="ws-pdesc" rows={2} placeholder="Add a description…" aria-label="Description" value={f.description} onChange={e => set({ description: e.target.value })} />
        <div className="ws-pres">
          <span className="wx-lbl">Resources</span>
          {f.resources.map(id => {
            const d = documents.find(x => x.id === id)
            return <span key={id} className="ws-lchip"><a href={'#/document/' + id}><Icon name="docChip" />{d?.title}</a><button aria-label={'Remove ' + d?.title} onClick={() => set({ resources: f.resources.filter(x => x !== id) })}><Icon name="close" /></button></span>
          })}
          <PickButton className="ws-lchip wx-add" width={280} search placeholder="Add a document…" items={documents.filter(d => !f.resources.includes(d.id)).map(d => ({ id: d.id, label: d.title, icon: 'docChip', onSelect: () => set({ resources: [...f.resources, d.id] }) }))}>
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
            <input placeholder="Add a milestone" aria-label="Milestone name" value={ms.name} onChange={e => setMs({ ...ms, name: e.target.value })} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addMs() } }} />
            <DateButton className="ws-pm-date" value={ms.date} onChange={d => setMs({ ...ms, date: d })}>{ms.date || 'Date'}</DateButton>
          </div>
        </div>
        <div className="ws-dfoot wx-inset">
          <Button kind="ghost" onClick={close}>Cancel</Button>
          <Button kind="primary" onClick={create}>Create project</Button>
        </div>
      </div>
    </WsDialog>
  )
}
export const openNewProject = () => openDialog(close => <NewProject close={close} />)

export function Projects() {
  const projects = useStore(s => s.projects)
  const people = useStore(s => s.people)
  const [tab, setTab] = useState('all')
  const [sort, toggle, setSort] = useSort({ key: 'manual', dir: 'asc' })
  const [fHealth, setFHealth] = useState([])
  const [fLead, setFLead] = useState([])

  const list = useMemo(() => {
    let r = projects.filter(p => tab === 'all' || p.status === tab)
    if (fHealth.length) r = r.filter(p => fHealth.includes(p.health))
    if (fLead.length) r = r.filter(p => fLead.includes(p.lead))
    return sortBy(r, sort, {
      name: p => p.name.toLowerCase(), health: p => healthRank(p.health), priority: p => PRIORITY_RANK[p.priority] ?? 9, lead: p => people.find(x => x.id === p.lead)?.name || '',
      target: p => dv(p.target) || 9999, issues: p => p.issues ?? 0, progress: p => pctOf(p.counts),
    })
  }, [projects, tab, fHealth, fLead, sort, people])

  const toggleIn = (arr, set, v) => set(arr.includes(v) ? arr.filter(x => x !== v) : [...arr, v])
  const filterItems = [
    { header: 'Health' },
    ...HEALTH.map(h => ({ id: h.id, label: h.id, iconNode: <i className="ws-dot" style={{ background: h.color }} />, checked: fHealth.includes(h.id), keepOpen: true, onSelect: () => toggleIn(fHealth, setFHealth, h.id) })),
    { header: 'Lead' },
    ...people.map(p => ({ id: p.id, label: p.name, iconNode: <Avatar person={p} size={16} />, checked: fLead.includes(p.id), keepOpen: true, onSelect: () => toggleIn(fLead, setFLead, p.id) })),
    ...(fHealth.length || fLead.length ? [{ separator: true }, { id: 'clear', label: 'Clear filters', onSelect: () => { setFHealth([]); setFLead([]) } }] : []),
  ]
  const orderItems = [['manual', 'Manual'], ['name', 'Name'], ['health', 'Health'], ['priority', 'Priority'], ['lead', 'Lead'], ['target', 'Target date'], ['issues', 'Issues'], ['progress', 'Progress']].map(([id, label]) => ({
    id, label, checked: sort.key === id, keepOpen: true, onSelect: () => setSort(s => ({ key: id, dir: s.key === id && id !== 'manual' ? (s.dir === 'asc' ? 'desc' : 'asc') : 'asc' })),
  }))

  const head = <Button kind="ghost" icon="plus" onClick={openNewProject}>New project</Button>

  if (!projects.length) {
    return (
      <Panel title="Projects" actions={head} toolbar={<Tabs tabs={[{ id: 'all', label: 'All projects' }]} value="all" onChange={() => {}} />}>
        <EmptyState icon="projects" title="No projects yet" text="Keep issues, documents and updates together.">
          <Button kind="primary" onClick={openNewProject}>Create project</Button>
          <Button kind="secondary" onClick={() => (actions.askLegan ? actions.askLegan('How should I organize projects?') : navigate('/workbench'))}>Ask Legan</Button>
        </EmptyState>
      </Panel>
    )
  }

  const tabs = [{ id: 'all', label: 'All projects' }, { id: 'active', label: 'Active' }, { id: 'planned', label: 'Planned' }]
  const toolbar = (
    <>
      <Tabs tabs={tabs} value={tab} onChange={setTab} />
      <div className="spacer" />
      <MenuButton icon="filter" label="Filter" items={filterItems} active={fHealth.length + fLead.length > 0} />
      <MenuButton icon="display" label="Display" items={[{ header: 'Ordering' }, ...orderItems]} />
      <InfoButton icon="insights" label="Insights" title="Insights" rows={[['Projects', projects.length], ...HEALTH.map(h => [h.id, projects.filter(p => p.health === h.id).length])]} />
      <InfoButton icon="details" label="Details" title="Details" note="Open a project to see its updates, milestones and linked issues." />
      <Button kind="secondary" className="ws-agent" icon="agent" onClick={() => actions.askLegan?.()}>Agent</Button>
    </>
  )

  return (
    <Panel title="Projects" actions={head} toolbar={toolbar}>
      <div className="ws-table wx-prj">
        <div className="ws-thead2 wx-prj">
          <SortHead id="name" sort={sort} onSort={toggle} className="wx-name">Name</SortHead>
          <SortHead id="health" sort={sort} onSort={toggle}>Health</SortHead>
          <SortHead id="priority" sort={sort} onSort={toggle}>Priority</SortHead>
          <SortHead id="lead" sort={sort} onSort={toggle}>Lead</SortHead>
          <SortHead id="target" sort={sort} onSort={toggle}>Target date</SortHead>
          <SortHead id="issues" sort={sort} onSort={toggle}>Issues</SortHead>
          <SortHead id="progress" sort={sort} onSort={toggle}>Progress</SortHead>
        </div>
        {list.map(p => {
          const pct = pctOf(p.counts)
          return (
            <div key={p.id} className="ws-trow" tabIndex={0} role="row" onClick={() => navigate('/project/' + p.id)} onKeyDown={e => { if (e.key === 'Enter') navigate('/project/' + p.id) }}>
              <span className="wx-nm"><Icon name="project" /><b>{p.name}</b></span>
              <span><Health value={p.health} /></span>
              <span className="wx-pri" title={PRIORITY_LABEL[p.priority]}><Icon name={PRIORITY_ICON[p.priority] || 'priorityNone'} /></span>
              <span className="wx-ow"><Avatar id={p.lead} size={18} /></span>
              <span className={'wx-m' + (p.target ? '' : ' wx-none')}>{p.target || 'No date'}</span>
              <span className="wx-n wx-is">{p.issues ?? 0}</span>
              <span className="wx-m wx-pr"><Ring pct={pct} />{pct}%</span>
            </div>
          )
        })}
        {!list.length && <EmptyState title="No projects match" text={tab === 'planned' ? 'Set a project to Planned to see it here.' : 'Clear a filter to see more.'} />}
      </div>
    </Panel>
  )
}
