import { useMemo, useState } from 'react'
import type { CSSProperties, ComponentProps, ReactNode } from 'react'
import { Collapse, Sidebar, Icon, IconButton, Frame, Kbd, LeganLogo, Menu, Text, Tooltip, usePopover, useHotkey } from '../design-system/index.ts'
import { hrefTo, navigate, useRoute } from '../lib/router.ts'
import { useNavigationLabel } from '../lib/presentation.ts'
import { useStore } from '../lib/store.ts'
import type { AppState } from '../lib/store.ts'
import type { Team } from '../../../shared/index.ts'
import './home.css'
import { actions } from './actions.ts'
import { HelpMenu } from './HelpMenu.tsx'
import { featurePages, sidebarItems } from './sidebarItems.ts'
import { HOME_SIDEBAR } from './home.ts'
import { inTriage, showsTriage } from '../lib/triage.ts'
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
  children: ReactNode
  current?: boolean
  is?: (path: string) => boolean
  name?: string
  tip?: string
  keys?: string | undefined
}

const TEAM_MENU_WIDTH = 'max-content' as unknown as number

const teamStyle = (color: string | undefined): TeamStyle | undefined => color ? { '--team': color } : undefined

const RAIL = [
  { id: 'home', icon: 'railHome', label: 'Home', to: '/workspace', keys: 'G H' },
  { id: 'inbox', icon: 'railInbox', label: 'Inbox', to: '/inbox', keys: 'G I' },
  { id: 'workbench', icon: 'railWorkbench', label: 'Work', to: '/workbench', keys: 'G W' },
  { id: 'reviews', icon: 'railReviews', label: 'Reviews', to: '/reviews', keys: 'G R' },
  { id: 'search', icon: 'railSearch', label: 'Search', to: '/search', keys: '/' },
]

export function WorkspaceFrame({ area, children, sidebar }: { area?: string; children?: ReactNode; sidebar?: ReactNode }) {
  const label = useNavigationLabel()
  const ws = useStore(s => s.workspace)
  const showWork = useStore(s => s.settings.features?.work?.enabled !== false)
  const pendingReviews = useStore(s => s.reviewsPending ?? 0)
  const unread = useStore(s => s.inboxUnread ?? 0)
  const rail = RAIL.filter(item => (item.id !== 'workbench' || showWork) && !hiddenPath(item.to))
  useHotkey('g h', () => navigate('/workspace'))
  useHotkey('g i', () => navigate('/inbox'))
  useHotkey('g w', () => navigate('/workbench'))
  useHotkey('g r', () => navigate('/reviews'), { enabled: !hiddenPath('/reviews') })
  useHotkey('/', () => navigate('/search'))
  useHotkey('b', () => navigate('/workbench'), { enabled: showWork, fallback: true })
  useHotkey(rail.map((_, i) => String(i + 1)), e => navigate(rail[Number(e.key) - 1]!.to), { fallback: true })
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
    <Frame navigation={navigation} sidebar={sidebar}>
      {wsMenu.open && actions.workspaceMenu?.(wsMenu)}
      {help.open && <HelpMenu anchor={help.anchor} onClose={help.close} />}
      {children}
    </Frame>
  )
}

function NavItem({ to, icon, size, children, current, is, name, tip, keys }: NavItemProps) {
  const link = <a href={hrefTo(to)} className="nav-item" aria-label={name} aria-current={(current ?? is!(to)) ? 'page' : undefined}><Icon name={icon} size={size} />{children}</a>
  return tip ? <Tooltip label={tip} keys={keys} side="right">{link}</Tooltip> : link
}

export function favoriteEntries({ favorites, issues, teams, documents, projects, initiatives, orgViews = [], savedViews = [], automations = [], agentStarred }: FavoriteSources): Favorite[] {
  const entries: Favorite[] = []
  if (agentStarred) entries.push(['agent', 'bot', 'Legan'])
  for (const fav of favorites) {
    if (fav.kind === 'issue') {
      const issue = issues.find(i => i.id === fav.id)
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
    <button type="button" className="side-section" onClick={() => setOpen(!open)} aria-expanded={open}>
      {label('Favorites')} <Icon name="caretDown" className={'chev' + (open ? '' : ' shut')} />
    </button>
    <Collapse open={open}>
      {entries.map(([path, icon, label, color]) => (
        <a key={path} className="nav-item" href={hrefTo('/' + path)}>
          <Icon name={icon} className={color ? 'team-ico' : ''} style={teamStyle(color)} />
          <Text tone="inherit" truncate title={label}>{label}</Text>
        </a>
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
      <button type="button" className="nav-item home-team" aria-expanded={expanded}
        aria-current={!expanded && active ? 'page' : undefined} onClick={onToggle}>
        <Icon name={team.icon} className="team-ico" style={teamStyle(team.color)} />
        <Text tone="inherit" truncate title={team.name}>{team.name}</Text>
        <Icon name="caretDown" className={'chev' + (expanded ? '' : ' shut')} />
      </button>
      <IconButton ref={button.ref} icon="more" size="sm" className="home-team-more" label={label('Team menu')} tooltip={false}
        aria-haspopup="menu" aria-expanded={button.open} onClick={() => { setPoint(null); button.toggle() }} />
      {anchor && <Menu anchor={anchor} onClose={close} width={TEAM_MENU_WIDTH} className="team-menu" label={team.name} items={actions.teamItems?.(team) || []} />}
    </div>
  )
}

export function HomeSidebar() {
  const label = useNavigationLabel()
  const { path, query } = useRoute()
  const teams = useStore(s => s.teams)
  const issues = useStore(s => s.issues)
  const channels = useStore(s => s.channels)
  const [open, setOpen] = useState({ workspace: true, teams: true })
  const [teamOpen, setTeamOpen] = useState(loadTeams)
  const addTeam = usePopover<HTMLButtonElement>()
  const more = usePopover<HTMLButtonElement>()
  const menu = usePopover<HTMLButtonElement>()
  const onFeature = featurePages.some(page => page.to === path)
  const sections: Record<string, string> = { project: '/projects', initiative: '/initiatives', document: '/documents', library: '/documents',
    view: '/views', automation: '/automations', person: '/members', invitation: '/members' }
  const section = sections[path.split('/')[1]!]
  const is = (p: string): boolean => path === p || (!onFeature && (path.startsWith(p + '/') || p === section))
  const pinned = teams.filter(t => t.pinned && t.joined && !t.archived).sort((a, b) => a.name.localeCompare(b.name))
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
        <Text tone="inherit" truncate title={label(item.label)}>{label(item.label)}</Text>
      </NavItem>
    )
  }
  const nav = (key: string) => inFolder.has(key) ? null : link(key)
  const toggleTeam = (id: string, expanded: boolean) => setTeamOpen(o => { const next = { ...o, [id]: !expanded }; saveTeams(next); return next })
  return (
    <Sidebar id={HOME_SIDEBAR} label={label('Home')} navigation>
      <div className="side-head">
        <Text className="side-title" tone="inherit" truncate>{useStore(s => s.workspace?.name) || label('Home')}</Text>
        <IconButton ref={menu.ref} icon="more" label={label('Sidebar options')} tooltip={false} aria-haspopup="menu" aria-expanded={menu.open} onClick={menu.toggle} />
        <IconButton icon="compose" label={label('New issue')} kind="tinted" className="home-compose" onClick={() => actions.newIssue?.()}
          tooltip={<span className="tip-lines">
            <span><Kbd>C</Kbd>{label('to create an issue')}</span>
            <span><Kbd>B</Kbd>{label('to start a chat in Work')}</span>
          </span>} />
      </div>
      {menu.open && actions.homeMenu?.(menu)}
      <NavItem is={is} to="/issues" icon="issues" current={path === '/issues' || path === '/'} tip={label('Go to my issues')} keys="G then M">{label('My issues')}</NavItem>
      {nav('documents')}

      <button className="side-section" onClick={() => setOpen(o => ({ ...o, workspace: !o.workspace }))} aria-expanded={open.workspace}>
        {label('Workspace')} <Icon name="caretDown" className={'chev' + (open.workspace ? '' : ' shut')} />
      </button>
      <Collapse open={open.workspace}>
        {workspaceItems.map(item => nav(item.key))}
        {(is('/members') || is('/person') || is('/invitation')) && <NavItem is={is} to="/members" icon="people">{label('Members')}</NavItem>}
        {is('/teams') && <NavItem is={is} to="/teams" icon="teamClient">{label('Teams')}</NavItem>}
        <button ref={more.ref} className="nav-item" aria-haspopup="menu" aria-expanded={more.open} onClick={more.toggle}
          aria-current={items.some(i => side.hidden.includes(i.key) && is(i.to)) ? 'page' : undefined}>
          <Icon name="more" />{label('More')}
        </button>
        {more.open && actions.moreMenu?.(more)}
      </Collapse>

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
        <button type="button" className="side-section" onClick={() => setOpen(o => ({ ...o, teams: !o.teams }))} aria-expanded={open.teams}>
          {label('Your teams')} <Icon name="caretDown" className={'chev' + (open.teams ? '' : ' shut')} />
        </button>
        <IconButton ref={addTeam.ref} icon="plus" size="sm" label={label('Add team')} aria-haspopup="menu" aria-expanded={addTeam.open} onClick={addTeam.toggle} />
        {addTeam.open && actions.teamMenu!(addTeam)}
      </div>
      <Collapse open={open.teams}>{pinned.map(t => {
        const base = '/team/' + t.id
        const issue = t.key && path.startsWith('/issue/' + t.key + '-')
        const triaging = issue && issues.find(i => i.id === path.slice(7))?.status === 'triage'
        const active = is(base) || !!issue
        const expanded = teamOpen[t.id] ?? true
        const docs = path === base + '/documents' || (path === base && query['tab'] === 'documents')
        const named = (text: string): string => t.name + ' ' + label(text)
        const waiting = inTriage(issues, t.id).length
        return <div key={t.id}>
          <TeamRow team={t} active={active} expanded={expanded} onToggle={() => toggleTeam(t.id, expanded)} />
          <Collapse open={expanded}>
            <div className="home-team-pages">
              <NavItem to={base} name={named('Overview')} icon="home" current={path === base && !docs}>{label('Overview')}</NavItem>
              {showsTriage(t, { issues, channels, teams }) && (
                <NavItem to={base + '/triage'} name={named('Triage') + (waiting ? ' ' + waiting : '')} icon="triage" size={14} current={is(base + '/triage') || !!triaging}>
                  {label('Triage')}{waiting > 0 && <>{' '}<span className="count">{waiting}</span></>}
                </NavItem>
              )}
              <NavItem to={base + '/issues'} name={named('Issues')} icon="teamIssues" size={14} current={is(base + '/issues') || (!!issue && !triaging)}>{label('Issues')}</NavItem>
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
