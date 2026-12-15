// A copied URL must open the page itself, even when copied from a workflow.
const pages = {
  issue: 'issue', team: 'team-overview', project: 'project-detail', initiative: 'initiative-detail',
  document: 'document-detail', documents: 'documents', view: 'saved-view', person: 'member-profile',
  review: 'review-detail', agent: 'agent', workbench: 'work-session',
}

function storyFor(path) {
  const section = path.split(/[/?]/)[1]
  if (Object.hasOwn(pages, section)) return 'pages--' + pages[section]
}

export function pageLink(path = location.hash.slice(1), href = location.href) {
  const url = new URL(href)
  const id = storyFor(path)
  if (id && url.searchParams.get('id')?.startsWith('pages-')) {
    url.search = new URLSearchParams({ id, viewMode: 'story', embed: 'true', shared: '1' })
  }
  url.hash = path
  return url.href
}

// Never carry the last story's hash into the next selection in the manager.
export function initialPage(fallback, href = location.href) {
  const { hash, searchParams } = new URL(href)
  const path = hash.slice(1)
  return searchParams.get('shared') === '1' && searchParams.get('id') === storyFor(path) ? path : fallback
}
