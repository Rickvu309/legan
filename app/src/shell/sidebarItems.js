import workspace from './workspaceItems.json'

// Load navigation before the store or any page components are initialized.
export const featurePages = Object.values(import.meta.glob('../pages/*/feature.json', {
  eager: true, import: 'default',
}))

export const SIDEBAR_ITEMS = [
  ...workspace,
  ...featurePages.map(page => ({ ...page, key: 'feature:' + page.key })),
]
