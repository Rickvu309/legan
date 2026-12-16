import { useEffect, useMemo, useRef, useState } from 'react'
import './icons.js'
import './settings.css'
import { Input, Sidebar, Frame, Panel, Icon, EmptyState, Button, useHotkey } from '../../design-system'
import { navigate } from '../../lib/router.js'
import { useStore } from '../../lib/store.js'
import { Overview } from './overview.jsx'
import { Account, Notifications, Preferences, Workspace } from './personal.jsx'
import { Members, MemberAccess, Teams } from './people.jsx'
import { Labels } from './labels.jsx'
import { Templates, EditTemplate } from './templates.jsx'
import { Connections, Gmail } from './connections.jsx'
import { Agents, AgentSetup } from './agents.jsx'
import { Computer } from './thisComputer.jsx'
import { Email, Telegram } from './channelPages.jsx'
import { ImportPage, MapColumns, ImportResults } from './importing.jsx'
export { ImportWorker as Host } from './importing.jsx'
import { Billing, PlanDetails } from './billing.jsx'
import { Security, AuditLog } from './security.jsx'
import { FEATURES, FeaturePage } from './features.jsx'

/* "Back to app" returns to the last page outside settings. */
let lastApp = null
const trackApp = () => {
  const p = location.hash.slice(1) || '/'
  if (p === '/' || /^\/(settings|login|signup|auth)/.test(p)) return
  lastApp = p
}
trackApp()
addEventListener('hashchange', trackApp)
export const backToApp = () => navigate(lastApp || '/issues')

const NAV = [
  { items: [{ id: 'overview', label: 'Overview', icon: 'sOverview', to: '/settings', words: 'home summary' }] },
  { group: 'Account', items: [
    { id: 'account', label: 'Profile', icon: 'sAccount', to: '/settings/account', words: 'account profile avatar email name username sessions sign out' },
    { id: 'preferences', label: 'Preferences', icon: 'sPrefs', to: '/settings/preferences', words: 'theme language time format first day week display names home view sources' },
    { id: 'notifications', label: 'Notifications', icon: 'sNotif', to: '/settings/notifications', words: 'digest email desktop alerts mentions' },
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
    { id: 'computer', label: 'This computer', icon: 'sComputer', to: '/settings/agents/computer', words: 'claude code codex worker model sandbox device' },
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

const TEAM_ICON = { mkt: 'teamMarketing', cl: 'teamClient', fin: 'finance', ops: 'teamOps' }

function activeNav(section, id) {
  if (!section) return 'overview'
  if (section === 'workspace') return 'general'
  if (section === 'audit') return 'security'
  if (section === 'connections') return ['gmail', 'email', 'telegram'].includes(id) ? id : 'connections'
  if (section === 'agents' && id === 'computer') return 'computer'
  if (section === 'projects') return id === 'updates' ? 'project-updates' : 'project-statuses'
  return section
}

function parentOf(section, id) {
  if (!section) return null
  if (section === 'audit') return '/settings/security'
  if (id) return '/settings/' + section
  return null
}

function SettingsSidebar({ section, id }) {
  const teams = useStore(s => s.teams)
  const [q, setQ] = useState('')
  const input = useRef(null)
  const cur = activeNav(section, id)
  const t = q.trim().toLowerCase()
  const teamItems = useMemo(() => teams.filter(x => x.joined !== false && !x.archived).map(x => ({ id: 'team-' + x.id, label: x.name, icon: TEAM_ICON[x.id] || 'teamClient', to: '/team/' + x.id, words: 'team' })), [teams])
  const groups = useMemo(() => {
    const all = [...NAV, { group: 'Your teams', items: teamItems }]
    if (!t) return all
    return all.map(g => ({ ...g, items: g.items.filter(i => (i.label + ' ' + (i.words || '')).toLowerCase().includes(t)) })).filter(g => g.items.length)
  }, [t, teamItems])
  const first = groups[0]?.items[0]
  return (
    <Sidebar id="settings" className="s-side" label="Settings">
      <a href="#/issues" className="s-back" onClick={e => { e.preventDefault(); backToApp() }}><Icon name="back" />Back to app</a>
      <label className="s-search">
        <Icon name="search16" />
        <Input bare ref={input} value={q} placeholder="Search…" aria-label="Search settings" spellCheck={false}
          onChange={e => setQ(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (q) setQ(''); else input.current.blur() }
            else if (e.key === 'Enter' && first) { navigate(first.to); setQ(''); input.current.blur() }
          }} />
        {q && <button type="button" className="clear" aria-label="Clear search" onClick={() => { setQ(''); input.current.focus() }}><Icon name="close" size={12} /></button>}
      </label>
      <nav className="s-nav" aria-label="Settings sections" style={t ? { marginTop: 22 } : undefined}>
        {groups.map((g, gi) => (
          <div key={g.group || 'top'}>
            {g.group && <div className="s-group">{g.group}</div>}
            {g.items.map(i => (
              <a key={i.id} href={'#' + i.to} className="s-item" aria-current={cur === i.id ? 'page' : undefined} onClick={() => setQ('')}>
                <span className="s-ico"><Icon name={i.icon} /></span>{i.label}
              </a>
            ))}
          </div>
        ))}
        {groups.length === 0 && <div className="s-none">No results for “{q}”</div>}
      </nav>
    </Sidebar>
  )
}

function Body({ section, id, query }) {
  switch (section) {
    case undefined: return <Overview />
    case 'account': return <Account />
    case 'notifications': return <Notifications />
    case 'preferences': return <Preferences />
    case 'workspace': return <Workspace openDelete={id === 'delete'} />
    case 'members': return id ? <MemberAccess id={id} /> : <Members />
    case 'teams': return <Teams />
    case 'labels': return <Labels />
    case 'templates': return id ? <EditTemplate id={id} type={query.type} /> : <Templates />
    case 'connections': return id === 'gmail' ? <Gmail /> : id === 'email' ? <Email /> : id === 'telegram' ? <Telegram /> : <Connections />
    case 'agents': return id === 'legan' ? <AgentSetup /> : id === 'computer' ? <Computer /> : <Agents />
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
  useHotkey('escape', () => {
    const up = parentOf(section, id)
    if (up) navigate(up)
    else backToApp()
  })
  return (
    <Frame className="s-app" sidebar={<SettingsSidebar section={section} id={id} />}>
      <Panel bodyClassName="s-panel" bodyRef={panel}>
        <Body key={path + '?' + new URLSearchParams(query).toString()} section={section} id={id} query={query} />
      </Panel>
    </Frame>
  )
}

export const routes = [
  { path: '/settings', area: 'settings', layout: 'bare', Component: Settings },
  { path: '/settings/:section', area: 'settings', layout: 'bare', Component: Settings },
  { path: '/settings/:section/:id', area: 'settings', layout: 'bare', Component: Settings },
]
