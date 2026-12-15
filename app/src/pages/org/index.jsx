import { useHotkey } from '../../design-system'
import './icons.js'
import './org.css'
import { actions } from '../../shell/actions.js'
import { navigate } from '../../lib/router.js'
import { homeMenu, moreMenu } from './Sidebar.jsx'
import { showShortcuts, NotFound } from './Misc.jsx'
import { Views, ViewPage } from './Views.jsx'
import { Automations, AutomationPage, AutomationForm } from './Automations.jsx'
import { Members, Person, Invitation } from './Members.jsx'
import { Teams, TeamHome } from './Teams.jsx'

actions.homeMenu = homeMenu
actions.moreMenu = moreMenu
actions.shortcuts = showShortcuts
actions.NotFound = NotFound

export function Host() {
  useHotkey('?', showShortcuts)
  useHotkey('g m', () => navigate('/issues'))
  return null
}

const r = (path, Component) => ({ path, area: 'home', layout: 'home', Component })

export const routes = [
  r('/views', Views),
  r('/view/:id', ViewPage),
  r('/automations', Automations),
  r('/automation/new', AutomationForm),
  r('/automation/:id', AutomationPage),
  r('/members', Members),
  r('/person/:id', Person),
  r('/invitation/:id', Invitation),
  r('/teams', Teams),
  r('/team/:id', TeamHome),
]
