import workspace from './workspaceItems.json'
import { hiddenPath } from '../lib/available.js'

export let featurePages
export let SIDEBAR_ITEMS

export function setFeaturePages(pages) {
  featurePages = pages
  SIDEBAR_ITEMS = [...workspace, ...pages.map(page => ({ ...page, key: 'feature:' + page.key }))]
}

export const HOME_VIEWS = {
  'My issues': '/issues', 'Team issues': '/team/:team/issues', Home: '/workspace', Inbox: '/inbox', Work: '/workbench', Reviews: '/reviews',
}

export function homePath(state) {
  const chosen = HOME_VIEWS[state.settings.preferences.home]
  const path = chosen && !hiddenPath(chosen) ? chosen : '/issues'
  if (!path.includes(':team')) return path
  const team = state.teams.find(t => t.joined && !t.archived)
  return team ? path.replace(':team', team.id) : '/issues'
}

export const sidebarItems = features => SIDEBAR_ITEMS.filter(item => features?.[item.key]?.enabled !== false && !hiddenPath(item.to))
