import { useMemo, useState } from 'react'
import { Avatar, Button, EmptyState, Icon, IconButton, StatusIcon, Tabs, Menu, toast, usePopover, Panel, Crumbs } from '../../design-system'
import { navigate } from '../../lib/router.js'
import { patch, update, uid, useStore } from '../../lib/store.js'
import { actions } from '../../shell/actions.js'
import { HEALTH, Health, INITIATIVE_STATUS, PRIORITY_ICON, PRIORITY_LABEL, PROJECT_STATUS, DateButton, PickButton, Ring, copyText, longDate, pctOf, personItems } from './common.jsx'
import { UpdatesTab, addActivity } from './Updates.jsx'
import { sumCounts } from './Initiatives.jsx'

const PRIORITIES = ['none', 'urgent', 'high', 'medium', 'low']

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
  return (
    <div className="ws-progress">
      <div className="ws-sidehead">Progress · {total} {total === 1 ? 'issue' : 'issues'}</div>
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
  return (
    <div className="ws-activity">
      <div className="ws-sidehead">Activity</div>
      {items?.map(a => (
        <div key={a.id} className="ws-act">
          <Avatar id={a.who} size={18} />
          <div><span>{a.text}</span><small>{a.time}</small></div>
        </div>
      ))}
      {!items?.length && <div className="ws-nomatch">No activity yet.</div>}
    </div>
  )
}

function LatestCard({ u, onOpen }) {
  const people = useStore(s => s.people)
  const who = people.find(p => p.id === u.who)
  return (
    <button className="ws-latest" onClick={onOpen} aria-label="Open updates">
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
        { id: 'copy', label: 'Copy link', onSelect: () => copyText(link) },
        { separator: true },
        { id: 'del', label: label, danger: true, onSelect: onDelete },
      ]} />}
    </>
  )
}

function Editable({ value, onChange, className, placeholder, multiline, label, required }) {
  const common = { className, placeholder, 'aria-label': label, value, onChange: e => onChange(e.target.value), onBlur: required ? () => { if (!value.trim()) onChange('Untitled') } : undefined }
  return multiline ? <textarea {...common} rows={2} /> : <input {...common} />
}

/* ---------- initiative ---------- */

export function InitiativePage({ params, query }) {
  const ini = useStore(s => s.initiatives.find(i => i.id === params.id))
  const projects = useStore(s => s.projects)
  const people = useStore(s => s.people)
  const updates = useStore(s => s.updates)
  if (!ini) return <Panel title={<Crumbs items={[{ label: 'Initiatives', to: '/initiatives' }, { label: 'Not found' }]} />}><EmptyState title="Initiative not found" text="It may have been deleted."><Button kind="primary" onClick={() => navigate('/initiatives')}>Back to initiatives</Button></EmptyState></Panel>
  return <InitiativeBody ini={ini} projects={projects} people={people} updates={updates} tab={['projects', 'updates'].includes(query.tab) ? query.tab : 'overview'} />
}

function InitiativeBody({ ini, projects, people, updates, tab }) {
  const ps = useMemo(() => projects.filter(p => p.initiative === ini.id), [projects, ini.id])
  const counts = sumCounts(ps)
  const latest = updates.find(u => u.kind === 'initiative' && u.target === ini.id)
  const owner = people.find(p => p.id === ini.owner)
  const set = (changes, note) => { patch('initiatives', ini.id, changes); if (note) addActivity('initiatives', ini.id, note) }
  const meId = useStore(s => s.session.me)
  const me = people.find(p => p.id === meId)
  const who = me?.first || 'Someone'
  const st = INITIATIVE_STATUS.find(s => s.id === ini.status) || INITIATIVE_STATUS[1]
  const go = t => navigate('/initiative/' + ini.id + (t === 'overview' ? '' : '?tab=' + t))
  const del = () => {
    update(s => ({ initiatives: s.initiatives.filter(i => i.id !== ini.id), projects: s.projects.map(p => (p.initiative === ini.id ? { ...p, initiative: null } : p)), updates: s.updates.filter(u => !(u.kind === 'initiative' && u.target === ini.id)) }))
    toast('Initiative deleted')
    navigate('/initiatives')
  }
  const tabs = [{ id: 'overview', label: 'Overview' }, { id: 'projects', label: 'Projects' }, { id: 'updates', label: 'Updates' }]
  const actionsRight = (
    <>
      <IconButton icon="star" label={ini.starred ? 'Remove from favorites' : 'Add to favorites'} pressed={!!ini.starred} onClick={() => patch('initiatives', ini.id, { starred: !ini.starred })} />
      <MoreMenu label="Delete initiative" onDelete={del} link={location.origin + location.pathname + '#/initiative/' + ini.id} />
    </>
  )
  const projectsTable = (
    <div className="ws-minitable">
      <div className="wx-head"><span>Name</span><span>Health</span><span>Lead</span><span>Target</span><span>Progress</span></div>
      {ps.map(p => (
        <a key={p.id} className="wx-r" href={'#/project/' + p.id}>
          <span className="wx-nm"><Icon name="project" />{p.name}</span><span><Health value={p.health} gap={8} /></span><span className="wx-ow"><Avatar id={p.lead} size={18} /></span>
          <span className="wx-m">{p.target}</span><span className="wx-m wx-pr"><Ring pct={pctOf(p.counts)} />{pctOf(p.counts)}%</span>
        </a>
      ))}
      {!ps.length && <div className="ws-nomatch">No projects in this initiative yet.</div>}
    </div>
  )
  const toolbar = <Tabs tabs={tabs} value={tab} onChange={go} />

  return (
    <Panel title={<Crumbs items={[{ label: 'Initiatives', to: '/initiatives' }, { label: ini.name }]} />} actions={actionsRight} toolbar={toolbar}>
      {tab === 'updates' ? <UpdatesTab key={ini.id} kind="initiative" target={ini.id} record={ini} /> : tab === 'projects' ? (
        <div className="ws-wide"><h3 className="ws-h3">Projects <span>{ps.length}</span></h3>{projectsTable}</div>
      ) : (
        <div className="ws-detail">
          <div className="ws-main">
            <div className="ws-dtile"><Icon name="initiative14" /></div>
            <Editable className="ws-dtitle" value={ini.name} label="Name" required placeholder="Initiative name" onChange={v => set({ name: v })} />
            <Editable className="ws-dsummary" value={ini.summary || ''} label="Summary" placeholder="Add a short summary…" onChange={v => set({ summary: v })} />
            {latest && <><h3 className="ws-h3">Latest update</h3><LatestCard u={latest} onOpen={() => go('updates')} /></>}
            {!latest && <button className="ws-postfirst" onClick={() => go('updates')}>Post the first update</button>}
            <h3 className="ws-h3">Projects <span>{ps.length}</span></h3>
            {projectsTable}
            <h3 className="ws-h3">Description</h3>
            <Editable className="ws-ddesc" multiline value={ini.description || ''} label="Description" placeholder="Add a description…" onChange={v => set({ description: v })} />
          </div>
          <aside className="ws-side">
            <div className="ws-sidehead">Properties</div>
            <Prop label="Status" width={200} items={INITIATIVE_STATUS.map(s => ({ id: s.id, label: s.label, icon: s.icon, checked: ini.status === s.id, onSelect: () => set({ status: s.id }, `${who} changed status to ${s.label}`) }))}><Icon name={st.icon} />{st.label}</Prop>
            <Prop label="Health" width={200} items={HEALTH.map(h => ({ id: h.id, label: h.id, iconNode: <i className="ws-dot" style={{ background: h.color }} />, checked: ini.health === h.id, onSelect: () => set({ health: h.id }, `${who} changed health to ${h.id}`) }))}><Health value={ini.health} gap={9} size={9} /></Prop>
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
  const p = useStore(s => s.projects.find(x => x.id === params.id))
  if (!p) return <Panel title={<Crumbs items={[{ label: 'Projects', to: '/projects' }, { label: 'Not found' }]} />}><EmptyState title="Project not found" text="It may have been deleted."><Button kind="primary" onClick={() => navigate('/projects')}>Back to projects</Button></EmptyState></Panel>
  return <ProjectBody p={p} tab={['updates', 'issues'].includes(query.tab) ? query.tab : 'overview'} />
}

function Milestones({ p }) {
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState('')
  const [date, setDate] = useState('')
  const ms = p.milestones || []
  const set = next => patch('projects', p.id, { milestones: next })
  const add = () => {
    if (!name.trim()) { setAdding(false); return }
    set([...ms, { id: uid('m'), name: name.trim(), date, done: false, count: 0, total: 0 }])
    setName(''); setDate(''); setAdding(false)
  }
  return (
    <section>
      <div className="ws-h3row"><h3 className="ws-h3">Milestones <span>{ms.length}</span></h3><Button kind="ghost" size="sm" icon="plus" className="ws-addms" onClick={() => setAdding(true)}>Add</Button></div>
      <div className="ws-ms">
        {ms.map(m => (
          <div key={m.id} className="ws-msrow">
            <button aria-label={m.done ? `Mark ${m.name} as not done` : `Mark ${m.name} as done`} aria-pressed={m.done} onClick={() => set(ms.map(x => (x.id === m.id ? { ...x, done: !x.done, count: !x.done ? x.total : x.count } : x)))}>
              <Icon name={m.done ? 'statusDone' : 'milestone'} />
            </button>
            <b>{m.name}</b><span className="wx-c">{m.count} of {m.total}</span>
            <DateButton className="ws-msdate" value={m.date} onChange={v => set(ms.map(x => (x.id === m.id ? { ...x, date: v } : x)))}>{m.date || 'No date'}</DateButton>
            <button className="wx-rm" aria-label={'Remove ' + m.name} onClick={() => set(ms.filter(x => x.id !== m.id))}><Icon name="close" /></button>
          </div>
        ))}
        {adding && (
          <div className="ws-msrow wx-adding">
            <span className="wx-ic"><Icon name="milestone" /></span>
            <input autoFocus placeholder="Milestone name" value={name} aria-label="Milestone name" onChange={e => setName(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') add(); if (e.key === 'Escape') { e.stopPropagation(); setAdding(false); setName('') } }} />
            <span className="wx-c" />
            <DateButton className="ws-msdate" value={date} onChange={setDate}>{date || 'Date'}</DateButton>
            <Button size="sm" kind="primary" onClick={add}>Add</Button>
          </div>
        )}
      </div>
    </section>
  )
}

function ProjectBody({ p, tab }) {
  const people = useStore(s => s.people)
  const teams = useStore(s => s.teams)
  const documents = useStore(s => s.documents)
  const issues = useStore(s => s.issues)
  const updates = useStore(s => s.updates)
  const meId = useStore(s => s.session.me)
  const me = people.find(x => x.id === meId)
  const who = me?.first || 'Someone'
  const latest = updates.find(u => u.kind === 'project' && u.target === p.id)
  const lead = people.find(x => x.id === p.lead)
  const team = teams.find(t => t.id === p.team)
  const members = (p.members || []).map(id => people.find(x => x.id === id)).filter(Boolean)
  const linked = issues.filter(i => i.project === p.id)
  const st = PROJECT_STATUS.find(s => s.id === p.status) || PROJECT_STATUS[0]
  const set = (changes, note) => { patch('projects', p.id, changes); if (note) addActivity('projects', p.id, note) }
  const go = t => navigate('/project/' + p.id + (t === 'overview' ? '' : '?tab=' + t))
  const teamIcon = t => (t?.id === 'fin' ? 'finance' : t?.icon)
  const resources = (p.resources || []).map(id => documents.find(d => d.id === id)).filter(Boolean)
  const del = () => {
    update(s => ({ projects: s.projects.filter(x => x.id !== p.id), initiatives: s.initiatives.map(i => ({ ...i, projects: (i.projects || []).filter(x => x !== p.id) })), updates: s.updates.filter(u => !(u.kind === 'project' && u.target === p.id)), issues: s.issues.map(i => (i.project === p.id ? { ...i, project: null } : i)) }))
    toast('Project deleted')
    navigate('/projects')
  }
  const tabs = [{ id: 'overview', label: 'Overview' }, { id: 'updates', label: 'Updates' }, { id: 'issues', label: 'Issues' }]
  const actionsRight = (
    <>
      <IconButton icon="star" label={p.starred ? 'Remove from favorites' : 'Add to favorites'} pressed={!!p.starred} onClick={() => patch('projects', p.id, { starred: !p.starred })} />
      <MoreMenu label="Delete project" onDelete={del} link={location.origin + location.pathname + '#/project/' + p.id} />
    </>
  )
  const addRes = usePopover()

  return (
    <Panel title={<Crumbs items={[{ label: 'Projects', to: '/projects' }, { label: p.name }]} />} actions={actionsRight} toolbar={<Tabs tabs={tabs} value={tab} onChange={go} />}>
      {tab === 'updates' ? <UpdatesTab key={p.id} kind="project" target={p.id} record={p} /> : tab === 'issues' ? (
        <div className="ws-issues">
          {linked.map(i => (
            <a key={i.id} className="ws-issrow" href={'#/issue/' + i.id}>
              <StatusIcon status={i.status} /><span className="wx-id">{i.id}</span><span className="wx-t">{i.title}</span>
              <Avatar id={i.assignee} size={18} /><span className="wx-d">{i.due}</span>
            </a>
          ))}
          {!linked.length && (
            <EmptyState title="No issues yet" text="Issues linked to this project appear here.">
              <Button kind="primary" onClick={() => actions.newIssue?.({ project: p.id, team: p.team })}>New issue</Button>
            </EmptyState>
          )}
        </div>
      ) : (
        <div className="ws-detail">
          <div className="ws-main">
            <div className="ws-dtile"><Icon name="project" /></div>
            <Editable className="ws-dtitle" value={p.name} label="Name" required placeholder="Project name" onChange={v => set({ name: v })} />
            <Editable className="ws-dsummary" value={p.summary || ''} label="Summary" placeholder="Add a short summary…" onChange={v => set({ summary: v })} />
            <div className="ws-resources">
              <span className="wx-lbl">Resources</span>
              {resources.map(d => (
                <span key={d.id} className="ws-lchip"><a href={'#/document/' + d.id}><Icon name="docChip" />{d.title}</a><button aria-label={'Remove ' + d.title} onClick={() => set({ resources: p.resources.filter(x => x !== d.id) })}><Icon name="close" /></button></span>
              ))}
              <button ref={addRes.ref} className="ws-lchip wx-add" onClick={addRes.toggle}><Icon name="plus" />Add</button>
              {addRes.open && <Menu anchor={addRes.anchor} onClose={addRes.close} search placeholder="Add a document…" width={280}
                items={documents.filter(d => !(p.resources || []).includes(d.id)).map(d => ({ id: d.id, label: d.title, icon: 'docChip', onSelect: () => set({ resources: [...(p.resources || []), d.id] }, `${who} linked ${d.title}`) }))} />}
            </div>
            <h3 className="ws-h3">Latest update</h3>
            {latest ? <LatestCard u={latest} onOpen={() => go('updates')} /> : <button className="ws-postfirst" onClick={() => go('updates')}>Post the first update</button>}
            <h3 className="ws-h3">Description</h3>
            <Editable className="ws-ddesc" multiline value={p.description || ''} label="Description" placeholder="Add a description…" onChange={v => set({ description: v })} />
            <Milestones p={p} />
          </div>
          <aside className="ws-side">
            <div className="ws-sidehead">Properties</div>
            <Prop label="Status" width={200} items={PROJECT_STATUS.map(s => ({ id: s.id, label: s.label, icon: s.icon, checked: p.status === s.id, onSelect: () => set({ status: s.id }, `${who} changed status to ${s.label}`) }))}><Icon name={st.icon} />{st.label}</Prop>
            <Prop label="Health" width={200} items={HEALTH.map(h => ({ id: h.id, label: h.id, iconNode: <i className="ws-dot" style={{ background: h.color }} />, checked: p.health === h.id, onSelect: () => set({ health: h.id }, `${who} changed health to ${h.id}`) }))}><Health value={p.health} gap={9} size={9} /></Prop>
            <Prop label="Priority" width={200} items={PRIORITIES.map(k => ({ id: k, label: PRIORITY_LABEL[k], icon: PRIORITY_ICON[k], checked: p.priority === k, onSelect: () => set({ priority: k }, `${who} changed priority to ${PRIORITY_LABEL[k]}`) }))}><Icon name={PRIORITY_ICON[p.priority] || 'priorityNone'} />{PRIORITY_LABEL[p.priority] || 'No priority'}</Prop>
            <Prop label="Lead" width={240} items={personItems(people, p.lead, id => set({ lead: id, members: [...new Set([id, ...(p.members || [])])] }, `${who} changed the lead to ${people.find(x => x.id === id).first}`))}><Avatar person={lead} size={16} />{lead?.name}</Prop>
            <Prop label="Members" width={240} items={people.map(x => ({ id: x.id, label: x.name, iconNode: <Avatar person={x} size={16} />, checked: members.some(m => m.id === x.id), keepOpen: true, disabled: x.id === p.lead, onSelect: () => set({ members: members.some(m => m.id === x.id) ? members.filter(m => m.id !== x.id).map(m => m.id) : [...members.map(m => m.id), x.id] }) }))}>
              {members[0] ? <Avatar person={members[0]} size={16} /> : <Icon name="members" />}{members[0] ? members[0].name + (members.length > 1 ? ` +${members.length - 1}` : '') : 'No members'}
            </Prop>
            <Prop label="Target" date={{ value: p.target }} onDate={v => set({ target: v }, v ? `${who} set the target to ${v}` : `${who} cleared the target`)}><Icon name="calendar" />{p.target ? longDate(p.target) : 'No date'}</Prop>
            <Prop label="Team" width={200} items={teams.map(t => ({ id: t.id, label: t.name, icon: teamIcon(t), checked: p.team === t.id, onSelect: () => set({ team: t.id }, `${who} moved the project to ${t.name}`) }))}><Icon name={teamIcon(team) || 'teamClient'} />{team?.name || 'No team'}</Prop>
            <ProgressCard c={p.counts || { done: 0, active: 0, todo: 0 }} label="Project progress" />
            <Activity items={p.activity} />
          </aside>
        </div>
      )}
    </Panel>
  )
}
