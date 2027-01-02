import { useEffect, useRef, type RefObject } from 'react'
import type { ComponentProps } from 'react'
import './icons.ts'
import './settings.css'
import { Crumbs, Panel, Icon, EmptyState, Button, useHotkey } from '../../design-system/index.ts'
import { actions } from '../../shell/actions.ts'
import { hrefTo, navigate } from '../../lib/router.ts'
import { useStore } from '../../lib/store.ts'
import { officeOpen } from '../../lib/available.ts'
import { CONNECTED, crumbsAt, mayOpen, shownGroups } from './entries.ts'
import { AccountSidebar } from './AccountSidebar.tsx'
import { SettingsSidebar } from './SettingsSidebar.tsx'
import { CrumbsAbove } from './kit.tsx'
import { NotYours } from './NotYours.tsx'
import { Overview } from './overview.tsx'
import { Account, Appearance, Notifications, Preferences, Workspace } from './personal.tsx'
import { TeamSettings } from './people.tsx'
import { Labels, openLabel } from './labels.tsx'
import { Templates, EditTemplate } from './templates.tsx'
import { Connections, Gmail } from './connections.tsx'
import { Agents, AgentSetup } from './agents.tsx'
import { askAddress, learnAddress, useAgentAddress } from './agentConnections.ts'
import { ConnectedAgents } from './connectedAgents.tsx'
import { ComputerRows, ComputerSettings, ComputerState, ModelsAndPermissions } from './computers.tsx'
import { SharedComputers } from './sharedList.tsx'
import { MySources } from './mySources.tsx'
import { WhatGoesWhere } from './whatGoesWhere.tsx'
import { OneComputer } from './oneComputer.tsx'
import { HubReachOf } from './otherComputers.tsx'
import { ComputersPlace } from './computerFacts.ts'
import { openAddComputer } from './addComputer.tsx'
import { Readable } from './readable.tsx'
import { Email, Telegram } from './channelPages.tsx'
import { FeedingChannels } from './remoteChannelPages.tsx'
import { ImportPage, MapColumns, ImportResults } from './importing.tsx'
export { ImportWorker as Host } from './importing.tsx'
import { Billing, PlanDetails } from './billing.tsx'
import { Security, AuditLog } from './security.tsx'
import { FEATURES, FeaturePage } from './features.tsx'

type RouteProps = { params: Record<string, string>; query: Record<string, string>; path: string }

actions.addComputer = openAddComputer
actions.editLabel = openLabel
const PARTS = { computers: ComputerRows, shared: SharedComputers, ai: MySources, work: WhatGoesWhere, models: ModelsAndPermissions }
actions.Computers = ({ at, id }) => {
  if (at.part === 'hub') return id && <ComputersPlace value={at}><HubReachOf id={id} /></ComputersPlace>
  const Part = at.part ? PARTS[at.part] : ComputerSettings
  return <ComputersPlace value={at}>{id ? <OneComputer id={id} /> : <Part />}</ComputersPlace>
}
actions.ComputerState = ({ computer }) => <Readable computer={computer} instead={null}><ComputerState computer={computer} /></Readable>
actions.FeedingChannels = FeedingChannels

function parentOf(section: string | undefined, id: string | undefined): string | null {
  if (!section) return null
  if (section === 'audit') return '/settings/security'
  if (section === 'teams') return '/teams'
  if (id) return '/settings/' + section
  return null
}

const FEATURE_PAGES: Partial<Record<string, unknown>> = FEATURES
const isFeature = (section: string): section is ComponentProps<typeof FeaturePage>['id'] => !!FEATURE_PAGES[section]

actions.sidebars['settings'] = SettingsSidebar
actions.sidebars['account'] = AccountSidebar
actions.crumbsAt = crumbsAt

const closed = () => learnAddress(null)

function ConnectedPage({ panel }: { panel: RefObject<HTMLDivElement | null> }) {
  const address = useAgentAddress()
  if (!address) return <div aria-busy="true" />
  if (address !== 'failed') return <ConnectedAgents address={address} panel={panel} onClosed={closed} />
  return <EmptyState title="Couldn’t load this page" text="Check your connection, then try again." action={<Button onClick={askAddress}>Try again</Button>} />
}

function Body({ section, id, query, panel }: { panel: RefObject<HTMLDivElement | null>; section: string | undefined; id: string | undefined; query: Record<string, string> }) {
  const imports = useStore(s => mayOpen('import', s))
  const connects = useStore(s => mayOpen('connections', s))
  const factory = useStore(s => mayOpen('factory', s))
  const office = useStore(officeOpen)
  const agents = useAgentAddress()
  if (section === 'import' && !imports && !office) return <NotYours text="Only the workspace owner can import." />
  const isClosed = (section === 'import' && !imports) || (section === CONNECTED && agents === null)
  switch (isClosed ? 'none' : section) {
    case undefined: return <Overview />
    case 'preferences': return <Preferences />
    case 'appearance': return <Appearance />
    case CONNECTED: return <ConnectedPage panel={panel} />
    case 'notifications': return <Notifications />
    case 'account': return <Account />
    case 'workspace': return <Workspace openDelete={id === 'delete'} />
    case 'teams': return id && <TeamSettings id={id} />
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
      if (section === 'factory' && !factory) return <NotYours text="Only the workspace owner can manage Software factory settings." />
      if (section && isFeature(section)) return <FeaturePage id={section} />
      return (
        <div style={{ height: '100%' }}>
          <EmptyState title="Page not found"
            action={<Button kind="primary" onClick={() => navigate('/settings')}>Back to settings</Button>} />
        </div>
      )
  }
}

const BELOW: Partial<Record<string, string>> = { 'import/map': 'Map columns', 'import/results': 'Results', 'agents/legan': 'Legan', 'billing/plan': 'Plan', audit: 'Audit log' }

function Title({ path, section, id }: { path: string; section: string | undefined; id: string | undefined }) {
  const workspace = useStore(s => s.workspace)
  const team = useStore(s => section === 'teams' && id ? s.teams.find(t => t.id === id)?.name ?? 'Not found' : undefined)
  const below = team ?? BELOW[[section, id].filter(Boolean).join('/')]
  const crumbs = crumbsAt(path, { workspace, officeClosed: true }, below)
  return <Crumbs items={crumbs.length ? crumbs : [{ label: 'Settings', to: '/settings' }, { label: 'Not found' }]} />
}

function Settings({ params, query, path }: RouteProps) {
  const { section, id } = params
  const office = useStore(officeOpen)
  const first = useStore(s => !section && !officeOpen(s) ? shownGroups(s)[0]!.items[0]!.to : null)
  useEffect(() => { if (first) navigate(first, { replace: true }) }, [first])
  const panel = useRef<HTMLDivElement>(null)
  useEffect(() => { panel.current?.scrollTo(0, 0) }, [path])
  const up = parentOf(section, id)
  useHotkey('escape', () => navigate(up!), { enabled: !!up })
  const { PageBoundary } = actions
  const at = path + '?' + new URLSearchParams(query).toString()
  const body = first ? null : <CrumbsAbove value={!office}><Body key={at} section={section} id={id} query={query} panel={panel} /></CrumbsAbove>
  return (
    <Panel className={office ? 's-main' : 'account-page'} bodyClassName="s-panel" bodyRef={panel}
      title={office ? <a className="s-up" href={hrefTo('/settings')}><Icon name="sBack" />Settings</a> : <Title path={path} section={section} id={id} />}>
      {PageBoundary ? <PageBoundary at={at}>{body}</PageBoundary> : body}
    </Panel>
  )
}

const channelPage = (name: string, Channel: typeof Email) => function ChannelPage() {
  useHotkey('escape', () => navigate('/bot'))
  const connects = useStore(s => mayOpen('email', s))
  return <Panel title={<Crumbs items={[{ label: 'Bot', to: '/bot' }, { label: name }]} />} bodyClassName="s-panel">{connects ? <Channel /> : <NotYours />}</Panel>
}

export const routes = [
  { path: '/bot/email', area: 'home', layout: 'bot', Component: channelPage('Email', Email) },
  { path: '/bot/telegram', area: 'home', layout: 'bot', Component: channelPage('Telegram', Telegram) },
  { path: '/settings', area: 'settings', layout: 'settings', Component: Settings },
  { path: '/settings/:section', area: 'settings', layout: 'settings', Component: Settings },
  { path: '/settings/:section/:id', area: 'settings', layout: 'settings', Component: Settings },
]
