import workspace from './workspaceItems.json'

export let featurePages
export let SIDEBAR_ITEMS

export function setFeaturePages(pages) {
  featurePages = pages
  SIDEBAR_ITEMS = [...workspace, ...pages.map(page => ({ ...page, key: 'feature:' + page.key }))]
}

export const HOME_VIEWS = {
  'My issues': '/issues', Home: '/workspace', Inbox: '/inbox', Work: '/workbench', Reviews: '/reviews',
}

export const sidebarItems = features => SIDEBAR_ITEMS.filter(item => features?.[item.key]?.enabled !== false)
