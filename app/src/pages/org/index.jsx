import { useHotkey, Panel, EmptyState, Button } from '../../design-system'
import './icons.js'
import './org.css'
import { actions } from '../../shell/actions.js'
import { useStore } from '../../lib/store.js'
import { navigate } from '../../lib/router.js'
import { homeMenu, moreMenu, teamMenu } from './Sidebar.jsx'
import { showShortcuts, NotFound } from './Misc.jsx'
import { Views, ViewPage } from './Views.jsx'
import { Automations, AutomationPage, AutomationForm } from './Automations.jsx'
import { Members, Person, Invitation } from './Members.jsx'
import { Teams } from './Teams.jsx'
import { TeamHome } from './TeamHome.jsx'

actions.homeMenu = homeMenu
actions.moreMenu = moreMenu
actions.teamMenu = teamMenu
actions.shortcuts = showShortcuts
actions.NotFound = NotFound

export function Host() {
  useHotkey('?', showShortcuts)
  useHotkey('g m', () => navigate('/issues'))
  return null
}

const r = (path, Component) => ({ path, area: 'home', layout: 'home', Component })

function AutomationRoute(props) {
  const { path, query } = props
  const settings = useStore(s => s.settings.features?.automations)
  const admin = useStore(s => s.people.find(p => p.id === s.session.me)?.role === 'Admin')
  const create = settings?.who !== 'Admins only' || admin
  if (settings?.enabled === false || (!create && path === '/automation/new')) {
    return (
      <Panel title="Automations">
        <EmptyState icon="orgAuto" title={settings?.enabled === false ? 'Automations are off for this workspace' : 'Only admins can create automations'}>
          {admin && <Button onClick={() => navigate('/settings/automations')}>Manage automations</Button>}
        </EmptyState>
      </Panel>
    )
  }
  if (path === '/automation/new') return <AutomationForm key={new URLSearchParams(query).toString()} query={query} />
  return path === '/automations' ? <Automations canCreate={create} /> : <AutomationPage {...props} />
}

export const routes = [
  r('/views', Views),
  r('/view/:id', ViewPage),
  r('/automations', AutomationRoute),
  r('/automation/new', AutomationRoute),
  r('/automation/:id', AutomationRoute),
  r('/members', Members),
  r('/person/:id', Person),
  r('/invitation/:id', Invitation),
  r('/teams', Teams),
  r('/team/:id', TeamHome),
]
