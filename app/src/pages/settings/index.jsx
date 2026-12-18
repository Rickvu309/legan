import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import './icons.js'
import './settings.css'
import { ROWS } from './search.js'
import { Input, Sidebar, Frame, Panel, Icon, IconButton, Dialog, EmptyState, Button, useHotkey, usePopover } from '../../design-system'
import { HelpMenu } from '../../shell/HelpMenu.jsx'
import { actions } from '../../shell/actions.js'
import { getRoute, hrefTo, navigate, onRoute } from '../../lib/router.js'
import { useStore } from '../../lib/store.js'
import { available, hiddenPath } from '../../lib/available.js'
import { Overview } from './overview.jsx'
import { Account, Appearance, Notifications, Preferences, Workspace } from './personal.jsx'
import { Members, MemberAccess, Teams, TeamSettings, openCreateTeam } from './people.jsx'
import { Labels } from './labels.jsx'
import { Templates, EditTemplate } from './templates.jsx'
import { Connections, Gmail } from './connections.jsx'
import { Agents, AgentSetup } from './agents.jsx'
import { ComputerSettings } from './computers.jsx'
import { COMPUTERS_LABEL } from '../../lib/agent/computer.js'
import { openAddComputer } from './addComputer.jsx'
import { Email, Telegram } from './channelPages.jsx'
import { FeedingChannels } from './remoteChannelPages.jsx'
import { ImportPage, MapColumns, ImportResults } from './importing.jsx'
export { ImportWorker as Host } from './importing.jsx'
import { Billing, PlanDetails } from './billing.jsx'
import { Security, AuditLog } from './security.jsx'
import { FEATURES, FeaturePage } from './features.jsx'

actions.addComputer = openAddComputer
actions.FeedingChannels = FeedingChannels

let lastApp = null
const trackApp = () => {
  const p = getRoute().raw
  if (p === '/' || /^\/(settings|login|signup|auth)/.test(p)) return
  lastApp = p
}
trackApp()
onRoute(trackApp)
export const backToApp = () => navigate(lastApp || '/issues')

const NAV = [
  { items: [{ id: 'overview', label: 'Overview', icon: 'sOverview', to: '/settings', words: 'home summary' }] },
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
  ] },
  { group: 'Integrations', items: [
    { id: 'connections', label: 'All integrations', icon: 'sConn', to: '/settings/connections', words: 'connections drive calendar outlook zoom dropbox' },
    { id: 'gmail', label: 'Gmail', icon: 'sGmail', to: '/settings/connections/gmail', words: 'mail mailbox reconnect disconnect' },
    { id: 'email', label: 'Email', icon: 'mail', to: '/settings/connections/email', words: 'requests forward triage allowed senders test message' },
    { id: 'telegram', label: 'Telegram', icon: 'telegram', to: '/settings/connections/telegram', words: 'requests chat bot code triage test message' },
  ] },
  { group: 'Administration', items: [
    { id: 'general', label: 'General', icon: 'sGeneral', to: '/settings/workspace', words: 'workspace name url logo time zone fiscal region delete' },
    { id: 'teams', label: 'Teams', icon: 'teamClient', to: '/settings/teams', words: 'private visibility create' },
    { id: 'members', label: 'Members', icon: 'people', to: '/settings/members', words: 'people invite roles admin' },
    { id: 'security', label: 'Security', icon: 'sSecurity', to: '/settings/security', words: 'sign in google domains session audit log agent safety' },
    { id: 'billing', label: 'Billing', icon: 'finance', to: '/settings/billing', words: 'plan invoices payment seats' },
    { id: 'import', label: 'Import & export', icon: 'sImport', to: '/settings/import', words: 'import export csv sheets upload' },
  ] },
]

const PERSONAL = [
  { group: 'Preferences', items: [
    { id: 'preferences', label: 'General', icon: 'sPrefs', to: '/settings/preferences', words: 'default home view display names first day week language time format review sources' },
    { id: 'appearance', label: 'Appearance', icon: 'sAppearance', to: '/settings/appearance', words: 'interface theme dark light system sidebar customize' },
    { id: 'notifications', label: 'Notifications', icon: 'sNotif', to: '/settings/notifications', words: 'digest email desktop alerts mentions drafts agents' },
  ] },
  { group: 'Code', items: [
    { id: 'computer', label: COMPUTERS_LABEL, icon: 'sComputer', to: '/settings/agents/computer', words: 'local agents claude code codex worker runner model sandbox device computers add remove' },
  ] },
  { group: 'Account', items: [
    { id: 'account', label: 'Profile', icon: 'sAccount', to: '/settings/account', words: 'account profile avatar email name username sessions sign out' },
  ] },
]
const PERSONAL_ITEMS = PERSONAL.flatMap(g => g.items)

const TEAM_ICON = { mkt: 'teamMarketing', cl: 'teamClient', fin: 'finance', ops: 'teamOps' }

function activeNav(section, id) {
  if (!section) return 'overview'
  if (section === 'workspace') return 'general'
  if (section === 'audit') return 'security'
  if (section === 'connections') return ['gmail', 'email', 'telegram'].includes(id) ? id : 'connections'
  if (section === 'projects') return id === 'updates' ? 'project-updates' : 'project-statuses'
  if (section === 'teams' && id) return 'team-' + id
  return section
}

function parentOf(section, id) {
  if (!section) return null
  if (section === 'audit') return '/settings/security'
  if (id) return '/settings/' + section
  return null
}

const HIDDEN_ROWS = new Set([
  ...available('usage') ? [] : ['Drafts this month'],
  ...available('sessions') ? [] : ['Sessions'],
  ...available('agentAccess') ? [] : ['Who can assign work', 'Share draft feedback'],
  ...available('reviews') ? [] : ['Send email', 'Show sources beside drafts'],
  ...available('billing') ? [] : ['Welcome message', 'Announcements'],
  ...available('integrations') ? [] : ['Google Sheets'],
  ...available('localSettings') ? [] : ['First month of the fiscal year', 'Time zone', 'Region', 'Connection lost', 'Email sent', 'Assigned to me', 'Mentions', 'Digest', 'Keep finished runs', 'Initiative updates'],
  ...available('localWorkspace') ? [] : ['Delete workspace', 'Another workspace'],
])
const shownGroups = groups => groups.map(g => ({ ...g, items: g.items.filter(i => !i.to || !hiddenPath(i.to)) })).filter(g => g.items.length)

const filterGroups = (groups, t) => !t ? shownGroups(groups) : shownGroups(groups)
  .map(g => ({ ...g, items: g.items.flatMap(i => {
    const hits = (ROWS[i.id] || []).filter(r => !HIDDEN_ROWS.has(r) && r.toLowerCase().includes(t))
    return hits.length || (i.label + ' ' + (i.words || '')).toLowerCase().includes(t) ? [{ ...i, hits }] : []
  }) }))
  .filter(g => g.items.length)

function NavSearch({ value, onChange, onEnter, inModal }) {
  const input = useRef(null)
  return (
    <label className="s-search">
      <Icon name="search16" />
      <Input bare ref={input} value={value} placeholder="Search…" aria-label="Search settings" spellCheck={false}
        onChange={e => onChange(e.target.value)}
        onKeyDown={e => {
          if (e.key === 'Escape') {
            if (!value && inModal) return
            e.preventDefault(); e.stopPropagation()
            if (value) onChange(''); else input.current.blur()
          } else if (e.key === 'Enter' && onEnter()) { onChange(''); input.current.blur() }
        }} />
      {value && <button type="button" className="clear" aria-label="Clear search" onClick={() => { onChange(''); input.current.focus() }}><Icon name="close" size={12} /></button>}
    </label>
  )
}

function NavGroups({ groups, current, query, onPick }) {
  return (
    <>
      {groups.map(g => (
        <div key={g.group || 'top'} className="s-navgroup">
          {g.group && <div className="s-group">{g.group}</div>}
          {g.items.map(i => (
            <Fragment key={i.id}>
              {i.onSelect ? (
                // oxlint-disable-next-line outtrue/no-rebuilt-primitives
                <button type="button" className="s-item" onClick={() => { onPick(); i.onSelect() }}>
                  <span className="s-ico"><Icon name={i.icon} /></span>{i.label}
                </button>
              ) : (
                <a href={hrefTo(i.to)} className="s-item" aria-current={!query && current === i.id ? 'page' : undefined} onClick={onPick}>
                  <span className="s-ico" style={i.color ? { color: i.color } : undefined}><Icon name={i.icon} /></span>{i.label}
                </a>
              )}
              {i.hits?.map(h => <a key={h} href={hrefTo(i.to)} className="s-item s-hit" onClick={onPick}><span className="s-hit-text">{h}</span></a>)}
            </Fragment>
          ))}
        </div>
      ))}
      {groups.length === 0 && <div className="s-none">No results for “{query}”</div>}
    </>
  )
}

function SettingsSidebar({ section, id }) {
  const teams = useStore(s => s.teams)
  const [q, setQ] = useState('')
  const nav = useRef(null)
  const help = usePopover()
  const cur = activeNav(section, id)
  const t = q.trim().toLowerCase()
  const teamItems = useMemo(() => [
    ...teams.filter(x => x.joined !== false && !x.archived).map(x => ({ id: 'team-' + x.id, label: x.name, icon: x.icon || TEAM_ICON[x.id] || 'teamClient', color: x.color, to: '/settings/teams/' + x.id, words: 'team' })),
    { id: 'create-team', label: 'Create a team', icon: 'plus', onSelect: openCreateTeam, words: 'new team' },
  ], [teams])
  const groups = useMemo(() => filterGroups([...NAV, { group: 'Your teams', items: teamItems }], t), [t, teamItems])
  useLayoutEffect(() => {
    const list = nav.current, item = list?.querySelector('[aria-current=page]')
    if (!item) return
    const top = item.offsetTop - list.offsetTop
    if (top < list.scrollTop || top + item.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = top - (list.clientHeight - item.offsetHeight) / 2
  }, [cur])
  return (
    <Sidebar id="settings" navigation className="s-side" label="Settings">
      <a href={hrefTo('/issues')} className="s-back" onClick={e => { e.preventDefault(); backToApp() }}><Icon name="sBack" />Back to app</a>
      <NavSearch value={q} onChange={setQ} onEnter={() => { const first = groups[0]?.items[0]; if (first) first.onSelect ? first.onSelect() : navigate(first.to); return !!first }} />
      <nav ref={nav} className={'s-nav' + (t ? ' is-search' : '')} aria-label="Settings sections">
        <NavGroups groups={groups} current={cur} query={q} onPick={() => setQ('')} />
      </nav>
      <IconButton ref={help.ref} icon="help" size="sm" className="s-help" label="Help and changelog" align="start"
        aria-haspopup="menu" aria-expanded={help.open} onClick={help.toggle} />
      {help.open && <HelpMenu anchor={help.anchor} onClose={help.close} />}
    </Sidebar>
  )
}

function PersonalSettings({ path, under }) {
  const item = PERSONAL_ITEMS.find(i => i.to === path) || PERSONAL_ITEMS[0]
  const [q, setQ] = useState('')
  const [drawer, setDrawer] = useState(false)
  const body = useRef(null)
  const close = () => navigate(under)
  const groups = filterGroups(PERSONAL, q.trim().toLowerCase())
  useEffect(() => { body.current?.scrollTo(0, 0); setDrawer(false) }, [path])
  return (
    <Dialog onClose={close} width={1020} label="Settings" className="ps" top="max(16px, calc((100dvh - 632px) / 3))" initialFocus={body}>
      <div className="ps-bar">
        <IconButton icon="sidebar" size="sm" label="Show settings navigation" aria-expanded={drawer} onClick={() => setDrawer(v => !v)} />
        {/* oxlint-disable-next-line outtrue/no-rebuilt-primitives */}
        <button type="button" className="ps-up" onClick={() => setDrawer(true)}><Icon name="sBack" />Preferences</button>
      </div>
      <div className={'ps-nav' + (drawer ? ' is-open' : '')}>
        <NavSearch value={q} onChange={setQ} inModal onEnter={() => { const first = groups[0]?.items[0]; if (first) navigate(first.to); return !!first }} />
        <nav className={'s-nav' + (q ? ' is-search' : '')} aria-label="Personal settings">
          <NavGroups groups={groups} current={item.id} query={q} onPick={() => setQ('')} />
        </nav>
      </div>
      {drawer && <div className="ps-drawer-scrim" onMouseDown={() => setDrawer(false)} />}
      <div ref={body} className="ps-body" tabIndex={-1}>
        <PersonalPage key={item.id} id={item.id} />
      </div>
      <IconButton className="ps-close" icon="close" size="sm" label="Close settings" onClick={close} />
    </Dialog>
  )
}

function PersonalPage({ id }) {
  switch (id) {
    case 'appearance': return <Appearance />
    case 'notifications': return <Notifications />
    case 'computer': return <ComputerSettings />
    case 'account': return <Account />
    default: return <Preferences />
  }
}

function Body({ section, id, query }) {
  switch (section) {
    case undefined: return <Overview />
    case 'workspace': return <Workspace openDelete={id === 'delete'} />
    case 'members': return id ? <MemberAccess id={id} /> : <Members />
    case 'teams': return id ? <TeamSettings id={id} /> : <Teams />
    case 'labels': return <Labels />
    case 'templates': return id ? <EditTemplate id={id} type={query.type} /> : <Templates />
    case 'connections': return id === 'gmail' ? <Gmail /> : id === 'email' ? <Email /> : id === 'telegram' ? <Telegram /> : <Connections />
    case 'agents': return id === 'legan' ? <AgentSetup /> : <Agents />
    case 'import': return id === 'map' ? <MapColumns /> : id === 'results' ? <ImportResults /> : <ImportPage />
    case 'billing': return id === 'plan' ? <PlanDetails /> : <Billing />
    case 'security': return <Security />
    case 'audit': return <AuditLog query={query} />
    case 'projects': return id === 'statuses' ? <FeaturePage id="project-statuses" /> : id === 'updates' ? <FeaturePage id="project-updates" /> : <FeaturePage id="project-statuses" />
    default:
      if (FEATURES[section]) return <FeaturePage id={section} />
      return (
        <div style={{ height: '100%' }}>
          <EmptyState title="Page not found" text="This settings page was moved or never existed.">
            <Button kind="primary" onClick={() => navigate('/settings')}>Back to settings</Button>
          </EmptyState>
        </div>
      )
  }
}

function Settings({ params, query, path }) {
  const { section, id } = params
  const panel = useRef(null)
  useEffect(() => { panel.current?.scrollTo(0, 0) }, [path])
  const up = parentOf(section, id)
  useHotkey('escape', () => navigate(up), { enabled: !!up })
  return (
    <Frame className="s-app" sidebar={<SettingsSidebar section={section} id={id} />}>
      <Panel className="s-main" bodyClassName="s-panel" bodyRef={panel}
        title={<a className="s-up" href={hrefTo('/settings')}><Icon name="sBack" />Settings</a>}>
        <Body key={path + '?' + new URLSearchParams(query).toString()} section={section} id={id} query={query} />
      </Panel>
    </Frame>
  )
}

export const routes = [
  { path: '/settings/preferences', area: 'settings', layout: 'modal', Component: PersonalSettings },
  { path: '/settings/appearance', area: 'settings', layout: 'modal', Component: PersonalSettings },
  { path: '/settings/notifications', area: 'settings', layout: 'modal', Component: PersonalSettings },
  { path: '/settings/agents/computer', area: 'settings', layout: 'modal', Component: PersonalSettings },
  { path: '/settings/account', area: 'settings', layout: 'modal', Component: PersonalSettings },
  { path: '/settings', area: 'settings', layout: 'bare', Component: Settings },
  { path: '/settings/:section', area: 'settings', layout: 'bare', Component: Settings },
  { path: '/settings/:section/:id', area: 'settings', layout: 'bare', Component: Settings },
]
