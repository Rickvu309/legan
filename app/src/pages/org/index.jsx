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

// "?" opens the shortcuts dialog; "g m" goes to My issues.
let lastG = 0
if (window.__orgKeys) removeEventListener('keydown', window.__orgKeys)
window.__orgKeys = e => {
  if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return
  if (e.target.closest?.('input,textarea,select,[contenteditable=true]')) return
  if (e.key === '?') { if (!document.querySelector('.scrim')) { e.preventDefault(); showShortcuts() } return }
  const k = e.key.toLowerCase()
  if (k === 'm' && Date.now() - lastG < 1200 && !document.querySelector('.scrim, .popover')) { e.preventDefault(); lastG = 0; navigate('/issues'); return }
  lastG = k === 'g' ? Date.now() : 0
}
addEventListener('keydown', window.__orgKeys)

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
