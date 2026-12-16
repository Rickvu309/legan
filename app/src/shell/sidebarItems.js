import workspace from './workspaceItems.json'

// Load navigation before the store or any page components are initialized.
export const featurePages = Object.values(import.meta.glob('../pages/*/feature.json', {
  eager: true, import: 'default',
}))

export const SIDEBAR_ITEMS = [
  ...workspace,
  ...featurePages.map(page => ({ ...page, key: 'feature:' + page.key })),
]

export const HOME_VIEWS = {
  'My issues': '/issues', Home: '/workspace', Inbox: '/inbox', Work: '/workbench', Reviews: '/reviews',
}

// A hidden destination is still available from More. A disabled feature isn't.
export const sidebarItems = features => SIDEBAR_ITEMS.filter(item => features?.[item.key]?.enabled !== false)
