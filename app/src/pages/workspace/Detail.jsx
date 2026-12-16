// The initiative page, in the project page's frame: crumbs with icons, chips under the title, Details cards and the same toolbar.
import { useMemo, useState } from 'react'
import { copyWithToast, HealthBadge, Avatar, Button, Crumbs, EmptyState, Icon, IconButton, Panel, PropertyList, Tabs, toast, useHotkey } from '../../design-system'
import { useDisplayPeople, useTime } from '../../lib/presentation.js'
import { navigate } from '../../lib/router.js'
import { patch, update, useStore } from '../../lib/store.js'
import { actions } from '../../shell/actions.js'
import { AgentButton } from '../../shell/AgentButton.jsx'
import { pageLink } from '../pageLink.js'
import { useProjects, ALT, HEALTH, INITIATIVE_STATUS, DateButton, PickButton, healthId, pctOf, personItems, projectColor } from './common.jsx'
import { DescriptionEditor, Editable, IconTile, InspectorCard, LatestCard, MoreButton, PropRow } from './DetailParts.jsx'
import { UpdatesTab, addActivity } from './Updates.jsx'
import { sumCounts } from './Initiatives.jsx'
import { ProjectTable } from './Projects.jsx'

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
    <InspectorCard title="Activity">
      {items?.map(a => (
        <div key={a.id} className="ws-act">
          <Avatar id={a.who} size={16} />
          <div><span>{a.text}</span><small>{time(a.time)}</small></div>
        </div>
      ))}
      {!items?.length && <p className="ws-icard-note">No activity yet.</p>}
    </InspectorCard>
  )
}

export function InitiativePage({ params, query }) {
  const ini = useStore(s => s.initiatives.find(i => i.id === params.id))
  const projects = useProjects()
  const people = useDisplayPeople()
  const updates = useStore(s => s.updates)
  if (!ini) return <Panel title={<Crumbs items={[{ label: 'Initiatives', to: '/initiatives' }, { label: 'Not found' }]} />}><EmptyState title="Initiative not found" text="It may have been deleted."><Button kind="primary" onClick={() => navigate('/initiatives')}>Back to initiatives</Button></EmptyState></Panel>
  const tab = ['projects', 'updates'].includes(query.tab) ? query.tab : 'overview'
  const compose = query.compose === 'comment' ? 'comment' : query.compose ? 'update' : null
  return <InitiativeBody key={ini.id} ini={ini} projects={projects} people={people} updates={updates} tab={tab} compose={compose} />
}

function InitiativeBody({ ini, projects, people, updates, tab, compose }) {
  const ps = useMemo(() => projects.filter(p => p.initiative === ini.id), [projects, ini.id])
  const counts = sumCounts(ps)
  const latest = updates.find(u => u.kind === 'initiative' && u.target === ini.id)
  const owner = people.find(p => p.id === ini.owner)
  const meId = useStore(s => s.session.me)
  const agentOpen = useStore(s => !!s.agentPanel)
  const [side, setSide] = useState(null)
  const [descOpen, setDescOpen] = useState(true)
  const shown = agentOpen ? null : side
  const toggleSide = () => { if (agentOpen) actions.askLegan?.(); setSide(shown ? null : 'details') }
  const who = people.find(p => p.id === meId)?.first || 'Someone'
  const set = (changes, note) => { patch('initiatives', ini.id, changes); if (note) addActivity('initiatives', ini.id, note) }
  const st = INITIATIVE_STATUS.find(s => s.id === ini.status) || INITIATIVE_STATUS[1]
  const go = (t, write) => navigate('/initiative/' + ini.id + (t === 'overview' ? '' : '?tab=' + t + (write ? '&compose=' + write : '')))
  const del = () => {
    update(s => ({ initiatives: s.initiatives.filter(i => i.id !== ini.id), projects: s.projects.map(p => (p.initiative === ini.id ? { ...p, initiative: null } : p)), updates: s.updates.filter(u => !(u.kind === 'initiative' && u.target === ini.id)) }))
    toast('Initiative deleted')
    navigate('/initiatives')
  }
  const favorite = () => { set({ starred: !ini.starred }); toast(ini.starred ? 'Removed from favorites' : 'Added to favorites') }
  useHotkey('escape', () => navigate('/initiatives'))
  useHotkey('alt+f', favorite)
  const link = pageLink()
  const newProject = () => actions.newProject({ initiative: ini.id })

  const pick = {
    status: INITIATIVE_STATUS.map((s, i) => ({ id: s.id, label: s.label, icon: s.icon, checked: ini.status === s.id, shortcut: String(i + 1), onSelect: () => set({ status: s.id }, `${who} changed status to ${s.label}`) })),
    health: HEALTH.map(h => ({ id: h.id, label: h.id, iconNode: <HealthBadge health={h.health} showLabel={false} />, checked: ini.health === h.id, onSelect: () => set({ health: h.id }, `${who} changed health to ${h.id}`) })),
    owner: personItems(people, ini.owner, id => set({ owner: id }, `${who} changed the owner to ${people.find(p => p.id === id).first}`)),
  }
  const statusMenu = { width: 240, search: true, placeholder: 'Change status…', searchShortcut: 'P S', hotkey: 'p s', numberKeys: true, menuClassName: 'ws-statusmenu' }
  const ownerMenu = { width: 240, search: true, placeholder: 'Set owner…', searchShortcut: 'P A', hotkey: 'p a' }
  const setTarget = v => set({ target: v }, v ? `${who} set the target to ${v}` : `${who} cleared the target`)

  const title = (
    <Crumbs items={[
      { label: <span className="ws-crumb"><Icon name="initiatives" size={16} />Initiatives</span>, to: '/initiatives' },
      { label: <span className="ws-crumb"><Icon name="initiative14" size={16} style={{ color: projectColor(ini) }} />{ini.name}</span> },
    ]} after={
      <span className="ws-crumb-acts">
        <IconButton icon="star" label={ini.starred ? 'Remove from favorites' : 'Add to favorites'} pressed={!!ini.starred} onClick={favorite} />
        <MoreButton label="Initiative actions" items={[
          { id: 'copy', label: 'Copy', icon: 'copy', submenu: [
            { id: 'link', label: 'Copy link', icon: 'link', onSelect: () => copyWithToast(link, 'Link copied') },
            { id: 'name', label: 'Copy name', icon: 'copy', onSelect: () => copyWithToast(ini.name, 'Name copied') },
          ] },
          { separator: true },
          { id: 'fav', label: ini.starred ? 'Unfavorite' : 'Favorite', icon: 'star', shortcut: ALT + ' F', onSelect: favorite },
          { id: 'sub', label: ini.unsubscribed ? 'Subscribe' : 'Unsubscribe', icon: 'bell', onSelect: () => { set({ unsubscribed: !ini.unsubscribed }); toast(ini.unsubscribed ? 'Subscribed to initiative' : 'Unsubscribed from initiative') } },
          { separator: true },
          { id: 'activity', label: 'Show updates and activity', icon: 'insights', onSelect: () => go('updates') },
          { separator: true },
          { id: 'del', label: 'Delete', icon: 'trash', onSelect: del },
        ]} />
      </span>
    } />
  )
  const actionsRight = (
    <>
      <IconButton icon="link" label="Copy initiative link" onClick={() => copyWithToast(link, 'Link copied')} />
      <IconButton icon="bell" label={ini.unsubscribed ? 'Subscribe to notifications' : 'Unsubscribe from notifications'} onClick={() => { set({ unsubscribed: !ini.unsubscribed }); toast(ini.unsubscribed ? 'Subscribed to initiative' : 'Unsubscribed from initiative') }} />
    </>
  )
  const tabs = [{ id: 'overview', label: 'Overview' }, { id: 'projects', label: 'Projects' }, { id: 'updates', label: 'Updates' }]
  const toolbar = (
    <>
      <Tabs tabs={tabs} value={tab} onChange={t => go(t)} />
      <div className="panel-tool-group">
        {tab === 'projects' && <IconButton icon="plus" kind="secondary" label="New project" onClick={newProject} />}
        <IconButton icon="details" kind="secondary" label={shown ? 'Close initiative details' : 'Open initiative details'} pressed={!!shown} onClick={toggleSide} />
        <AgentButton className="ws-agent" onOpen={() => actions.askLegan?.(`Summarize the ${ini.name} initiative`, { type: 'initiative', id: ini.id })} />
      </div>
    </>
  )

  const chips = (
    <div className="ws-pills">
      <PickButton className="ws-pill" items={pick.status} {...statusMenu} label="Status"><Icon name={st.icon} className="ws-istatus" />{st.label}</PickButton>
      <PickButton className={'ws-pill' + (ini.health ? '' : ' noval')} items={pick.health} width={180} label="Health"><HealthBadge health={healthId(ini.health)} /></PickButton>
      <PickButton className={'ws-pill' + (owner ? '' : ' noval')} items={pick.owner} {...ownerMenu} label="Owner">{owner ? <Avatar person={owner} size={14} /> : <Icon name="wsLead" />}{owner?.name || 'Owner'}</PickButton>
      <DateButton className={'ws-pill' + (ini.target ? '' : ' noval')} value={ini.target} onChange={setTarget} label="Target date"><Icon name="calendar" />{ini.target || 'Target date'}</DateButton>
    </div>
  )
  const details = (
    <aside className="ws-insp" aria-label="Initiative details">
      <InspectorCard title="Properties">
        <PropertyList className="ws-plist">
          <PropRow label="Status" icon={<Icon name={st.icon} className="ws-istatus" />} items={pick.status} {...statusMenu}>{st.label}</PropRow>
          <PropRow label="Health" icon={<HealthBadge health={healthId(ini.health)} showLabel={false} />} items={pick.health} width={180}>{ini.health}</PropRow>
          <PropRow label="Owner" icon={owner ? <Avatar person={owner} size={16} /> : 'wsLead'} items={pick.owner} {...ownerMenu} empty="Add owner">{owner?.name}</PropRow>
          <div className="ws-prow">
            <span className="ws-pk">Target</span>
            <div className="ws-pv ws-pdates">
              <DateButton className="ws-pdate" value={ini.target} onChange={setTarget} label="Target date"><Icon name="calendar" /><span className={ini.target ? '' : 'wx-ph'}>{ini.target || 'Target'}</span></DateButton>
            </div>
          </div>
        </PropertyList>
      </InspectorCard>
      <InspectorCard title="Progress"><ProgressCard c={counts} label="Initiative progress" /></InspectorCard>
      <Activity items={ini.activity} />
    </aside>
  )
  const projectsSection = ps.length ? <ProjectTable projects={ps} /> : (
    <p className="ws-section-note">No projects yet. <button type="button" className="ws-learn" onClick={newProject}>Create a project</button></p>
  )

  const content = tab === 'updates' ? <UpdatesTab key={ini.id} kind="initiative" target={ini.id} record={ini} compose={compose} />
    : tab === 'projects' ? (
      <div className="ws-pissues-tab">
        {ps.length ? <ProjectTable projects={ps} /> : (
          <EmptyState illustration="projects" variant="feature" title="No projects in this initiative"
            text="Add the projects that work toward this goal to follow their health and progress together.">
            <Button kind="primary" onClick={newProject}>Create new project</Button>
          </EmptyState>
        )}
      </div>
    ) : (
      <div className="ws-pmain">
        <IconTile icon="initiative14" color={projectColor(ini)} colorId={ini.color} label="Choose icon" onColor={color => set({ color })} />
        <Editable className="ws-ptitle type-title" value={ini.name} label="Name" required placeholder="Initiative name" onChange={v => set({ name: v })} />
        <Editable className="ws-psub type-reading" value={ini.summary || ''} label="Summary" placeholder="Add a short summary…" onChange={v => set({ summary: v })} />
        {!shown && chips}
        {latest
          ? <div className="ws-pupdate"><LatestCard u={latest} onOpen={() => go('updates')} /></div>
          : <div className="ws-pupdate ws-firstupd"><button type="button" onClick={() => go('updates', 'update')}><Icon name="edit" />Write first initiative update</button></div>}
        <section className="ws-psec">
          <div className="ws-psec-head">
            <button type="button" className="ws-psec-title" aria-expanded={descOpen} onClick={() => setDescOpen(o => !o)}>Description<Icon name="caretDown" className={descOpen ? '' : 'wx-shut'} /></button>
          </div>
          {descOpen && <DescriptionEditor record={ini} onChange={changes => set(changes)} />}
        </section>
        <section className="ws-psec ws-iprojects">
          <div className="ws-psec-head">
            <span className="ws-psec-title wx-static">Projects</span>
            <IconButton icon="plus" size="sm" label="New project" onClick={newProject} />
          </div>
          {projectsSection}
        </section>
      </div>
    )

  return (
    <Panel className="ws-detail-panel" data-drawer={agentOpen || undefined} title={title} actions={actionsRight} toolbar={toolbar}>
      <div className={'ws-pdetail' + (shown ? '' : ' wx-full') + ' wx-' + tab}>
        {content}
        {shown && details}
      </div>
    </Panel>
  )
}
