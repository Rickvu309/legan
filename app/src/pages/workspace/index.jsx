import { useMemo } from 'react'
import { useHotkey } from '../../design-system'
import { useStore, uid } from '../../lib/store.js'
import { actions } from '../../shell/actions.js'
import { TeamHome } from '../org/TeamHome.jsx'
import { availableTeam } from '../org/teamState.js'
import { getRoute, navigate } from '../../lib/router.js'
import { DeletedDocuments, Documents } from './documents/Documents.jsx'
import { DocPage as DocPageBase } from './documents/Doc.jsx'
import { WorkspaceHome } from './Home.jsx'
import { logOut, openSwitchWorkspace, workspaceMenu } from './WorkspaceMenu.jsx'
import { Initiatives } from './Initiatives.jsx'
import { Projects, openNewProject } from './Projects.jsx'
import { InitiativePage } from './Detail.jsx'
import { ProjectPage } from './ProjectPage.jsx'

function DocPage(props) {
  // Keep the editor and its selection mounted when a new draft gets its own URL.
  const { id } = props.params
  const documentId = useMemo(() => id || uid('doc'), [id])
  return <DocPageBase key={documentId} documentId={documentId} {...props} />
}

function TeamProjects({ params, path, query }) {
  const team = useStore(s => s.teams.find(t => t.id === params.id && availableTeam(t)))
  if (!team) return <actions.NotFound path={path} />
  return <Projects key={team.id} path={path} query={query} team={team} />
}

actions.workspaceMenu = workspaceMenu
actions.newProject = (options = {}) => {
  const [, area, id] = getRoute().path.split('/')
  openNewProject({ team: area === 'team' ? id : undefined, initiative: area === 'initiative' ? id : undefined, ...options })
}
actions.newDocument = () => {
  const [, area, id] = getRoute().path.split('/')
  const scope = area === 'team' ? '?team=' + id : area === 'workspace' ? '?scope=workspace' : ''
  navigate('/document/new' + scope)
}

export function Host() {
  useHotkey('n p', () => actions.newProject())
  useHotkey('n d', () => actions.newDocument())
  useHotkey('g s', () => navigate('/settings/preferences'))
  useHotkey('g k', () => navigate('/settings/workspace'))
  useHotkey('o w', () => openSwitchWorkspace())
  useHotkey('alt+shift+q', logOut)
  return null
}

export const routes = [
  { path: '/documents', area: 'home', layout: 'home', Component: Documents },
  { path: '/documents/recently-deleted', area: 'home', layout: 'home', Component: DeletedDocuments },
  { path: '/library', area: 'home', layout: 'home', Component: Documents },
  { path: '/team/:id/documents', area: 'home', layout: 'home', Component: TeamHome },
  { path: '/team/:id/projects', area: 'home', layout: 'home', Component: TeamProjects },
  { path: '/document/new', area: 'home', layout: 'home', Component: DocPage },
  { path: '/document/:id', area: 'home', layout: 'home', Component: DocPage },
  { path: '/workspace', area: 'home', layout: 'home', Component: WorkspaceHome },
  { path: '/initiatives', area: 'home', layout: 'home', Component: Initiatives },
  { path: '/initiative/:id', area: 'home', layout: 'home', Component: InitiativePage },
  { path: '/projects', area: 'home', layout: 'home', Component: Projects },
  { path: '/project/:id', area: 'home', layout: 'home', Component: ProjectPage },
]
