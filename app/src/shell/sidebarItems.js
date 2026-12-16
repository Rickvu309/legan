import workspace from './workspaceItems.json'

// Load navigation before the store or any page components are initialized.
// Pages sort by their manifest's order; a page with a section shows under that heading in the Home sidebar.
export const featurePages = Object.values(import.meta.glob('../pages/*/feature.json', {
  eager: true, import: 'default',
})).sort((a, b) => (a.order ?? 0) - (b.order ?? 0))

export const SIDEBAR_ITEMS = [
  ...workspace,
  ...featurePages.map(page => ({ ...page, key: 'feature:' + page.key })),
]

export const HOME_VIEWS = {
  'My issues': '/issues', Home: '/workspace', Inbox: '/inbox', Work: '/workbench', Reviews: '/reviews',
}

// A hidden destination is still available from More. A disabled feature isn't.
export const sidebarItems = features => SIDEBAR_ITEMS.filter(item => features?.[item.key]?.enabled !== false)
