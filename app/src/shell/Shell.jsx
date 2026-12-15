import { useState } from 'react'
import { Collapse, Sidebar, Icon, IconButton, Frame, LeganLogo, Text, usePopover, useHotkey } from '../design-system'
import { navigate, useRoute } from '../lib/router.js'
import { useNavigationLabel } from '../lib/presentation.js'
import { useStore } from '../lib/store.js'
import './home.css'
import { actions } from './actions.js'
import { featurePages, SIDEBAR_ITEMS } from './sidebarItems.js'

const workspaceItems = SIDEBAR_ITEMS.filter(item => item.key !== 'documents')
const itemsByKey = new Map(SIDEBAR_ITEMS.map(item => [item.key, item]))

const RAIL = [
  { id: 'home', icon: 'railHome', label: 'Home', to: '/issues', keys: 'G H' },
  { id: 'inbox', icon: 'railInbox', label: 'Inbox', to: '/inbox', keys: 'G I' },
  { id: 'workbench', icon: 'railWorkbench', label: 'Work', to: '/workbench', keys: 'G W' },
  { id: 'reviews', icon: 'railReviews', label: 'Reviews', to: '/reviews', keys: 'G R' },
  { id: 'search', icon: 'railSearch', label: 'Search', to: '/search', keys: '/' },
]

export function WorkspaceFrame({ area, children, sidebar }) {
  const label = useNavigationLabel()
  const ws = useStore(s => s.workspace)
  const showWork = useStore(s => s.settings.features?.work?.enabled !== false)
  const pendingReviews = useStore(s => s.reviewsPending ?? 0)
  const unread = useStore(s => s.inboxUnread ?? 0)
  useHotkey('g h', () => navigate('/issues'))
  useHotkey('g i', () => navigate('/inbox'))
  useHotkey('g w', () => navigate('/workbench'))
  useHotkey('g r', () => navigate('/reviews'))
  useHotkey('/', () => navigate('/search'))
  const wsMenu = usePopover()
  const navigation = {
    current: area,
    workspace: { ...ws, ref: wsMenu.ref, expanded: wsMenu.open, onClick: wsMenu.toggle },
    items: RAIL.filter(item => item.id !== 'workbench' || showWork).map(item => ({
      ...item, label: label(item.label), href: '#' + item.to,
      unread: (item.id === 'inbox' && unread > 0) || (item.id === 'reviews' && pendingReviews > 0),
    })),
    footer: [
      { id: 'settings', label: label('Settings'), icon: 'railSettings', keys: 'G S', href: '#/settings/preferences' },
      { id: 'agent', label: label('Legan agent'), glyph: <LeganLogo size={18} />, href: '#/agent' },
    ],
  }
  return (
    <Frame navigation={navigation} sidebar={sidebar}>
      {wsMenu.open && actions.workspaceMenu?.(wsMenu)}
      {children}
    </Frame>
  )
}

function NavItem({ to, icon, children, current, is }) {
  return <a href={'#' + to} className="nav-item" aria-current={(current ?? is(to)) ? 'page' : undefined}><Icon name={icon} />{children}</a>
}

function Favorites() {
  const label = useNavigationLabel()
  const { favorites, issues, teams, documents, projects, initiatives, orgViews, savedViews, automations, agentStarred } = useStore()
  const [open, setOpen] = useState(true)
  const entries = []
  if (agentStarred) entries.push(['agent', 'bot', 'Legan'])
  for (const fav of favorites) {
    if (fav.kind === 'issue') {
      const issue = issues.find(i => i.id === fav.id)
      if (issue) entries.push(['issue/' + issue.id, 'issue', issue.title])
    } else if (fav.kind === 'team-issues') {
      const team = teams.find(t => t.id === fav.id && !t.archived)
      if (team) entries.push(['team/' + team.id + '/issues', team.icon, team.name + ' issues'])
    }
  }
  for (const [records, route, icon] of [
    [documents, 'document', 'docRow'], [projects, 'project', 'project'], [initiatives, 'initiative', 'initiatives'],
    [[...savedViews, ...orgViews], 'view', 'views'], [automations, 'automation', 'automations'],
  ]) {
    for (const record of records) {
      if (record.starred || record.favorite) entries.push([route + '/' + record.id, icon, record.title || record.name])
    }
  }
  if (!entries.length) return null
  return <>
    <button type="button" className="side-section" onClick={() => setOpen(!open)} aria-expanded={open}>
      {label('Favorites')} <Icon name="caretDown" className={'chev' + (open ? '' : ' shut')} />
    </button>
    <Collapse open={open}>
      {entries.map(([path, icon, label]) => (
        <a key={path} className="nav-item" href={'#/' + path}><Icon name={icon} /><Text tone="inherit" truncate title={label}>{label}</Text></a>
      ))}
    </Collapse>
  </>
}

// The Home sidebar (rail destination "Home").
export function HomeSidebar() {
  const label = useNavigationLabel()
  const { path } = useRoute()
  const teams = useStore(s => s.teams)
  const [open, setOpen] = useState({ workspace: true, teams: true })
  const [teamOpen, setTeamOpen] = useState({})
  const more = usePopover()
  const menu = usePopover()
  const onFeature = featurePages.some(page => page.to === path)
  const section = { project: '/projects', initiative: '/initiatives', document: '/documents', library: '/documents',
    view: '/views', automation: '/automations', person: '/members', invitation: '/members' }[path.split('/')[1]]
  const is = p => path === p || (!onFeature && (path.startsWith(p + '/') || p === section))
  const pinned = teams.filter(t => t.pinned && t.joined).sort((a, b) => a.name.localeCompare(b.name))
  // Sidebar layout (hidden items and folders) is edited from the "More" menu and "Customize sidebar".
  const showInitiatives = useStore(s => s.settings.features?.initiatives?.enabled !== false)
  const side = useStore(s => s.sidebar) || { hidden: [], folders: [] }
  const [folderOpen, setFolderOpen] = useState({})
  const inFolder = new Set(side.folders.flatMap(f => f.items))
  const link = key => {
    const item = itemsByKey.get(key)
    if (!item || side.hidden.includes(key) || (key === 'initiatives' && !showInitiatives)) return null
    return (
      <NavItem is={is} key={key} to={item.to} icon={item.icon}>
        <Text tone="inherit" truncate title={label(item.label)}>{label(item.label)}</Text>
      </NavItem>
    )
  }
  const nav = key => inFolder.has(key) ? null : link(key)
  return (
    <Sidebar id="home" label={label('Home')}>
      <div className="side-head">
        <span className="side-title">{label('Home')}</span>
        <IconButton ref={menu.ref} icon="more" label={label('Home options')} pressed={menu.open} onClick={menu.toggle} />
        <IconButton icon="compose" label={label('New issue')} keys="C" kind="tinted" onClick={() => actions.newIssue?.()} />
      </div>
      {menu.open && actions.homeMenu?.(menu)}
      <NavItem is={is} to="/issues" icon="issues" current={path === '/issues' || path === '/'}>{label('Issues')}</NavItem>
      {nav('documents')}
      <Favorites />

      <button className="side-section" onClick={() => setOpen(o => ({ ...o, workspace: !o.workspace }))} aria-expanded={open.workspace}>
        {label('Workspace')} <Icon name="caretDown" className={'chev' + (open.workspace ? '' : ' shut')} />
      </button>
      <Collapse open={open.workspace}>
        {workspaceItems.map(item => nav(item.key))}
        {(is('/members') || is('/person') || is('/invitation')) && <NavItem is={is} to="/members" icon="people">{label('Members')}</NavItem>}
        {is('/teams') && <NavItem is={is} to="/teams" icon="teamClient">{label('Teams')}</NavItem>}
        <button ref={more.ref} className="nav-item" aria-pressed={more.open} onClick={more.toggle} style={more.open ? { background: 'var(--current)' } : undefined}>
          <Icon name="more" />{label('More')}
        </button>
        {more.open && actions.moreMenu?.(more)}
      </Collapse>

      {side.folders.map(f => (
        <div key={f.id}>
          <button className="side-section" onClick={() => setFolderOpen(o => ({ ...o, [f.id]: o[f.id] === false }))} aria-expanded={folderOpen[f.id] !== false}>
            {f.name} <Icon name="caretDown" className={'chev' + (folderOpen[f.id] === false ? ' shut' : '')} />
          </button>
          <Collapse open={folderOpen[f.id] !== false}>{f.items.map(link)}</Collapse>
        </div>
      ))}

      <button className="side-section" onClick={() => setOpen(o => ({ ...o, teams: !o.teams }))} aria-expanded={open.teams}>
        {label('Your teams')} <Icon name="caretDown" className={'chev' + (open.teams ? '' : ' shut')} />
      </button>
      <Collapse open={open.teams}>{pinned.map(t => {
        const base = '/team/' + t.id
        const expanded = !!teamOpen[t.id]
        const issue = t.key && path.startsWith('/issue/' + t.key + '-')
        return <div key={t.id}>
          <div className="home-team">
            <NavItem to={base} icon={t.icon} current={!expanded && (is(base) || !!issue)}>
              <Text tone="inherit" truncate title={t.name}>{t.name}</Text>
            </NavItem>
            <button type="button" className="nav-twisty" aria-label={label(expanded ? 'Collapse' : 'Expand') + ' ' + t.name}
              aria-expanded={expanded} onClick={() => setTeamOpen(o => ({ ...o, [t.id]: !expanded }))}>
              <Icon name="caretDown" className={'chev' + (expanded ? '' : ' shut')} />
            </button>
          </div>
          <Collapse open={expanded}>
            <div className="home-team-pages">
              <NavItem to={base} icon="home" current={path === base}>{label('Home')}</NavItem>
              <NavItem to={base + '/issues'} icon="issues" current={is(base + '/issues') || !!issue}>{label('Issues')}</NavItem>
              <NavItem to={base + '/projects'} icon="projects" is={is}>{label('Projects')}</NavItem>
              <NavItem to={base + '/documents'} icon="documents" is={is}>{label('Documents')}</NavItem>
            </div>
          </Collapse>
        </div>
      })}</Collapse>
    </Sidebar>
  )
}
