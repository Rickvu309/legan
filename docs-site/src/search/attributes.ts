import type { PageNode, Tab, TreeNode } from '../page/types.ts'

const holds = (node: TreeNode, url: string): boolean =>
  node.type === 'page' ? node.url === url : node.type === 'folder' && node.children.some(child => holds(child, url))

export function searchAttributes(tab: Tab, page: PageNode) {
  const group = tab.children.find(node => node.type === 'folder' && holds(node, page.url))
  return {
    'data-pagefind-body': '',
    'data-pagefind-filter': `tab:${tab.label}`,
    ...(group?.type === 'folder' ? { 'data-pagefind-meta': `group:${group.title}` } : {}),
  }
}
