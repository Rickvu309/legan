import { useHotkey, Panel, EmptyState, Button } from '../../design-system'
import './icons.js'
import './org.css'
import { actions } from '../../shell/actions.js'
import { useStore } from '../../lib/store.js'
import { navigate } from '../../lib/router.js'
import { homeMenu, moreMenu, teamMenu, teamItems, toggleTeamFavorite } from './Sidebar.jsx'
import { showShortcuts, showHelp, openPicker, NotFound } from './Misc.jsx'
import { logOut } from '../workspace/WorkspaceMenu.jsx'
import { getRoute } from '../../lib/router.js'
import { getState } from '../../lib/store.js'
import { Views, ViewPage } from './Views.jsx'
import { Automations, AutomationPage, AutomationForm } from './Automations.jsx'
import { Members, Person, Invitation } from './Members.jsx'
import { Teams } from './Teams.jsx'
import { TeamHome } from './TeamHome.jsx'

actions.homeMenu = homeMenu
actions.moreMenu = moreMenu
actions.teamMenu = teamMenu
actions.teamItems = teamItems
actions.toggleTeamFavorite = toggleTeamFavorite
actions.shortcuts = showShortcuts
actions.help = showHelp
actions.NotFound = NotFound

// The teams in the sidebar, in its order
const sidebarTeams = () => getState().teams.filter(t => t.pinned && t.joined && !t.archived).sort((a, b) => a.name.localeCompare(b.name))

// The team a team chord (G then T, A, B, E) means: the one on screen, else the first in the sidebar.
function currentTeam() {
  const { teams } = getState()
  const [, area, id] = getRoute().path.split('/')
  const key = area === 'issue' && id?.split('-')[0]
  const mine = teams.filter(t => t.joined && !t.archived)
  return mine.find(t => (area === 'team' && t.id === id) || (key && t.key === key)) || sidebarTeams()[0] || mine[0]
}
const toTeam = path => { const team = currentTeam(); navigate(team ? '/team/' + team.id + path : '/teams') }

// Linear's global keys: ? opens Help in the command menu, Ctrl / the shortcuts panel, G then a letter goes somewhere.
export function Host() {
  useHotkey('?', showHelp)
  useHotkey('mod+/', showShortcuts, { allowInInput: true })
  useHotkey('g m', () => navigate('/issues'))
  useHotkey('g n', () => navigate('/initiatives'))
  useHotkey('g p', () => navigate('/projects'))
  useHotkey('g u', () => navigate('/views'))
  useHotkey('g l', () => navigate('/automations'))
  useHotkey('g t', () => toTeam('/triage'))
  useHotkey('g a', () => toTeam('/issues?tab=active'))
  useHotkey('g b', () => toTeam('/issues?tab=backlog'))
  useHotkey('g e', () => toTeam('/issues?tab=all'))
  useHotkey(['o f', 'o t', 'o p', 'o d', 'o v', 'o u'], e => openPicker(e.key.toLowerCase()))
  useHotkey('alt+shift+q', logOut)
  // Linear: Ctrl ⇧ 1 to 9 open the sidebar's teams in order
  useHotkey(Array.from({ length: 9 }, (_, i) => 'mod+shift+' + (i + 1)), e => {
    const team = sidebarTeams()[Number(e.code.slice(-1)) - 1]
    if (team) navigate('/team/' + team.id)
  })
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
