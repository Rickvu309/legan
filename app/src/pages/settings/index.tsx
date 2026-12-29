import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ComponentProps } from 'react'
import './icons.ts'
import './settings.css'
import { ROWS } from './search.ts'
import { Crumbs, Input, Sidebar, Frame, Panel, Icon, IconButton, EmptyState, Button, useHotkey, usePopover } from '../../design-system/index.ts'
import { HelpMenu } from '../../shell/HelpMenu.tsx'
import { actions } from '../../shell/actions.ts'
import { getRoute, hrefTo, navigate, onRoute } from '../../lib/router.ts'
import { useStore } from '../../lib/store.ts'
import { available, hiddenPath, factoryOn } from '../../lib/available.ts'
import { mayOpen } from './entries.ts'
import { NotYours } from './NotYours.tsx'
import { Overview } from './overview.tsx'
import { Account, Appearance, Notifications, Preferences, Workspace } from './personal.tsx'
import { Members, MemberAccess, Teams, TeamSettings, openCreateTeam } from './people.tsx'
import { Labels, openLabel } from './labels.tsx'
import { Templates, EditTemplate } from './templates.tsx'
import { Connections, Gmail } from './connections.tsx'
import { Agents, AgentSetup } from './agents.tsx'
import { ComputerRows, ComputerSettings, ComputerState, ModelsAndPermissions } from './computers.tsx'
import { MySources } from './mySources.tsx'
import { WhatGoesWhere } from './whatGoesWhere.tsx'
import { OneComputer } from './oneComputer.tsx'
import { ComputersPlace } from './computerFacts.ts'
import { openAddComputer } from './addComputer.tsx'
import { Readable } from './readable.tsx'
import { Email, Telegram } from './channelPages.tsx'
import { channelPath, movedChannel } from './moved.ts'
import { FeedingChannels } from './remoteChannelPages.tsx'
import { ImportPage, MapColumns, ImportResults } from './importing.tsx'
export { ImportWorker as Host } from './importing.tsx'
import { Billing, PlanDetails } from './billing.tsx'
import { Security, AuditLog } from './security.tsx'
import { FEATURES, FeaturePage } from './features.tsx'

type NavItem = { id: string; label: string; icon: string; to?: string; words?: string; color?: string | undefined; onSelect?: () => void; hits?: string[] }

type NavGroup = { group?: string; items: NavItem[] }

type RouteProps = { params: Record<string, string>; query: Record<string, string>; path: string }

actions.addComputer = openAddComputer
actions.editLabel = openLabel
const PARTS = { computers: ComputerRows, ai: MySources, work: WhatGoesWhere, models: ModelsAndPermissions }
actions.Computers = ({ at, id }) => {
  const Part = at.part ? PARTS[at.part] : ComputerSettings
  return <ComputersPlace value={at}>{id ? <OneComputer id={id} /> : <Part />}</ComputersPlace>
}
actions.ComputerState = ({ computer }) => <Readable computer={computer} instead={null}><ComputerState computer={computer} /></Readable>
actions.FeedingChannels = FeedingChannels

let lastApp: string | null = null
const trackApp = () => {
  const p = getRoute().raw
  if (p === '/' || /^\/(settings|login|signup|auth)/.test(p)) return
  lastApp = p
}
trackApp()
onRoute(trackApp)
const backToApp = () => navigate(lastApp || '/issues')

const NAV: NavGroup[] = [
  { items: [{ id: 'overview', label: 'Overview', icon: 'sOverview', to: '/settings', words: 'home summary' }] },
  { group: 'Account', items: [
    { id: 'preferences', label: 'Preferences', icon: 'sPrefs', to: '/settings/preferences', words: 'general default home view display names first day week language time format review sources unsent draft missing text' },
    { id: 'account', label: 'Profile', icon: 'sAccount', to: '/settings/account', words: 'account profile avatar email name username sessions browsers devices logged in log out sign out' },
    { id: 'notifications', label: 'Notifications', icon: 'sNotif', to: '/settings/notifications', words: 'digest email desktop alerts mentions drafts agents' },
    { id: 'appearance', label: 'Appearance', icon: 'sAppearance', to: '/settings/appearance', words: 'interface theme dark light system sidebar customize' },
    { id: 'router', label: 'Router', icon: 'computer', to: '/router', words: 'local agents accounts claude code codex worker runner model sandbox device computers this computer add remove' },
  ] },
  { group: 'Issues', items: [
    { id: 'labels', label: 'Labels', icon: 'sLabels', to: '/settings/labels', words: 'issue labels tags colors groups' },
    { id: 'templates', label: 'Templates', icon: 'teamOps', to: '/settings/templates', words: 'issue draft templates' },
  ] },
  { group: 'Projects', items: [
    { id: 'project-statuses', label: 'Statuses', icon: 'projects', to: '/settings/project-statuses', words: 'project status planned active completed health' },
    { id: 'project-updates', label: 'Updates', icon: 'insights', to: '/settings/project-updates', words: 'project updates reminders schedule' },
  ] },
  { group: 'Features', items: [
    { id: 'agents', label: 'AI & agents', icon: 'sAgents', to: '/settings/agents', words: 'ai agents legan approver usage drafts' },
    { id: 'work', label: 'Work', icon: 'railWorkbench', to: '/settings/work', words: 'runs tasks legan' },
    { id: 'automations', label: 'Automations', icon: 'automations', to: '/settings/automations', words: 'rules triggers' },
    { id: 'reviews', label: 'Reviews', icon: 'railReviews', to: '/settings/reviews', words: 'approval approver drafts' },
    { id: 'initiatives', label: 'Initiatives', icon: 'initiatives', to: '/settings/initiatives', words: 'goals updates' },
    { id: 'documents', label: 'Documents', icon: 'documents', to: '/settings/documents', words: 'docs access history export' },
    { id: 'factory', label: 'Software factory', icon: 'gear', to: '/settings/factory', words: 'requirements blueprints work orders build code pull requests' },
  ] },
  { group: 'Integrations', items: [
    { id: 'connections', label: 'Integrations', icon: 'sConn', to: '/settings/connections', words: 'connections drive calendar outlook zoom dropbox' },
    { id: 'gmail', label: 'Gmail', icon: 'sGmail', to: '/settings/connections/gmail', words: 'mail mailbox reconnect disconnect' },
    { id: 'email', label: 'Email', icon: 'mail', to: channelPath('email'), words: 'requests forward triage allowed senders test message' },
    { id: 'telegram', label: 'Telegram', icon: 'telegram', to: channelPath('telegram'), words: 'requests chat bot code triage test message' },
  ] },
  { group: 'Administration', items: [
    { id: 'general', label: 'Workspace', icon: 'sGeneral', to: '/settings/workspace', words: 'workspace name url logo time zone fiscal region delete' },
    { id: 'teams', label: 'Teams', icon: 'teamClient', to: '/settings/teams', words: 'private visibility create' },
    { id: 'members', label: 'Members', icon: 'people', to: '/settings/members', words: 'people invite roles admin' },
    { id: 'security', label: 'Security', icon: 'sSecurity', to: '/settings/security', words: 'sign in google domains session audit log agent safety' },
    { id: 'billing', label: 'Billing', icon: 'finance', to: '/settings/billing', words: 'plan invoices payment seats' },
    { id: 'import', label: 'Import', icon: 'sImport', to: '/settings/import', words: 'import csv sheets upload' },
  ] },
]


const TEAM_ICON: Record<string, string> = { mkt: 'teamMarketing', cl: 'teamClient', fin: 'finance', ops: 'teamOps' }

function activeNav(section: string | undefined, id: string | undefined): string {
  if (!section) return 'overview'
  if (section === 'workspace') return 'general'
  if (section === 'audit') return 'security'
  if (section === 'connections') return id === 'gmail' ? id : 'connections'
  if (section === 'projects') return id === 'updates' ? 'project-updates' : 'project-statuses'
  if (section === 'teams' && id) return 'team-' + id
  return section
}

function parentOf(section: string | undefined, id: string | undefined): string | null {
  if (!section) return null
  if (section === 'audit') return '/settings/security'
  if (id) return '/settings/' + section
  return null
}

const HIDDEN_ROWS = new Set([
  ...available('usage') ? [] : ['Drafts this month'],
  ...available('agentAccess') ? [] : ['Who can assign work', 'Share draft feedback'],
  ...available('reviews') ? [] : ['Send email', 'Show sources beside drafts'],
  ...available('billing') ? [] : ['Welcome message', 'Announcements'],
  ...available('integrations') ? [] : ['Google Sheets'],
  ...available('localSettings') ? [] : ['First month of the fiscal year', 'Region', 'Connection lost', 'Email sent', 'Assigned to me', 'Mentions', 'Digest', 'Keep finished chats', 'Initiative updates'],
  ...available('localWorkspace') ? [] : ['Delete workspace', 'Another workspace'],
])
const FACTORY_ROWS = new Set(['Repositories', 'Run commands for work orders', 'Change your own working folder', 'Use its accounts from your other computers'])
const SEARCH_ROWS: Record<string, string[]> = ROWS
const FEATURE_PAGES: Partial<Record<string, unknown>> = FEATURES
const isFeature = (section: string): section is ComponentProps<typeof FeaturePage>['id'] => !!FEATURE_PAGES[section]
const shownGroups = (groups: NavGroup[]): NavGroup[] => groups.map(g => ({ ...g, items: g.items.filter(i => mayOpen(i.id) && (!i.to || !hiddenPath(i.to))) })).filter(g => g.items.length)

const filterGroups = (groups: NavGroup[], t: string, builds: boolean): NavGroup[] => !t ? shownGroups(groups) : shownGroups(groups)
  .map(g => ({ ...g, items: g.items.flatMap(i => {
    const hits = (SEARCH_ROWS[i.id] || []).filter(r => !HIDDEN_ROWS.has(r) && (builds || !FACTORY_ROWS.has(r)) && r.toLowerCase().includes(t))
    return hits.length || (i.label + ' ' + (i.words || '')).toLowerCase().includes(t) ? [{ ...i, hits }] : []
  }) }))
  .filter(g => g.items.length)

function NavSearch({ value, onChange, onEnter }: { value: string; onChange: (value: string) => void; onEnter: () => boolean }) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <label className="s-search">
      <Icon name="search16" />
      <Input bare ref={input} value={value} placeholder="Search…" aria-label="Search settings" spellCheck={false}
        onChange={e => onChange(e.target.value)}
        onKeyDown={e => {
          if (e.key === 'Escape') {
            e.preventDefault(); e.stopPropagation()
            if (value) onChange(''); else input.current!.blur()
          } else if (e.key === 'Enter' && onEnter()) { onChange(''); input.current!.blur() }
        }} />
      {value && <IconButton size="xs" aria-label="Clear search" onClick={() => { onChange(''); input.current!.focus() }}><Icon name="close" size={12} /></IconButton>}
    </label>
  )
}

function NavGroups({ groups, current, query, onPick }: { groups: NavGroup[]; current: string; query: string; onPick: () => void }) {
  return (
    <>
      {groups.map(g => (
        <div key={g.group || 'top'} className="s-navgroup">
          {g.group && <div className="s-group">{g.group}</div>}
          {g.items.map(i => (
            <Fragment key={i.id}>
              {i.onSelect ? (
                // oxlint-disable-next-line outtrue/no-rebuilt-primitives
                <button type="button" className="s-item" onClick={() => { onPick(); i.onSelect!() }}>
                  <span className="s-ico"><Icon name={i.icon} /></span>{i.label}
                </button>
              ) : (
                <a href={hrefTo(i.to!)} className="s-item" aria-current={!query && current === i.id ? 'page' : undefined} onClick={onPick}>
                  <span className="s-ico" style={i.color ? { color: i.color } : undefined}><Icon name={i.icon} /></span>{i.label}
                </a>
              )}
              {i.hits?.map(h => <a key={h} href={hrefTo(i.to!)} className="s-item s-hit" onClick={onPick}><span className="s-hit-text">{h}</span></a>)}
            </Fragment>
          ))}
        </div>
      ))}
      {groups.length === 0 && <div className="s-none">No results for “{query}”</div>}
    </>
  )
}

function SettingsSidebar({ section, id }: { section: string | undefined; id: string | undefined }) {
  const teams = useStore(s => s.teams)
  const builds = useStore(factoryOn)
  const [q, setQ] = useState('')
  const nav = useRef<HTMLElement>(null)
  const help = usePopover<HTMLButtonElement>()
  const cur = activeNav(section, id)
  const t = q.trim().toLowerCase()
  const teamItems = useMemo((): NavItem[] => [
    ...teams.filter(x => x.joined !== false && !x.archived).map(x => ({ id: 'team-' + x.id, label: x.name, icon: x.icon || TEAM_ICON[x.id] || 'teamClient', color: x.color, to: '/settings/teams/' + x.id, words: 'team' })),
    { id: 'create-team', label: 'Create a team', icon: 'plus', onSelect: openCreateTeam, words: 'new team' },
  ], [teams])
  const groups = useMemo(() => filterGroups([...NAV, { group: 'Your teams', items: teamItems }], t, builds), [t, teamItems, builds])
  useLayoutEffect(() => {
    const list = nav.current, item = list?.querySelector<HTMLElement>('[aria-current=page]')
    if (!item || !list) return
    const top = item.offsetTop - list.offsetTop
    const fade = parseFloat(getComputedStyle(list, '::after').height) || 0
    if (top < list.scrollTop + fade || top + item.offsetHeight > list.scrollTop + list.clientHeight - fade) list.scrollTop = top - (list.clientHeight - item.offsetHeight) / 2
  }, [cur])
  return (
    <Sidebar id="settings" navigation className="s-side" label="Settings">
      <a href={hrefTo('/issues')} className="s-back" onClick={e => { e.preventDefault(); backToApp() }}><Icon name="sBack" />Back to app</a>
      <NavSearch value={q} onChange={setQ} onEnter={() => { const first = groups[0]?.items[0]; if (first) first.onSelect ? first.onSelect() : navigate(first.to!); return !!first }} />
      <nav ref={nav} className={'s-nav scroll-fade' + (t ? ' is-search' : '')} aria-label="Settings sections">
        <NavGroups groups={groups} current={cur} query={q} onPick={() => setQ('')} />
      </nav>
      <IconButton ref={help.ref} icon="help" size="sm" className="s-help" label="Help" align="start"
        aria-haspopup="menu" aria-expanded={help.open} onClick={help.toggle} />
      {help.open && <HelpMenu anchor={help.anchor} onClose={help.close} />}
    </Sidebar>
  )
}

function Body({ section, id, query }: { section: string | undefined; id: string | undefined; query: Record<string, string> }) {
  const imports = useStore(s => mayOpen('import', s))
  const connects = useStore(s => mayOpen('connections', s))
  switch (section === 'import' && !imports ? 'none' : section) {
    case undefined: return <Overview />
    case 'preferences': return <Preferences />
    case 'appearance': return <Appearance />
    case 'notifications': return <Notifications />
    case 'account': return <Account />
    case 'workspace': return <Workspace openDelete={id === 'delete'} />
    case 'members': return id ? <MemberAccess id={id} /> : <Members />
    case 'teams': return id ? <TeamSettings id={id} /> : <Teams />
    case 'labels': return <Labels />
    case 'templates': return id ? <EditTemplate id={id} type={query['type']} /> : <Templates />
    case 'connections': return !connects ? <NotYours /> : id === 'gmail' ? <Gmail /> : <Connections />
    case 'agents': return id === 'legan' ? <AgentSetup /> : <Agents />
    case 'import': return id === 'map' ? <MapColumns /> : id === 'results' ? <ImportResults /> : <ImportPage />
    case 'billing': return id === 'plan' ? <PlanDetails /> : <Billing />
    case 'security': return <Security />
    case 'audit': return <AuditLog query={query} />
    case 'projects': return id === 'statuses' ? <FeaturePage id="project-statuses" /> : id === 'updates' ? <FeaturePage id="project-updates" /> : <FeaturePage id="project-statuses" />
    default:
      if (section && isFeature(section)) return <FeaturePage id={section} />
      return (
        <div style={{ height: '100%' }}>
          <EmptyState title="Page not found" text="This settings page was moved or never existed."
            action={<Button kind="primary" onClick={() => navigate('/settings')}>Back to settings</Button>} />
        </div>
      )
  }
}

function Settings({ params, query, path }: RouteProps) {
  const { section, id } = params
  const panel = useRef<HTMLDivElement>(null)
  useEffect(() => { panel.current?.scrollTo(0, 0) }, [path])
  const up = parentOf(section, id)
  useHotkey('escape', () => navigate(up!), { enabled: !!up })
  return (
    <Frame className="s-app" sidebar={<SettingsSidebar section={section} id={id} />}>
      <Panel className="s-main" bodyClassName="s-panel" bodyRef={panel}
        title={<a className="s-up" href={hrefTo('/settings')}><Icon name="sBack" />Settings</a>}>
        <Body key={path + '?' + new URLSearchParams(query).toString()} section={section} id={id} query={query} />
      </Panel>
    </Frame>
  )
}

const channelPage = (name: string, Channel: typeof Email) => function ChannelPage() {
  useHotkey('escape', () => navigate('/bot'))
  const connects = useStore(s => mayOpen('email', s))
  return <Panel title={<Crumbs items={[{ label: 'Bot', to: '/bot' }, { label: name }]} />} bodyClassName="s-panel">{connects ? <Channel /> : <NotYours />}</Panel>
}

function MovedChannel() {
  useLayoutEffect(() => navigate(movedChannel(getRoute().raw, location.hash), { replace: true }), [])
  return <Panel title="Bot" aria-busy="true" />
}

export const routes = [
  { path: '/bot/email', area: 'home', layout: 'bot', Component: channelPage('Email', Email) },
  { path: '/bot/telegram', area: 'home', layout: 'bot', Component: channelPage('Telegram', Telegram) },
  { path: '/settings/connections/email', area: 'home', layout: 'home', Component: MovedChannel },
  { path: '/settings/connections/telegram', area: 'home', layout: 'home', Component: MovedChannel },
  { path: '/settings', area: 'settings', layout: 'bare', Component: Settings },
  { path: '/settings/:section', area: 'settings', layout: 'bare', Component: Settings },
  { path: '/settings/:section/:id', area: 'settings', layout: 'bare', Component: Settings },
]
