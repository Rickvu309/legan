import workspace from './workspaceItems.json'

export const SIDEBAR_ITEMS = workspace

export const HOME_VIEWS = {
  'My issues': '/issues', 'Team issues': '/team/:team/issues', Home: '/workspace', Inbox: '/inbox', Work: '/workbench', Reviews: '/reviews',
}

// Where the app opens: the person's default home view. Team issues opens their first team, as a new workspace does.
export function homePath(state) {
  const path = HOME_VIEWS[state.settings.preferences.home] || '/issues'
  if (!path.includes(':team')) return path
  const team = state.teams.find(t => t.joined && !t.archived)
  return team ? path.replace(':team', team.id) : '/issues'
}

// A hidden destination is still available from More. A disabled feature isn't.
export const sidebarItems = features => SIDEBAR_ITEMS.filter(item => features?.[item.key]?.enabled !== false)
