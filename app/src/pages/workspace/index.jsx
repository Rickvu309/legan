import { useHotkey } from '../../design-system'
import { actions } from '../../shell/actions.js'
import { navigate } from '../../lib/router.js'
import { Documents } from './documents/Documents.jsx'
import { DocPage as DocPageBase } from './documents/Doc.jsx'
import { WorkspaceHome, openSwitchWorkspace, workspaceMenu } from './Home.jsx'
import { Initiatives } from './Initiatives.jsx'
import { Projects, openNewProject } from './Projects.jsx'
import { InitiativePage, ProjectPage } from './Detail.jsx'

const DocPage = props => <DocPageBase key={props.params.id || 'new'} {...props} />

actions.workspaceMenu = workspaceMenu
actions.newProject = openNewProject

export function Host() {
  useHotkey('g s', () => navigate('/settings/preferences'))
  useHotkey('g k', () => navigate('/settings/workspace'))
  useHotkey('o w', () => openSwitchWorkspace())
  return null
}

export const routes = [
  { path: '/documents', area: 'home', layout: 'home', Component: Documents },
  { path: '/library', area: 'home', layout: 'home', Component: Documents },
  { path: '/document/new', area: 'home', layout: 'home', Component: DocPage },
  { path: '/document/:id', area: 'home', layout: 'home', Component: DocPage },
  { path: '/workspace', area: 'home', layout: 'home', Component: WorkspaceHome },
  { path: '/initiatives', area: 'home', layout: 'home', Component: Initiatives },
  { path: '/initiative/:id', area: 'home', layout: 'home', Component: InitiativePage },
  { path: '/projects', area: 'home', layout: 'home', Component: Projects },
  { path: '/project/:id', area: 'home', layout: 'home', Component: ProjectPage },
]
