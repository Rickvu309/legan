import { useState } from 'react'
import { Collapse, Sidebar, Icon, IconButton, Frame, LeganLogo, Text, usePopover, useHotkey } from '../design-system'
import { navigate, useRoute } from '../lib/router.js'
import { useNavigationLabel } from '../lib/presentation.js'
import { useStore } from '../lib/store.js'
import './home.css'
import { actions } from './actions.js'
import { featurePages, sidebarItems } from './sidebarItems.js'

const RAIL = [
  { id: 'home', icon: 'railHome', label: 'Home', to: '/workspace', keys: 'G H' },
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
  useHotkey('g h', () => navigate('/workspace'))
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

function NavItem({ to, icon, children, current, is, name }) {
  return <a href={'#' + to} className="nav-item" aria-label={name} aria-current={(current ?? is(to)) ? 'page' : undefined}><Icon name={icon} />{children}</a>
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
// page: the src/pages folder of the current route. A feature page's other routes, like a task, light up its item.
export function HomeSidebar({ page }) {
  const label = useNavigationLabel()
  const { path, query } = useRoute()
  const teams = useStore(s => s.teams)
  // A new workspace leads with the section it was made for (the store's sidebarLead). Workspace and Your teams
  // then start closed, unless the current page is in them.
  const lead = useStore(s => s.sidebarLead)
  const [open, setOpen] = useState({})
  const [teamOpen, setTeamOpen] = useState({})
  const addTeam = usePopover()
  const more = usePopover()
  const menu = usePopover()
  const onFeature = featurePages.some(page => page.to === path)
  const section = { project: '/projects', initiative: '/initiatives', document: '/documents', library: '/documents',
    view: '/views', automation: '/automations', person: '/members', invitation: '/members' }[path.split('/')[1]]
  const owner = featurePages.find(feature => feature.key === page)?.to
  const is = p => path === p || p === owner || (!onFeature && (path.startsWith(p + '/') || p === section))
  const pinned = teams.filter(t => t.pinned && t.joined && !t.archived).sort((a, b) => a.name.localeCompare(b.name))
  // Sidebar layout (hidden items and folders) is edited from the "More" menu and "Customize sidebar".
  const features = useStore(s => s.settings.features)
  const items = sidebarItems(features)
  const workspaceItems = items.filter(item => item.key !== 'documents' && !item.section)
  const sections = [...new Set(items.map(item => item.section).filter(Boolean))]
  const side = useStore(s => s.sidebar) || { hidden: [], folders: [] }
  const [folderOpen, setFolderOpen] = useState({})
  const visible = new Map(items.filter(item => !side.hidden.includes(item.key)).map(item => [item.key, item]))
  const folders = side.folders.filter(f => f.items.some(key => visible.has(key)))
  const inFolder = new Set(folders.flatMap(f => f.items))
  const link = key => {
    const item = visible.get(key)
    if (!item) return null
    return (
      <NavItem is={is} key={key} to={item.to} icon={item.icon}>
        <Text tone="inherit" truncate title={label(item.label)}>{label(item.label)}</Text>
      </NavItem>
    )
  }
  const nav = key => inFolder.has(key) ? null : link(key)
  const inWorkspace = path === '/issues' || [...visible.values()].some(item => !item.section && is(item.to))
    || ['/members', '/person', '/invitation', '/teams'].some(is)
  const inTeams = pinned.some(t => is('/team/' + t.id) || (t.key && path.startsWith('/issue/' + t.key + '-')))
  const workspaceOpen = open.workspace ?? (!lead || inWorkspace)
  const teamsOpen = open.teams ?? (!lead || inTeams)
  const issuesAndDocuments = <>
    <NavItem is={is} to="/issues" icon="issues" current={path === '/issues' || path === '/'}>{label('Issues')}</NavItem>
    {nav('documents')}
  </>
  const featureSection = name => {
    const links = items.filter(item => item.section === name).map(item => nav(item.key)).filter(Boolean)
    const shut = open[name] === false
    const Top = actions.sectionTop[name]
    return links.length > 0 && <div key={name} className={name === lead ? 'home-lead' : undefined}>
      <button className="side-section" onClick={() => setOpen(o => ({ ...o, [name]: shut }))} aria-expanded={!shut}>
        {label(name)} <Icon name="caretDown" className={'chev' + (shut ? ' shut' : '')} />
      </button>
      <Collapse open={!shut}>{Top && <Top />}{links}</Collapse>
    </div>
  }
  return (
    <Sidebar id="home" label={label('Home')}>
      <div className="side-head">
        <span className="side-title">{label('Home')}</span>
        <IconButton ref={menu.ref} icon="more" label={label('Home options')} aria-haspopup="menu" aria-expanded={menu.open} onClick={menu.toggle} />
        <IconButton icon="compose" label={label('New issue')} keys="C" kind="tinted" onClick={() => actions.newIssue?.()} />
      </div>
      {menu.open && actions.homeMenu?.(menu)}
      {lead && sections.includes(lead) && featureSection(lead)}
      {!lead && issuesAndDocuments}

      <button className="side-section" onClick={() => setOpen(o => ({ ...o, workspace: !workspaceOpen }))} aria-expanded={workspaceOpen}>
        {label('Workspace')} <Icon name="caretDown" className={'chev' + (workspaceOpen ? '' : ' shut')} />
      </button>
      <Collapse open={workspaceOpen}>
        {lead && issuesAndDocuments}
        {workspaceItems.map(item => nav(item.key))}
        {(is('/members') || is('/person') || is('/invitation')) && <NavItem is={is} to="/members" icon="people">{label('Members')}</NavItem>}
        {is('/teams') && <NavItem is={is} to="/teams" icon="teamClient">{label('Teams')}</NavItem>}
        <button ref={more.ref} className="nav-item" aria-haspopup="menu" aria-expanded={more.open} onClick={more.toggle}
          aria-current={items.some(i => side.hidden.includes(i.key) && is(i.to)) ? 'page' : undefined}>
          <Icon name="more" />{label('More')}
        </button>
        {more.open && actions.moreMenu?.(more)}
      </Collapse>

      {sections.filter(name => name !== lead).map(featureSection)}

      <Favorites />
      {folders.map(f => (
        <div key={f.id}>
          <button className="side-section" onClick={() => setFolderOpen(o => ({ ...o, [f.id]: o[f.id] === false }))} aria-expanded={folderOpen[f.id] !== false}>
            {f.name} <Icon name="caretDown" className={'chev' + (folderOpen[f.id] === false ? ' shut' : '')} />
          </button>
          <Collapse open={folderOpen[f.id] !== false}>{f.items.map(link)}</Collapse>
        </div>
      ))}

      <div className="home-teams-heading">
        <button type="button" className="side-section" onClick={() => setOpen(o => ({ ...o, teams: !teamsOpen }))} aria-expanded={teamsOpen}>
          {label('Your teams')} <Icon name="caretDown" className={'chev' + (teamsOpen ? '' : ' shut')} />
        </button>
        <IconButton ref={addTeam.ref} icon="plus" size="sm" label={label('Add team')} aria-haspopup="menu" aria-expanded={addTeam.open} onClick={addTeam.toggle} />
        {addTeam.open && actions.teamMenu(addTeam)}
      </div>
      <Collapse open={teamsOpen}>{pinned.map(t => {
        const base = '/team/' + t.id
        const issue = t.key && path.startsWith('/issue/' + t.key + '-')
        const active = is(base) || !!issue
        const expanded = teamOpen[t.id] ?? active
        const docs = path === base + '/documents' || (path === base && query.tab === 'documents')
        const named = text => t.name + ' ' + label(text)
        return <div key={t.id}>
          <div className="home-team">
            <NavItem to={base} icon={t.icon} current={!expanded && active}>
              <Text tone="inherit" truncate title={t.name}>{t.name}</Text>
            </NavItem>
            <button type="button" className="nav-twisty" aria-label={label(expanded ? 'Collapse' : 'Expand') + ' ' + t.name}
              aria-expanded={expanded} onClick={() => setTeamOpen(o => ({ ...o, [t.id]: !expanded }))}>
              <Icon name="caretDown" className={'chev' + (expanded ? '' : ' shut')} />
            </button>
          </div>
          <Collapse open={expanded}>
            <div className="home-team-pages">
              <NavItem to={base} name={named('Home')} icon="home" current={path === base && !docs}>{label('Home')}</NavItem>
              <NavItem to={base + '/issues'} name={named('Issues')} icon="issues" current={is(base + '/issues') || !!issue}>{label('Issues')}</NavItem>
              <NavItem to={base + '/projects'} name={named('Projects')} icon="projects" is={is}>{label('Projects')}</NavItem>
              <NavItem to={base + '/documents'} name={named('Documents')} icon="documents" current={docs}>{label('Documents')}</NavItem>
            </div>
          </Collapse>
        </div>
      })}
      {!pinned.length && <NavItem to="/teams" icon="teamClient" current={false}>{label('Browse teams')}</NavItem>}
      </Collapse>
    </Sidebar>
  )
}
