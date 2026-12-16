import { useEffect, useRef } from 'react'
import '../settings/icons.js'
import '../settings/settings.css'
import './icons.js'
import './setup.css'
import { Sidebar, Frame, Panel, Icon, EmptyState, Button, Text, useHotkey } from '../../design-system'
import { navigate } from '../../lib/router.js'
import { actions } from '../../shell/actions.js'
import feature from './feature.json'
import { useStore } from '../../lib/store.js'
import { STEPS, computerStatus, useGetStarted } from './model.js'
import { Overview } from './Overview.jsx'
import { Computer } from './Computer.jsx'
import { Accounts } from './Accounts.jsx'
import { Templates, TemplateDetail } from './Templates.jsx'
import { Guidelines } from './Guidelines.jsx'
import { Onboarding } from './Onboarding.jsx'
import { useLocalComputer } from './live.js'

/* "Back to app" returns to the last page outside setup and settings. */
let lastApp = null
const trackApp = () => {
  const p = location.hash.slice(1) || '/'
  if (p === '/' || /^\/(settings|login|signup|auth|beta\/setup|beta\/start)/.test(p)) return
  lastApp = p
}
trackApp()
addEventListener('hashchange', trackApp)
export const backToApp = () => navigate(lastApp || '/beta/tasks')

// First in the beta's sidebar section until every Get started item is done. Opens the checklist in Setup.
function GetStartedNav() {
  const { done, total } = useGetStarted()
  if (done === total) return null
  return (
    <a href="#/beta/setup" className="nav-item" aria-label={`Get started, ${done} of ${total} done`}>
      <Icon name="sparkle" /><Text tone="inherit" truncate>Get started</Text><span className="count">{done}/{total}</span>
    </a>
  )
}
actions.sectionTop[feature.section] = GetStartedNav
// A new workspace opens on the start guide until it is done, then on Tasks.
actions.leadHome = s => s.betaSetup.onboarding.step === 'done' ? '/beta/tasks' : '/beta/start'

const NAV = [
  { id: 'overview', label: 'Overview', icon: 'sOverview', to: '/beta/setup' },
  { id: 'computer', label: 'Computer', icon: 'bsComputer', to: '/beta/setup/computer' },
  { id: 'accounts', label: 'Accounts', icon: 'connection', to: '/beta/setup/accounts' },
  { id: 'templates', label: 'Templates', icon: 'documents', to: '/beta/setup/templates' },
  { id: 'guidelines', label: 'Writing guidelines', icon: 'edit', to: '/beta/setup/guidelines' },
]

function SetupSidebar({ section }) {
  const onboarding = useStore(s => s.betaSetup.onboarding)
  const status = useStore(s => computerStatus(s.betaSetup.computer))
  const cur = section || 'overview'
  const at = STEPS.indexOf(onboarding.step)
  return (
    <Sidebar id="setup" className="s-side" label="Setup">
      <a href="#/beta/tasks" className="s-back" onClick={e => { e.preventDefault(); backToApp() }}><Icon name="back" />Back to app</a>
      <nav className="s-nav flat" aria-label="Setup sections">
        <div className="s-group">Setup</div>
        {NAV.map(i => (
          <a key={i.id} href={'#' + i.to} className="s-item" aria-current={cur === i.id ? 'page' : undefined}>
            <span className="s-ico"><Icon name={i.icon} /></span>{i.label}
            {i.id === 'computer' && <span className={'bs-dot ' + status} aria-label={status === 'online' ? 'Online' : 'Not online'} role="img" />}
          </a>
        ))}
        <div className="s-group">Get started</div>
        <a href="#/beta/start" className="s-item">
          <span className="s-ico"><Icon name="sparkle" /></span>Start guide
          <span className="hint">{at < 0 ? 'Done' : `Step ${at + 1} of ${STEPS.length}`}</span>
        </a>
        <a href="#/settings" className="s-item">
          <span className="s-ico"><Icon name="railSettings" /></span>Workspace settings
        </a>
      </nav>
    </Sidebar>
  )
}

function Body({ section, id }) {
  switch (section) {
    case undefined: return <Overview />
    case 'computer': return <Computer />
    case 'accounts': return <Accounts />
    case 'templates': return id ? <TemplateDetail id={id} /> : <Templates />
    case 'guidelines': return <Guidelines />
    default:
      return (
        <div style={{ height: '100%' }}>
          <EmptyState title="Page not found" text="This setup page was moved or never existed.">
            <Button kind="primary" onClick={() => navigate('/beta/setup')}>Back to setup</Button>
          </EmptyState>
        </div>
      )
  }
}

function Setup({ params, path }) {
  const { section, id } = params
  useLocalComputer()
  const panel = useRef(null)
  useEffect(() => { panel.current?.scrollTo(0, 0) }, [path])
  useHotkey('escape', () => {
    if (id) navigate('/beta/setup/' + section)
    else backToApp()
  })
  return (
    <Frame className="s-app bs-app" sidebar={<SetupSidebar section={section} />}>
      <Panel bodyClassName="s-panel" bodyRef={panel}>
        <Body key={path} section={section} id={id} />
      </Panel>
    </Frame>
  )
}

export const routes = [
  { path: '/beta/setup', area: 'settings', layout: 'bare', Component: Setup },
  { path: '/beta/setup/:section', area: 'settings', layout: 'bare', Component: Setup },
  { path: '/beta/setup/:section/:id', area: 'settings', layout: 'bare', Component: Setup },
  { path: '/beta/start', area: 'settings', layout: 'bare', Component: Onboarding },
]
