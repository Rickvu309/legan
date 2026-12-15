import { useMemo, useState } from 'react'
import { Input, Avatar, Button, Checkbox, EmptyState, HealthBadge, Icon, IconButton, Tabs, Menu, openDialog, toast, usePopover, Panel } from '../../design-system'
import { navigate } from '../../lib/router.js'
import { getState, startFresh, update, useStore } from '../../lib/store.js'
import { actions } from '../../shell/actions.js'
import { AgentButton } from '../../shell/AgentButton.jsx'
import { MetaGap, Health, WsDialog, dv, firstName, projectOrTeam } from './common.jsx'
import { openNewProject } from './Projects.jsx'
import { openNewInitiative } from './Initiatives.jsx'

/* ---------- workspace switching ---------- */

const stash = {}

export function switchWorkspace(targetId) {
  const s = getState()
  const cur = s.session.workspace
  if (cur === targetId) return
  const { session, workspaces, ...rest } = s
  stash[cur] = rest
  const target = workspaces.find(w => w.id === targetId)
  if (stash[targetId]) update({ ...stash[targetId], session: { ...session, workspace: targetId } })
  else {
    const me = s.people.find(p => p.id === session.me)
    startFresh({ name: me?.name, workspace: target.name, email: me?.email })
    update(st => ({ people: [me], workspace: { ...st.workspace, id: targetId, name: target.name, initials: target.initials, slug: targetId }, session: { ...st.session, workspace: targetId } }))
  }
  toast(`Switched to ${target.name}`)
  navigate('/workspace')
}

function SwitchDialog({ close }) {
  const workspaces = useStore(s => s.workspaces)
  const cur = useStore(s => s.session.workspace)
  const people = useStore(s => s.people)
  const [q, setQ] = useState('')
  const [sel, setSel] = useState(cur)
  const note = w => {
    if (w.id === cur) return w.id === 'personal' ? <>Current workspace<MetaGap />Only you</> : <>Current workspace<MetaGap />Admin<MetaGap />{people.length} {people.length === 1 ? 'person' : 'people'}</>
    return w.id === 'minhcorp' ? <>Admin<MetaGap />{stash.minhcorp?.people.length ?? 4} people</> : 'Only you'
  }
  const list = workspaces.filter(w => w.name.toLowerCase().includes(q.toLowerCase()))
  const open = id => { close(); switchWorkspace(id) }
  return (
    <WsDialog title="Switch workspace" onClose={close} width={500} top={240}>
      <div className="ws-sw" onKeyDown={e => { if (e.key === 'Enter' && sel !== cur) { e.preventDefault(); open(sel) } }}>
        <label className="ws-sw-search"><Icon name="search16" /><Input bare autoFocus placeholder="Find a workspace" value={q} onChange={e => setQ(e.target.value)} aria-label="Find a workspace" /></label>
        <div className="ws-sw-list" role="listbox">
          {list.map(w => (
            <button key={w.id} role="option" aria-selected={sel === w.id} className={'ws-sw-row' + (sel === w.id ? ' selected' : '')} onClick={() => setSel(w.id)} onDoubleClick={() => w.id !== cur && open(w.id)}>
              <span className="ws-sw-av">{w.initials}</span>
              <span className="wx-t"><b>{w.name}</b><small>{note(w)}</small></span>
              {w.id === cur && <Icon name="checkSel" />}
            </button>
          ))}
          {!list.length && <div className="ws-nomatch">No workspace found.</div>}
        </div>
      </div>
      <div className="ws-dfoot wx-tall">
        <Button kind="ghost" onClick={close}>Cancel</Button>
        <Button kind={sel !== cur ? 'primary' : 'secondary'} className={sel === cur ? 'ws-btn-off' : ''} disabled={sel === cur} onClick={() => open(sel)}>Open workspace</Button>
      </div>
    </WsDialog>
  )
}
export const openSwitchWorkspace = () => openDialog(close => <SwitchDialog close={close} />)

function WorkspaceMenu({ popover }) {
  const ws = useStore(s => s.workspace)
  const me = useStore(s => s.people.find(p => p.id === s.session.me))
  const keys = t => <span className="ws-keys">{t}</span>
  const logOut = () => { update(s => ({ session: { ...s.session, signedIn: false } })); navigate('/login') }
  const items = [
    {
      header: (
        <div className="ws-menu-head">
          <span className="ws-menu-av">{ws.initials}</span>
          <div><b>{ws.name}</b><small>{me?.email}<MetaGap />{me?.role || 'Admin'}</small></div>
        </div>
      ),
    },
    { id: 'pref', label: 'Preferences', trail: keys('G then S'), onSelect: () => navigate('/settings/preferences') },
    { id: 'ws', label: 'Workspace settings', trail: keys('G then K'), onSelect: () => navigate('/settings/workspace') },
    { id: 'members', label: 'Invite and manage members', onSelect: () => navigate('/settings/members') },
    { separator: true },
    { id: 'switch', label: 'Switch workspace', trail: keys('O then W'), onSelect: openSwitchWorkspace },
    { id: 'out', label: 'Log out', onSelect: logOut },
  ]
  return <Menu anchor={popover.anchor} onClose={popover.close} items={items} width={248} className="ws-menu" />
}
export const workspaceMenu = popover => <WorkspaceMenu popover={popover} />

/* ---------- edit pins ---------- */

// Workspace home pins live in `pins`; Documents pins are the `pinned` flag on each document.
export function PinsDialog({ close, title = 'Edit pins', isPinned, toggle }) {
  const documents = useStore(s => s.documents).filter(d => !d.unlisted)
  const pins = useStore(s => s.pins)
  isPinned ||= d => pins.includes(d.id)
  toggle ||= d => update(s => ({ pins: s.pins.includes(d.id) ? s.pins.filter(x => x !== d.id) : [...s.pins, d.id] }))
  return (
    <WsDialog title={title} onClose={close} width={480} top={180}>
      <div className="ws-pins-list">
        {documents.map(d => (
          <label key={d.id} className="ws-pins-row">
            <Checkbox checked={isPinned(d)} onChange={() => toggle(d)} label={d.title} />
            <Icon name="docRow" /><span>{d.title}</span>
          </label>
        ))}
        {!documents.length && <div className="ws-nomatch">No documents to pin yet.</div>}
      </div>
      <div className="ws-dfoot"><Button kind="primary" onClick={close}>Done</Button></div>
    </WsDialog>
  )
}

/* ---------- home ---------- */

const TEAM_ICON = { fin: 'finance', mkt: 'teamMarketing', cl: 'teamClient' }

export function PinCard({ doc }) {
  const teams = useStore(s => s.teams)
  const projects = useStore(s => s.projects)
  const people = useStore(s => s.people)
  const team = teams.find(t => t.id === (doc.team || projects.find(p => p.id === doc.project)?.team))
  const owner = people.find(p => p.id === doc.owner)
  return (
    <a className="ws-pin" href={'#/document/' + doc.id}>
      <Icon name="docRow" />
      <b>{doc.title}</b>
      <span>{team && <Icon name={TEAM_ICON[team.id] || team.icon} />}{team?.name}{team && <MetaGap />}Updated {doc.updated} by {firstName(owner)}</span>
    </a>
  )
}

export function WorkspaceHome() {
  const ws = useStore(s => s.workspace)
  const people = useStore(s => s.people)
  const teams = useStore(s => s.teams)
  const projects = useStore(s => s.projects)
  const documents = useStore(s => s.documents)
  const updates = useStore(s => s.updates)
  const pins = useStore(s => s.pins)
  const [tab, setTab] = useState('overview')
  const add = usePopover()
  const wsMore = usePopover()

  const pinned = pins.map(id => documents.find(d => d.id === id)).filter(Boolean)
  const feed = useMemo(() => {
    const seen = new Set(), out = []
    for (const u of updates) {
      if (u.kind !== 'project' || seen.has(u.target)) continue
      const p = projects.find(x => x.id === u.target)
      if (!p) continue
      seen.add(u.target)
      out.push({ u, p })
    }
    return out.sort((a, b) => dv(b.u.date) - dv(a.u.date)).slice(0, 5)
  }, [updates, projects])

  const empty = documents.length === 0
  const description = ws.description || ''
  const addItems = [
    { id: 'doc', label: 'New document', icon: 'docRow', onSelect: () => navigate('/document/new') },
    { id: 'project', label: 'New project', icon: 'project', onSelect: () => openNewProject() },
    { id: 'init', label: 'New initiative', icon: 'initiatives', onSelect: () => openNewInitiative() },
    { id: 'issue', label: 'New issue', icon: 'issues', onSelect: () => actions.newIssue?.() },
  ]
  const wsItems = [
    { id: 's', label: 'Workspace settings', onSelect: () => navigate('/settings/workspace') },
    { id: 'm', label: 'Invite and manage members', onSelect: () => navigate('/settings/members') },
    { id: 'sw', label: 'Switch workspace', onSelect: openSwitchWorkspace },
  ]

  const title = (
    <>
      <span className="ws-tile sm">{ws.initials}</span>{ws.name}
      <IconButton ref={wsMore.ref} icon="more" label="Workspace options" size="sm" pressed={wsMore.open} onClick={wsMore.toggle} />
      {wsMore.open && <Menu anchor={wsMore.anchor} onClose={wsMore.close} items={wsItems} width={220} />}
    </>
  )
  const right = <IconButton icon="detailsTop" label="Workspace settings" onClick={() => navigate('/settings/workspace')} />
  const toolbar = (
    <>
      <Tabs tabs={[{ id: 'overview', label: 'Overview' }, { id: 'documents', label: 'Documents' }]} value={tab} onChange={setTab} />
      <div className="panel-tool-group">
        <Button ref={add.ref} kind="secondary" icon="plus" onClick={add.toggle} aria-expanded={add.open}>Add</Button>
        {add.open && <Menu anchor={add.anchor} onClose={add.close} items={addItems} width={200} align="end" />}
        <AgentButton onOpen={() => actions.askLegan?.(`Summarize ${ws.name}`)} />
      </div>
    </>
  )

  return (
    <Panel className="ws-home-panel" title={title} actions={right} toolbar={toolbar}>
      {tab === 'documents' ? (
        <div className="ws-home">
          <h2 className="ws-h2">Documents</h2>
          <div className="ws-wsdocs">
            {documents.map(d => (
              <a key={d.id} className="ws-wsdoc" href={'#/document/' + d.id}>
                <Icon name="docRow" /><b>{d.title}</b><span>{projectOrTeam(d, projects, teams)}</span><span>Updated {d.updated}</span>
              </a>
            ))}
            {!documents.length && <div className="ws-nomatch">No documents yet.</div>}
          </div>
        </div>
      ) : (
        <div className="ws-home">
          <span className="ws-tile">{ws.initials}</span>
          <h1 className="ws-home-title">{ws.name}</h1>
          <Input bare className="ws-home-desc" value={description} placeholder="Add a description…" aria-label="Description" onChange={e => update(s => ({ workspace: { ...s.workspace, description: e.target.value } }))} />
          <div className="ws-home-people">
            <span className="wx-stack">{people.slice(0, 4).map((p, i) => <span key={p.id} style={{ marginLeft: i ? -3 : 0 }}><Avatar person={p} size={18} /></span>)}</span>
            <span>{people.length === 1 ? '1 member' : <>{people.length} people<MetaGap />{teams.length} {teams.length === 1 ? 'team' : 'teams'}<MetaGap />Legan</>}</span>
          </div>
          {empty ? (
            <div className="ws-import">
              <EmptyState icon="documents" title="Import your existing documents" text="Legan brings over documents from the tools you already use.">
                <Button kind="primary" onClick={() => (actions.askLegan ? actions.askLegan('Import my existing documents') : navigate('/settings/import'))}>Import with Legan</Button>
                <Button kind="secondary" onClick={() => navigate('/document/new')}>Create document</Button>
              </EmptyState>
            </div>
          ) : (
            <>
              <div className="ws-sechead"><h2 className="ws-h2">Pinned</h2><button onClick={() => openDialog(close => <PinsDialog close={close} />)}>Edit pins</button></div>
              <div className="ws-pins">
                {pinned.map(d => <PinCard key={d.id} doc={d} />)}
                {!pinned.length && <div className="ws-nomatch wx-wide">Nothing pinned. Choose Edit pins to add documents.</div>}
              </div>
              <div className="ws-sechead"><h2 className="ws-h2">Project updates</h2><a href="#/projects">All projects</a></div>
              <div className="ws-feed">
                {feed.map(({ u, p }) => (
                  <a key={u.id} className="ws-feed-row" href={'#/project/' + p.id}>
                    <b>{p.name}</b><span className="wx-h"><HealthBadge state={u.health} /></span>
                    <span className="wx-a"><Avatar id={u.who} size={18} />{people.find(x => x.id === u.who)?.name}</span><span className="wx-d">{u.date}</span>
                    <span className="wx-s">{u.summary}</span>
                  </a>
                ))}
                {!feed.length && <div className="ws-nomatch wx-wide">No project updates yet.</div>}
              </div>
            </>
          )}
        </div>
      )}
    </Panel>
  )
}
