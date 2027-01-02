import { useMemo } from 'react'
import { EmptyState, Panel, useHotkey } from '../../design-system/index.ts'
import { officeOpen } from '../../lib/available.ts'
import { useStore, uid, getState } from '../../lib/store.ts'
import { actions } from '../../shell/actions.ts'
import { useWait } from '../../shell/wait/useWait.tsx'
import { TeamDoor, TeamHome } from '../org/TeamHome.tsx'
import { availableTeam } from '../../lib/teamState.ts'
import { getRoute, navigate } from '../../lib/router.ts'
import { DocPage as DocPageBase } from './documents/index.ts'
import { DeletedDocuments, Documents } from './documents/pages.ts'
import { WorkspaceHome } from './Home.tsx'
import { KeptChanges } from './KeptChanges.tsx'
import { LogOutHost } from './LogOut.tsx'
import { logOut, openSwitchWorkspace, switchProduct, workspaceMenu } from './WorkspaceMenu.tsx'
import { Initiatives } from './Initiatives.tsx'
import { Projects, openNewProject } from './Projects.tsx'
import { InitiativePage } from './Detail.tsx'
import { dismissUpload, resumeUploads, uploadFiles } from './projectFiles.ts'
import { ProjectPage } from './ProjectPage.tsx'

type RouteProps = { params: { id?: string }; query: Record<string, string>; path: string }

function DocPage(props: RouteProps) {
  const { id } = props.params
  const documentId = useMemo(() => id || uid('doc'), [id])
  return <DocPageBase key={documentId} documentId={documentId} {...props} />
}

function OpenProjects({ params, path, query }: RouteProps) {
  const team = useStore(s => s.teams.find(t => t.id === params.id && availableTeam(t)))
  const wait = useWait(params.id, !!team)
  if (!team) return wait ?? <Panel title="Teams"><EmptyState title="Team not found" /></Panel>
  return <Projects key={team.id} path={path} query={query} team={team} />
}

const TeamProjects = (props: RouteProps) => <TeamDoor id={props.params.id}><OpenProjects {...props} /></TeamDoor>

actions.projectFiles = { upload: uploadFiles, dismiss: dismissUpload, resume: resumeUploads }
actions.workspaceMenu = workspaceMenu
actions.switchWorkspace = openSwitchWorkspace
actions.newProject = (options = {}) => {
  const { path } = getRoute()
  const state = getState()
  const inFactory = !officeOpen(state) || path.split('/')[1] === 'factory' || !!actions.factoryAgent?.place(path, state)
  if (inFactory && actions.factoryProject) return actions.factoryProject(options)
  const [, area, id] = path.split('/')
  openNewProject({ team: area === 'team' ? id : undefined, initiative: area === 'initiative' ? id : undefined, ...options })
}
actions.newDocument = () => {
  const [, area, id] = getRoute().path.split('/')
  const scope = area === 'team' ? '?team=' + id : area === 'workspace' ? '?scope=workspace' : ''
  navigate('/document/new' + scope)
}

export function Host() {
  const office = useStore(officeOpen)
  useHotkey('n p', () => actions.newProject!(), { enabled: office })
  useHotkey('n d', () => actions.newDocument!(), { enabled: office })
  useHotkey('g s', () => navigate('/settings/preferences'))
  useHotkey('g k', () => navigate('/settings/workspace'))
  useHotkey('o a', switchProduct)
  useHotkey('o w', () => openSwitchWorkspace())
  useHotkey('alt+shift+q', logOut)
  return <><KeptChanges /><LogOutHost /></>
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
