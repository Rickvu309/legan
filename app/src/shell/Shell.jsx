import { useMemo, useState } from 'react'
import { Collapse, Sidebar, Icon, IconButton, WorkspaceAvatar, LeganLogo, Tooltip, Menu, usePopover, useHotkey } from '../design-system'
import { navigate, useRoute } from '../lib/router.js'
import { useStore, update } from '../lib/store.js'
import { actions } from './actions.js'
import './shell.css'

const RAIL = [
  { id: 'home', icon: 'railHome', label: 'Home', to: '/issues', keys: 'G H' },
  { id: 'inbox', icon: 'railInbox', label: 'Inbox', to: '/inbox', keys: 'G I' },
  { id: 'workbench', icon: 'railWorkbench', label: 'Work', to: '/workbench', keys: 'G W' },
  { id: 'reviews', icon: 'railReviews', label: 'Reviews', to: '/reviews', keys: 'G R' },
  { id: 'search', icon: 'railSearch', label: 'Search', to: '/search', keys: '/' },
]

export function Rail({ area }) {
  const ws = useStore(s => s.workspace)
  const pendingReviews = useStore(s => s.reviewsPending ?? 0)
  const unread = useStore(s => s.inboxUnread ?? 0)
  useHotkey('g h', () => navigate('/issues'))
  useHotkey('g i', () => navigate('/inbox'))
  useHotkey('g w', () => navigate('/workbench'))
  useHotkey('g r', () => navigate('/reviews'))
  useHotkey('/', () => navigate('/search'))
  const wsMenu = usePopover()
  return (
    <nav className="rail" aria-label="Main">
      <Tooltip label={ws.name} side="right">
        <button ref={wsMenu.ref} className="rail-ws" aria-label="Workspace menu" aria-expanded={wsMenu.open} onClick={wsMenu.toggle}>{ws.initials}</button>
      </Tooltip>
      {wsMenu.open && actions.workspaceMenu?.(wsMenu)}
      {RAIL.map(r => (
        <Tooltip key={r.id} label={r.label} keys={r.keys} side="right">
          <a href={'#' + r.to} className="rail-item" aria-label={r.label} aria-current={area === r.id ? 'page' : undefined}>
            <Icon name={r.icon} />
            {r.id === 'reviews' && pendingReviews > 0 && <span className="badge-dot" />}
            {r.id === 'inbox' && unread > 0 && <span className="badge-dot" />}
          </a>
        </Tooltip>
      ))}
      <div className="rail-bottom">
        <Tooltip label="Settings" keys="G S" side="right"><a href="#/settings" className="rail-item" aria-label="Settings" aria-current={area === 'settings' ? 'page' : undefined}><Icon name="railSettings" /></a></Tooltip>
        <Tooltip label="Legan agent" side="right"><a href="#/agent" className="rail-item" aria-label="Legan agent" aria-current={area === 'agent' ? 'page' : undefined}><LeganLogo size={18} /></a></Tooltip>
      </div>
    </nav>
  )
}

function NavItem({ to, icon, children, current, is }) {
  return <a href={'#' + to} className="nav-item" aria-current={(current ?? is(to)) ? 'page' : undefined}><Icon name={icon} />{children}</a>
}

// The Home sidebar (rail destination "Home").
export function HomeSidebar() {
  const { path } = useRoute()
  const teams = useStore(s => s.teams)
  const [open, setOpen] = useState({ workspace: true, teams: true })
  const [teamOpen, setTeamOpen] = useState({})
  const more = usePopover()
  const menu = usePopover()
  const is = p => path === p || path.startsWith(p + '/') || (p === '/documents' && path.startsWith('/document/'))
  const pinned = teams.filter(t => t.pinned && t.joined).sort((a, b) => a.name.localeCompare(b.name))
  // Sidebar layout (hidden items and folders) is edited from the "···" menu and "Customize sidebar".
  const side = useStore(s => s.sidebar) || { hidden: [], folders: [] }
  const [folderOpen, setFolderOpen] = useState({})
  const NAV = { documents: ['/documents', 'documents', 'Documents'], home: ['/workspace', 'home', 'Home'], initiatives: ['/initiatives', 'initiatives', 'Initiatives'], projects: ['/projects', 'projects', 'Projects'], views: ['/views', 'views', 'Views'], automations: ['/automations', 'automations', 'Automations'] }
  const inFolder = new Set(side.folders.flatMap(f => f.items))
  const nav = k => (side.hidden.includes(k) || inFolder.has(k)) ? null : <NavItem is={is} key={k} to={NAV[k][0]} icon={NAV[k][1]}>{NAV[k][2]}</NavItem>
  return (
    <Sidebar id="home" label="Home">
      <div className="side-head">
        <span className="side-title">Home</span>
        <IconButton ref={menu.ref} icon="more" label="Home options" pressed={menu.open} onClick={menu.toggle} />
        <IconButton icon="compose" label="New issue" keys="C" kind="tinted" onClick={() => actions.newIssue?.()} />
      </div>
      {menu.open && actions.homeMenu?.(menu)}
      <NavItem is={is} to="/issues" icon="issues" current={path === '/issues' || path === '/'}>Issues</NavItem>
      {nav('documents')}

      <button className="side-section" onClick={() => setOpen(o => ({ ...o, workspace: !o.workspace }))} aria-expanded={open.workspace}>
        Workspace <Icon name="caretDown" className={'chev' + (open.workspace ? '' : ' shut')} />
      </button>
      <Collapse open={open.workspace}>
        {['home', 'initiatives', 'projects', 'views', 'automations'].map(nav)}
        {(is('/members') || is('/person') || is('/invitation')) && <NavItem is={is} to="/members" icon="people">Members</NavItem>}
        {is('/teams') && <NavItem is={is} to="/teams" icon="teamClient">Teams</NavItem>}
        <button ref={more.ref} className="nav-item" aria-pressed={more.open} onClick={more.toggle} style={more.open ? { background: 'var(--current)' } : undefined}>
          <Icon name="more" />More
        </button>
        {more.open && actions.moreMenu?.(more)}
      </Collapse>

      {side.folders.map(f => (
        <div key={f.id}>
          <button className="side-section" onClick={() => setFolderOpen(o => ({ ...o, [f.id]: o[f.id] === false }))} aria-expanded={folderOpen[f.id] !== false}>
            {f.name} <Icon name="caretDown" className={'chev' + (folderOpen[f.id] === false ? ' shut' : '')} />
          </button>
          <Collapse open={folderOpen[f.id] !== false}>{f.items.filter(k => NAV[k] && !side.hidden.includes(k)).map(k => <NavItem is={is} key={k} to={NAV[k][0]} icon={NAV[k][1]}>{NAV[k][2]}</NavItem>)}</Collapse>
        </div>
      ))}

      <button className="side-section" onClick={() => setOpen(o => ({ ...o, teams: !o.teams }))} aria-expanded={open.teams}>
        Your teams <Icon name="caretDown" className={'chev' + (open.teams ? '' : ' shut')} />
      </button>
      <Collapse open={open.teams}>{pinned.map(t => (
        <div key={t.id}>
          <a href={'#/team/' + t.id} className="nav-item" aria-current={is('/team/' + t.id) || (t.key && path.startsWith(`/issue/${t.key}-`)) ? 'page' : undefined}
            onClick={e => { if (is('/team/' + t.id)) { e.preventDefault(); setTeamOpen(o => ({ ...o, [t.id]: !o[t.id] })) } }}>
            <Icon name={t.icon} />{t.name}
            <span role="button" aria-label={(teamOpen[t.id] ? 'Collapse ' : 'Expand ') + t.name} className="nav-twisty"
              onClick={e => { e.preventDefault(); e.stopPropagation(); setTeamOpen(o => ({ ...o, [t.id]: !o[t.id] })) }}>
              <Icon name="caretDown" className={'chev' + (teamOpen[t.id] ? '' : ' shut')} />
            </span>
          </a>
          <Collapse open={!!teamOpen[t.id]}>
            <div style={{ paddingLeft: 18 }}>
              <a href={`#/team/${t.id}`} className="nav-item" aria-current={path === `/team/${t.id}` ? 'page' : undefined}><Icon name="home" />Home</a>
              <a href={`#/team/${t.id}/issues`} className="nav-item" aria-current={is(`/team/${t.id}/issues`) ? 'page' : undefined}><Icon name="issues" />Issues</a>
              <a href={`#/team/${t.id}/projects`} className="nav-item" aria-current={is(`/team/${t.id}/projects`) ? 'page' : undefined}><Icon name="projects" />Projects</a>
              <a href={`#/team/${t.id}/documents`} className="nav-item" aria-current={is(`/team/${t.id}/documents`) ? 'page' : undefined}><Icon name="documents" />Documents</a>
            </div>
          </Collapse>
        </div>
      ))}</Collapse>
    </Sidebar>
  )
}
