import { memo, useCallback, useMemo, useState } from 'react'
import type { CSSProperties, ComponentProps, ReactNode, Ref } from 'react'
import { Button, Collapse, Sidebar, SidebarItem, SidebarSection, Icon, IconButton, Frame, Kbd, LeganLogo, Menu, Text, Tooltip, usePopover, useHotkey } from '../design-system/index.ts'
import { available } from '../lib/available.ts'
import { hrefTo, navigate, useRoute } from '../lib/router.ts'
import { useNavigationLabel } from '../lib/presentation.ts'
import { useStore } from '../lib/store.ts'
import type { AppState } from '../lib/store.ts'
import type { Team } from '../../../shared/index.ts'
import './home.css'
import { actions } from './actions.ts'
import { HelpMenu } from './HelpMenu.tsx'
import { SIDEBAR_ITEMS, sidebarItems } from './sidebarItems.ts'
import { SIDEBARS } from './home.ts'
import { TRIAGE, triageCounts } from '../lib/triage.ts'
import { hiddenPath } from '../lib/available.ts'

type TeamStyle = CSSProperties & { '--team': string }

type FrameProps = ComponentProps<typeof Frame>

type MenuAnchor = ComponentProps<typeof Menu>['anchor']

type Favorite = [path: string, icon: string, label: string, color?: string]

type Starrable = { id: string; starred?: boolean; favorite?: boolean; title?: string; name?: string }

type FavoriteSources = Pick<AppState, 'favorites' | 'issues' | 'teams' | 'documents' | 'projects' | 'initiatives' | 'agentStarred'> & Partial<Pick<AppState, 'orgViews' | 'savedViews' | 'automations'>>

type NavItemProps = {
  to: string
  icon: string
  size?: number
  children: string
  count?: number
  current?: boolean
  is?: (path: string) => boolean
  name?: string
  tip?: string
  keys?: string | undefined
  end?: ReactNode
}

const teamStyle = (color: string | undefined): TeamStyle | undefined => color ? { '--team': color } : undefined

const RAIL = [
  { id: 'home', icon: 'railHome', label: 'Home', to: '/workspace', keys: 'G H' },
  { id: 'inbox', icon: 'railInbox', label: 'Inbox', to: '/inbox', keys: 'G I' },
  { id: 'work', icon: 'railWork', label: 'Work', to: '/work', keys: 'G W' },
  { id: 'reviews', icon: 'railReviews', label: 'Reviews', to: '/reviews', keys: 'G R' },
  { id: 'search', icon: 'railSearch', label: 'Search', to: '/search', keys: '/' },
]

export function WorkspaceFrame({ area, children, sidebar }: { area?: string; children?: ReactNode; sidebar?: ReactNode }) {
  const label = useNavigationLabel()
  const { path, query } = useRoute()
  const office = path === '/work' && officeHome(query)
  const ws = useStore(s => s.workspace)
  const showWork = useStore(s => s.settings.features?.work?.enabled !== false)
  const pendingReviews = useStore(s => s.reviewsPending ?? 0)
  const unread = useStore(s => s.inboxUnread ?? 0)
  const rail = RAIL.filter(item => (item.id !== 'work' || showWork) && !hiddenPath(item.to))
  useHotkey('g h', () => navigate('/workspace'))
  useHotkey('g i', () => navigate('/inbox'))
  useHotkey('g w', () => navigate('/work'))
  useHotkey('g r', () => navigate('/reviews'), { enabled: !hiddenPath('/reviews') })
  useHotkey('/', () => navigate('/search'))
  useHotkey('b', () => navigate('/work'), { enabled: showWork, fallback: true })
  useHotkey(rail.map((_, i) => String(i + 1)), e => navigate(rail[Number(e.key) - 1]!.to), { enabled: !office, fallback: true })
  const wsMenu = usePopover<HTMLButtonElement>()
  const help = usePopover<HTMLButtonElement>()
  const navigation: FrameProps['navigation'] = {
    current: area,
    workspace: { ...ws, ref: wsMenu.ref, expanded: wsMenu.open, onClick: wsMenu.toggle },
    items: rail.map(item => ({
      ...item, label: label(item.label), href: hrefTo(item.to),
      unread: (item.id === 'inbox' && unread > 0) || (item.id === 'reviews' && pendingReviews > 0),
      ...(item.id === 'inbox' && { keys: undefined, tooltip: unread ? `${unread} unread notification${unread === 1 ? '' : 's'}` : label('No notifications') }),
    })),
    footer: [
      { id: 'agent', label: label('Legan agent'), glyph: <LeganLogo size={18} />, href: hrefTo('/agent') },
      { id: 'help', label: label('Help'), glyph: <Icon name="help" />, ref: help.ref, expanded: help.open, onClick: help.toggle },
    ],
  }
  return (
    <Frame navigation={office ? undefined : navigation} sidebar={sidebar}>
      {wsMenu.open && actions.workspaceMenu?.(wsMenu)}
      {help.open && <HelpMenu anchor={help.anchor} onClose={help.close} />}
      {children}
    </Frame>
  )
}

function NavItem({ to, icon, size, children, current, is, name, tip, keys, count, end }: NavItemProps) {
  const link = <SidebarItem to={to} icon={<Icon name={icon} size={size} />} aria-label={name} current={current ?? is!(to)} count={count} end={end}>{children}</SidebarItem>
  return tip ? <Tooltip label={tip} keys={keys} side="right">{link}</Tooltip> : link
}

export function favoriteEntries({ favorites, issues, teams, documents, projects, initiatives, orgViews = [], savedViews = [], automations = [], agentStarred }: FavoriteSources): Favorite[] {
  const entries: Favorite[] = []
  const pending = new Set(favorites.filter(fav => fav.kind === 'issue').map(fav => fav.id))
  const matches = pending.size > 1 ? new Map<string, (typeof issues)[number]>() : null
  if (matches) {
    for (const issue of issues) {
      if (!pending.delete(issue.id)) continue
      matches.set(issue.id, issue)
      if (!pending.size) break
    }
  }
  if (agentStarred) entries.push(['agent', 'bot', 'Legan'])
  for (const fav of favorites) {
    if (fav.kind === 'issue') {
      const issue = matches ? matches.get(fav.id) : issues.find(i => i.id === fav.id)
      if (issue) entries.push(['issue/' + issue.id, 'issue', issue.title])
    } else if (fav.kind === 'team-issues' || fav.kind === 'team') {
      const team = teams.find(t => t.id === fav.id && !t.archived)
      if (team) entries.push(fav.kind === 'team' ? ['team/' + team.id, team.icon, team.name, team.color] : ['team/' + team.id + '/issues', team.icon, team.name + ' issues', team.color])
    }
  }
  const sources: [readonly Starrable[], string, string][] = [
    [documents, 'document', 'docRow'], [projects, 'project', 'project'], [initiatives, 'initiative', 'initiatives'],
    [[...savedViews, ...orgViews], 'view', 'views'], [automations, 'automation', 'automations'],
  ]
  for (const [records, route, icon] of sources) {
    for (const record of records) {
      if (record.starred || record.favorite) entries.push([route + '/' + record.id, icon, (record.title || record.name)!])
    }
  }
  return entries
}

function Favorites() {
  const label = useNavigationLabel()
  const favorites = useStore(s => s.favorites)
  const issues = useStore(s => s.issues)
  const teams = useStore(s => s.teams)
  const documents = useStore(s => s.documents)
  const projects = useStore(s => s.projects)
  const initiatives = useStore(s => s.initiatives)
  const orgViews = useStore(s => s.orgViews)
  const savedViews = useStore(s => s.savedViews)
  const automations = useStore(s => s.automations)
  const agentStarred = useStore(s => s.agentStarred)
  const entries = useMemo(
    () => favoriteEntries({ favorites, issues, teams, documents, projects, initiatives, orgViews, savedViews, automations, agentStarred }),
    [favorites, issues, teams, documents, projects, initiatives, orgViews, savedViews, automations, agentStarred],
  )
  const [open, setOpen] = useState(true)
  if (!entries.length) return null
  return <>
    <SidebarSection open={open} onToggle={() => setOpen(!open)}>{label('Favorites')}</SidebarSection>
    <Collapse open={open}>
      {entries.map(([path, icon, label, color]) => (
        <SidebarItem key={path} to={'/' + path} icon={<Icon name={icon} className={color ? 'team-ico' : ''} style={teamStyle(color)} />}>{label}</SidebarItem>
      ))}
    </Collapse>
  </>
}

const TEAMS_KEY = 'legan.sidebar.teams'
type TeamsOpen = Record<string, boolean>
const loadTeams = (): TeamsOpen => { try { return JSON.parse(localStorage.getItem(TEAMS_KEY)!) || {} } catch { return {} } }
const saveTeams = (value: TeamsOpen): void => { try { localStorage.setItem(TEAMS_KEY, JSON.stringify(value)) } catch {} }

function TeamRow({ team, active, expanded, onToggle }: { team: Team; active: boolean; expanded: boolean; onToggle: () => void }) {
  const label = useNavigationLabel()
  const button = usePopover<HTMLButtonElement>()
  const [point, setPoint] = useState<MenuAnchor | null>(null)
  const anchor = point || (button.open ? button.anchor : null)
  const close = () => { setPoint(null); button.close() }
  return (
    <div className={'home-team-row' + (anchor ? ' is-open' : '')}
      onContextMenu={e => {
        e.preventDefault()
        button.close()
        const at = { left: e.clientX, right: e.clientX, top: e.clientY, bottom: e.clientY, width: 0, height: 0 }
        setPoint(at)
      }}>
      <SidebarItem className="home-team" icon={<Icon name={team.icon} className="team-ico" style={teamStyle(team.color)} />} aria-expanded={expanded}
        current={!expanded && active} onClick={onToggle} end={<Icon name="caretDown" className={'chev' + (expanded ? '' : ' shut')} />}>{team.name}</SidebarItem>
      <IconButton ref={button.ref} icon="more" size="sm" className="home-team-more" label={label('Team menu')} tooltip={false}
        aria-haspopup="menu" aria-expanded={button.open} onClick={() => { setPoint(null); button.toggle() }} />
      {anchor && <Menu anchor={anchor} onClose={close} width={200} className="team-menu" label={team.name} items={actions.teamItems?.(team) || []} />}
    </div>
  )
}

type TeamLinksProps = {
  team: Team
  expanded: boolean
  toggle: (id: string, expanded: boolean) => void
  is: (path: string) => boolean
  waiting: number | undefined
  route: ReturnType<typeof useRoute>
  currentIssue: 'issues' | 'triage' | null
  office?: boolean
}

const TeamLinks = memo(function TeamLinks({ team, expanded, toggle, is, waiting, route, currentIssue, office }: TeamLinksProps) {
  const label = useNavigationLabel()
  const { path, query } = route
  const base = '/team/' + team.id
  const docs = path === base + '/documents' || (path === base && query['tab'] === 'documents')
  const named = (text: string): string => team.name + ' ' + label(text)
  return <div>
    <TeamRow team={team} active={is(base) || !!currentIssue} expanded={expanded} onToggle={() => toggle(team.id, expanded)} />
    <Collapse open={expanded}>
      <div className="home-team-pages">
        {office ? <>
          <NavItem to={base} name={named('Home')} icon="home" current={path === base}>{label('Home')}</NavItem>
          <NavItem to={base + '/issues'} name={named('Issues')} icon="teamIssues" size={14} current={is(base + '/issues') || currentIssue === 'issues'}>{label('Issues')}</NavItem>
          <NavItem to={base + '/projects'} name={named('Projects')} icon="projects" is={is}>{label('Projects')}</NavItem>
          <NavItem to="/views" name={named('Views')} icon="views" is={is}>{label('Views')}</NavItem>
        </> : <>
          <NavItem to={base} name={named('Overview')} icon="home" current={path === base && !docs}>{label('Overview')}</NavItem>
          {waiting !== undefined && (
            <NavItem to={base + '/triage'} name={named('Triage') + (waiting ? ' ' + waiting : '')} icon="triage" size={14} current={is(base + '/triage') || currentIssue === 'triage'} count={waiting}>
              {label('Triage')}
            </NavItem>
          )}
          <NavItem to={base + '/issues'} name={named('Issues')} icon="teamIssues" size={14} current={is(base + '/issues') || currentIssue === 'issues'}>{label('Issues')}</NavItem>
          <NavItem to={base + '/projects'} name={named('Projects')} icon="projects" is={is}>{label('Projects')}</NavItem>
          <NavItem to={base + '/documents'} name={named('Documents')} icon="documents" current={docs}>{label('Documents')}</NavItem>
        </>}
      </div>
    </Collapse>
  </div>
})

type PinnedTeamsProps = Pick<TeamLinksProps, 'is' | 'route' | 'toggle' | 'office'> & { teamOpen: TeamsOpen }

function PinnedTeams({ is, route, teamOpen, toggle, office }: PinnedTeamsProps) {
  const label = useNavigationLabel()
  const teams = useStore(s => s.teams)
  const issues = useStore(s => s.issues)
  const channels = useStore(s => s.channels)
  const pinned = useMemo(() => teams.filter(t => t.pinned && t.joined && !t.archived).sort((a, b) => a.name.localeCompare(b.name)), [teams])
  const counts = useMemo(() => pinned.length ? triageCounts({ issues, channels, teams }) : null, [pinned.length, issues, channels, teams])
  if (!pinned.length) return <NavItem to="/teams" icon="teamClient" current={false}>{label('Browse teams')}</NavItem>
  return pinned.map((team, index) => {
    const issue = team.key && route.path.startsWith('/issue/' + team.key + '-')
    const triaging = issue && issues.find(i => i.id === route.path.slice(7))?.status === TRIAGE
    return <TeamLinks key={team.id} team={team} is={is} expanded={teamOpen[team.id] ?? (office ? index === 0 : true)} toggle={toggle} office={office}
      route={route} currentIssue={triaging ? 'triage' : issue ? 'issues' : null} waiting={counts?.get(team.id)} />
  })
}

function officeHome(query: Record<string, string | undefined>): boolean {
  if (query['home'] === 'office') return true
  if (query['home'] === 'work') return false
  return typeof window === 'undefined' || !('__STORYBOOK_ADDONS_CHANNEL__' in window)
}

export function HomeSidebar() {
  const { path, query } = useRoute()
  if (path === '/work') return officeHome(query) ? <OfficeSidebar /> : null
  return <HomeNav />
}

function OfficeSidebar() {
  const label = useNavigationLabel()
  const route = useRoute()
  const { path } = route
  const [open, setOpen] = useState({ workspace: true, teams: true })
  const [teamOpen, setTeamOpen] = useState(loadTeams)
  const toggle = useCallback((id: string, expanded: boolean) => setTeamOpen(o => { const next = { ...o, [id]: !expanded }; saveTeams(next); return next }), [])
  const addTeam = usePopover<HTMLButtonElement>()
  const more = usePopover<HTMLButtonElement>()
  const workspaceMenu = usePopover<HTMLButtonElement>()
  const is = useCallback((p: string): boolean => path === p || path.startsWith(p + '/'), [path])
  const unread = useStore(s => s.inboxUnread ?? 0)
  const pending = useStore(s => s.reviewsPending ?? 0)
  const name = useStore(s => s.workspace?.name) || label('Home')
  const items = sidebarItems(useStore(s => s.settings.features))
  const workspace = ['home', 'projects', 'views', 'automations'].flatMap(key => {
    const item = items.find(entry => entry.key === key)
    return item ? [item] : []
  })
  return (
    <Sidebar id={SIDEBARS.home.id} label={label('Home')} className="office-side" initial={314} navigation>
      <div className="side-head">
        <Button ref={workspaceMenu.ref} kind="ghost" className="side-title office-workspace" aria-haspopup="menu" aria-expanded={workspaceMenu.open} onClick={workspaceMenu.toggle}>
          <span className="office-mark" aria-hidden="true">{name.replace(/\s/g, '').slice(0, 2).toUpperCase()}</span>
          <span className="office-workspace-name">{name}</span>
          <Icon name="chevronDown" />
        </Button>
        <IconButton icon="search" label={label('Search')} onClick={() => navigate('/search')} />
        <IconButton icon="compose" label={label('New issue')} onClick={() => actions.newIssue?.()} />
      </div>
      {workspaceMenu.open && actions.workspaceMenu?.(workspaceMenu)}
      {!hiddenPath('/inbox') && <NavItem is={is} to="/inbox" icon="railInbox" count={unread || undefined} tip={label('Go to inbox')} keys="G then I">{label('Inbox')}</NavItem>}
      <NavItem is={is} to="/issues" icon="issues" current={path === '/issues'} tip={label('Go to my issues')} keys="G then M">{label('Issues')}</NavItem>
      {!hiddenPath('/reviews') && <NavItem is={is} to="/reviews" icon="railReviews" tip={label('Go to reviews')} keys="G then R" end={pending > 0 ? <span className="office-dot" /> : undefined}>{label('Reviews')}</NavItem>}
      <NavItem is={is} to="/documents" icon="documents" tip={label('Go to my documents')}>{label('Documents')}</NavItem>
      <NavItem is={is} to="/work" icon="agent" current={path === '/work'} tip={label('New chat')}>{label('Agent')}</NavItem>
      <SidebarSection open={open.workspace} onToggle={() => setOpen(o => ({ ...o, workspace: !o.workspace }))}>{label('Workspace')}</SidebarSection>
      <Collapse open={open.workspace}>
        {workspace.map(item => (
          <NavItem is={is} key={item.key} to={item.to} icon={item.icon} tip={label(item.tip)} keys={item.keys}>{label(item.label)}</NavItem>
        ))}
        <SidebarItem ref={more.ref as Ref<HTMLElement>} icon="more" aria-haspopup="menu" aria-expanded={more.open} onClick={more.toggle}>{label('More')}</SidebarItem>
        {more.open && (
          <Menu anchor={more.anchor} onClose={more.close} items={[
            { id: 'initiatives', label: label('Initiatives'), icon: 'initiatives', onSelect: () => navigate('/initiatives') },
            { id: 'members', label: label('Members'), icon: 'people', onSelect: () => navigate('/members') },
            { id: 'teams', label: label('Teams'), icon: 'teamClient', onSelect: () => navigate('/teams') },
          ]} />
        )}
      </Collapse>
      <div className="home-teams-heading">
        <SidebarSection open={open.teams} onToggle={() => setOpen(o => ({ ...o, teams: !o.teams }))}>{label('Your teams')}</SidebarSection>
        <IconButton ref={addTeam.ref} icon="plus" size="sm" label={label('Add team')} aria-haspopup="menu" aria-expanded={addTeam.open} onClick={addTeam.toggle} />
        {addTeam.open && actions.teamMenu!(addTeam)}
      </div>
      <Collapse open={open.teams}><PinnedTeams is={is} route={route} teamOpen={teamOpen} toggle={toggle} office /></Collapse>
      <div className="office-news-gap" />
      <div className="office-news">
        <svg className="office-news-art" viewBox="0 0 250 132" fill="none" aria-hidden="true">
          <g stroke="currentColor" strokeWidth="0.6" opacity="0.22">
            {Array.from({ length: 16 }, (_, i) => <line key={'v' + i} x1={6 + i * 16} y1="4" x2={6 + i * 16} y2="128" />)}
            {Array.from({ length: 8 }, (_, i) => <line key={'h' + i} x1="4" y1={8 + i * 16} x2="246" y2={8 + i * 16} />)}
          </g>
          <ellipse cx="45" cy="55" rx="41" ry="39.5" stroke="currentColor" strokeWidth="1.5" />
          <clipPath id="office-news-stripe"><ellipse cx="125.5" cy="55" rx="44" ry="42" /></clipPath>
          <g className="office-news-stripes" clipPath="url(#office-news-stripe)" strokeWidth="2.2">
            {Array.from({ length: 6 }, (_, i) => {
              const b = -60 + i * 7
              return <line key={i} x1={70} y1={70 + b} x2={210} y2={210 + b} />
            })}
          </g>
          <ellipse cx="125.5" cy="55" rx="41" ry="39.5" stroke="currentColor" strokeWidth="1.5" />
          <ellipse cx="185" cy="55" rx="20" ry="39.5" stroke="currentColor" strokeWidth="1.5" />
          <ellipse cx="229" cy="55" rx="19" ry="39.5" stroke="currentColor" strokeWidth="1.5" />
        </svg>
        <p className="office-news-title">What’s new in Legan</p>
        <p>One place to plan, draft, and send.</p>
      </div>
    </Sidebar>
  )
}

function HomeNav() {
  const conversation = useStore(s => available('conversation', s))
  const label = useNavigationLabel()
  const route = useRoute()
  const { path } = route
  const [open, setOpen] = useState({ workspace: true, teams: true })
  const [teamOpen, setTeamOpen] = useState(loadTeams)
  const toggle = useCallback((id: string, expanded: boolean) => setTeamOpen(o => { const next = { ...o, [id]: !expanded }; saveTeams(next); return next }), [])
  const addTeam = usePopover<HTMLButtonElement>()
  const more = usePopover<HTMLButtonElement>()
  const menu = usePopover<HTMLButtonElement>()
  const onFeature = SIDEBAR_ITEMS.some(item => item.key.startsWith('feature:') && item.to === path)
  const sections: Record<string, string> = { project: '/projects', initiative: '/initiatives', document: '/documents', library: '/documents',
    view: '/views', automation: '/automations', person: '/members', invitation: '/members' }
  const section = sections[path.split('/')[1]!]
  const is = useCallback((p: string): boolean => path === p || (!onFeature && (path.startsWith(p + '/') || p === section)), [path, onFeature, section])
  const features = useStore(s => s.settings.features)
  const items = sidebarItems(features)
  const workspaceItems = items.filter(item => item.key !== 'documents')
  const side = useStore(s => s.sidebar) || { hidden: [], folders: [] }
  const [folderOpen, setFolderOpen] = useState<Record<string, boolean>>({})
  const visible = new Map(items.filter(item => !side.hidden.includes(item.key)).map(item => [item.key, item]))
  const folders = side.folders.filter(f => f.items.some(key => visible.has(key)))
  const inFolder = new Set(folders.flatMap(f => f.items))
  const link = (key: string) => {
    const item = visible.get(key)
    if (!item) return null
    return (
      <NavItem is={is} key={key} to={item.to} icon={item.icon} tip={label(item.tip)} keys={item.keys}>
        {label(item.label)}
      </NavItem>
    )
  }
  const nav = (key: string) => inFolder.has(key) ? null : link(key)
  return (
    <Sidebar id={SIDEBARS.home.id} label={label('Home')} navigation>
      <div className="side-head">
        <Text className="side-title" tone="inherit" truncate>{useStore(s => s.workspace?.name) || label('Home')}</Text>
        <IconButton ref={menu.ref} icon="more" label={label('Sidebar options')} tooltip={false} aria-haspopup="menu" aria-expanded={menu.open} onClick={menu.toggle} />
        <IconButton icon="compose" label={label('New issue')} kind="tinted" className="home-compose" onClick={() => actions.newIssue?.()}
          tooltip={<span className="tip-lines">
            <span><Kbd>C</Kbd>{label('to create an issue')}</span>
            <span><Kbd>B</Kbd>{label('to start a chat')}</span>
          </span>} />
      </div>
      {menu.open && actions.homeMenu?.(menu)}
      <NavItem is={is} to="/issues" icon="issues" current={path === '/issues' || path === '/'} tip={label('Go to my issues')} keys="G then M">{label('My issues')}</NavItem>
      {conversation && <NavItem is={is} to="/bot" icon="agent" tip={label('Talk to Legan')}>{label('Bot')}</NavItem>}
      {nav('documents')}

      <SidebarSection open={open.workspace} onToggle={() => setOpen(o => ({ ...o, workspace: !o.workspace }))}>{label('Workspace')}</SidebarSection>
      <Collapse open={open.workspace}>
        {workspaceItems.map(item => nav(item.key))}
        {(is('/members') || is('/person') || is('/invitation')) && <NavItem is={is} to="/members" icon="people">{label('Members')}</NavItem>}
        {is('/teams') && <NavItem is={is} to="/teams" icon="teamClient">{label('Teams')}</NavItem>}
        <SidebarItem ref={more.ref as Ref<HTMLElement>} icon="more" aria-haspopup="menu" aria-expanded={more.open} onClick={more.toggle}
          current={items.some(i => side.hidden.includes(i.key) && is(i.to))}>{label('More')}</SidebarItem>
        {more.open && actions.moreMenu?.(more)}
      </Collapse>

      <Favorites />
      {folders.map(f => (
        <div key={f.id}>
          <SidebarSection open={folderOpen[f.id] !== false} onToggle={() => setFolderOpen(o => ({ ...o, [f.id]: o[f.id] === false }))}>{f.name}</SidebarSection>
          <Collapse open={folderOpen[f.id] !== false}>{f.items.map(link)}</Collapse>
        </div>
      ))}

      <div className="home-teams-heading">
        <SidebarSection open={open.teams} onToggle={() => setOpen(o => ({ ...o, teams: !o.teams }))}>{label('Your teams')}</SidebarSection>
        <IconButton ref={addTeam.ref} icon="plus" size="sm" label={label('Add team')} aria-haspopup="menu" aria-expanded={addTeam.open} onClick={addTeam.toggle} />
        {addTeam.open && actions.teamMenu!(addTeam)}
      </div>
      <Collapse open={open.teams}><PinnedTeams is={is} route={route} teamOpen={teamOpen} toggle={toggle} /></Collapse>
    </Sidebar>
  )
}
