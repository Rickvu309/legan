import workspace from './workspaceItems.json'

export const SIDEBAR_ITEMS = workspace

export const HOME_VIEWS = {
  'My issues': '/issues', Home: '/workspace', Inbox: '/inbox', Work: '/workbench', Reviews: '/reviews',
}

// Where the app opens: the person's default home view.
export const homePath = state => HOME_VIEWS[state.settings.preferences.home] || '/issues'

// A hidden destination is still available from More. A disabled feature isn't.
export const sidebarItems = features => SIDEBAR_ITEMS.filter(item => features?.[item.key]?.enabled !== false)
