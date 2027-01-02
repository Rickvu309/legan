import { useHotkey, Panel, EmptyState, Button } from '../../design-system/index.ts'
import './icons.ts'
import './org.css'
import { actions } from '../../shell/actions.ts'
import { useStore } from '../../lib/store.ts'
import { available, officeOpen } from '../../lib/available.ts'
import { navigate } from '../../lib/router.ts'
import { homeMenu, moreMenu, teamMenu, teamItems, toggleTeamFavorite } from './Sidebar.tsx'
import { showShortcuts, showHelp, openPicker, NotFound } from './Misc.tsx'
import { logOut } from '../workspace/WorkspaceMenu.tsx'
import { getRoute } from '../../lib/router.ts'
import { getState } from '../../lib/store.ts'
import { Views, ViewPage } from './Views.tsx'
import { Automations, AutomationPage, AutomationForm } from './Automations.tsx'
import { Members, Person, Invitation } from './Members.tsx'
import { setMembership, Teams } from './Teams.tsx'
import { TeamHome } from './TeamHome.tsx'
import { TeamDoor } from './TeamDoor.tsx'

type AutomationRouteProps = { params: { id: string }; path: string; query: Record<string, string> }

actions.homeMenu = homeMenu
actions.moreMenu = moreMenu
actions.teamMenu = teamMenu
actions.teamItems = teamItems
actions.TeamDoor = TeamDoor
actions.joinTeam = team => setMembership(team, { id: getState().session.me }, true)
actions.toggleTeamFavorite = toggleTeamFavorite
actions.shortcuts = showShortcuts
actions.help = showHelp
actions.NotFound = NotFound

const sidebarTeams = () => getState().teams.filter(t => t.pinned && t.joined && !t.archived).sort((a, b) => a.name.localeCompare(b.name))

function currentTeam() {
  const { teams } = getState()
  const [, area, id] = getRoute().path.split('/')
  const key = area === 'issue' && id?.split('-')[0]
  const mine = teams.filter(t => t.joined && !t.archived)
  return mine.find(t => (area === 'team' && t.id === id) || (key && t.key === key)) || sidebarTeams()[0] || mine[0]
}
const toTeam = (path: string) => { const team = currentTeam(); navigate(team ? '/team/' + team.id + path : '/teams') }

export function Host() {
  useHotkey('?', showHelp)
  useHotkey('mod+/', showShortcuts, { allowInInput: true })
  useHotkey('alt+shift+q', logOut)
  return useStore(officeOpen) ? <OfficeKeys /> : null
}

function OfficeKeys() {
  useHotkey('g m', () => navigate('/issues'))
  useHotkey('g n', () => navigate('/initiatives'))
  useHotkey('g p', () => navigate('/projects'))
  useHotkey('g u', () => navigate('/views'))
  useHotkey('g l', () => navigate('/automations'), { enabled: available('automations') })
  useHotkey('g t', () => toTeam('/triage'))
  useHotkey('g a', () => toTeam('/issues?tab=active'))
  useHotkey('g b', () => toTeam('/issues?tab=backlog'))
  useHotkey('g e', () => toTeam('/issues?tab=all'))
  useHotkey(['o f', 'o t', 'o p', 'o d', 'o v', 'o u'], e => openPicker(e.key.toLowerCase()))
  useHotkey(Array.from({ length: 9 }, (_, i) => 'mod+shift+' + (i + 1)), e => {
    const team = sidebarTeams()[Number(e.code.slice(-1)) - 1]
    if (team) navigate('/team/' + team.id)
  })
  return null
}

function AutomationRoute(props: AutomationRouteProps) {
  const { path, query } = props
  const settings = useStore(s => s.settings.features?.automations)
  const admin = useStore(s => s.people.find(p => p.id === s.session.me)?.role === 'Admin')
  const create = settings?.who !== 'Admins only' || admin
  if (settings?.enabled === false || (!create && path === '/automation/new')) {
    return (
      <Panel title="Automations">
        <EmptyState title={settings?.enabled === false ? 'Automations are off for this workspace' : 'Only admins can create automations'}>
          {admin && <Button onClick={() => navigate('/settings/automations')}>Manage automations</Button>}
        </EmptyState>
      </Panel>
    )
  }
  if (path === '/automation/new') return <AutomationForm key={new URLSearchParams(query).toString()} query={query} />
  return path === '/automations' ? <Automations canCreate={create} /> : <AutomationPage {...props} />
}

export const routes = [
  { path: '/views', area: 'home', layout: 'home', Component: Views },
  { path: '/view/:id', area: 'home', layout: 'home', Component: ViewPage },
  { path: '/automations', area: 'home', layout: 'home', Component: AutomationRoute },
  { path: '/automation/new', area: 'home', layout: 'home', Component: AutomationRoute },
  { path: '/automation/:id', area: 'home', layout: 'home', Component: AutomationRoute },
  { path: '/members', area: 'home', layout: 'home', Component: Members },
  { path: '/person/:id', area: 'home', layout: 'home', Component: Person },
  { path: '/invitation/:id', area: 'home', layout: 'home', Component: Invitation },
  { path: '/teams', area: 'home', layout: 'home', Component: Teams },
  { path: '/team/:id', area: 'home', layout: 'home', Component: TeamHome },
]
