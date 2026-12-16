import workspace from './workspaceItems.json'

export let featurePages
export let SIDEBAR_ITEMS

// The entry calls this once with every src/pages/<area>/feature.json.
export function setFeaturePages(pages) {
  featurePages = pages
  SIDEBAR_ITEMS = [...workspace, ...pages.map(page => ({ ...page, key: 'feature:' + page.key }))]
}

export const HOME_VIEWS = {
  'My issues': '/issues', Home: '/workspace', Inbox: '/inbox', Work: '/workbench', Reviews: '/reviews',
}

// A hidden destination is still available from More. A disabled feature isn't.
export const sidebarItems = features => SIDEBAR_ITEMS.filter(item => features?.[item.key]?.enabled !== false)
