// A copied URL must open the page itself, even when copied from a workflow.
const pages = {
  workspace: 'workspace-home', issues: 'my-issues', issue: 'issue', team: 'team-overview', teams: 'teams',
  project: 'project-detail', projects: 'projects', initiative: 'initiative-detail', initiatives: 'initiatives',
  document: 'document-detail', documents: 'documents', library: 'library', view: 'saved-view', views: 'views',
  automation: 'automation-detail', automations: 'automations', person: 'member-profile', members: 'members', invitation: 'members',
  review: 'review-detail', reviews: 'reviews', agent: 'agent-profile', workbench: 'work', inbox: 'inbox',
  search: 'search', settings: 'settings',
}

function storiesFor(path) {
  const [route, query] = path.split('?')
  const [, section, id, area] = route.split('/')
  if (!Object.hasOwn(pages, section)) return []
  const params = new URLSearchParams(query)
  let story = pages[section]
  if (section === 'team' && area === 'issues') story = params.get('view') === 'board' ? 'marketing-board' : 'marketing-issues'
  if (section === 'team' && (area === 'projects' || area === 'documents')) story = area
  if (section === 'team' && area === 'triage') story = 'triage'
  if (section === 'workbench' && id) story = 'work-session'
  if (section === 'inbox' && id) story = 'inbox-issue'
  if (section === 'project' && params.get('tab') === 'issues') story = 'project-issues'
  if (section === 'search' && params.has('q')) story = 'search-results'
  if (section === 'settings' && ['labels', 'members', 'teams', 'templates', 'account', 'billing', 'import'].includes(id)) story += '-' + id
  // Dedicated tab examples keep accepting links copied before they existed.
  const tab = params.get('tab')
  let example
  if (section === 'team' && (area === 'projects' || area === 'documents')) example = 'team-' + area
  if (section === 'team' && !area && ['documents', 'automations'].includes(tab)) example = 'team-' + tab
  if (section === 'workspace' && tab === 'documents') example = 'workspace-documents'
  if (section === 'documents' && !id && tab === 'mine') example = 'my-documents'
  if (section === 'documents' && !id && tab === 'shared') example = 'shared-with-me'
  if (section === 'project' && ['activity', 'updates'].includes(tab)) example = 'project-activity'
  return [example, story].filter(Boolean).map(name => 'pages--' + name)
}

export function pageLink(path = location.hash.slice(1), href = location.href) {
  const url = new URL(href)
  const [id] = storiesFor(path)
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
  return searchParams.get('shared') === '1' && storiesFor(path).includes(searchParams.get('id')) ? path : fallback
}
