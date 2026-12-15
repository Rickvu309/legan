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

// Shortcuts shown in the workspace menu: G then S, G then K, O then W.
let pending = null, pendingAt = 0
addEventListener('keydown', e => {
  if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return
  if (e.target.closest?.('input,textarea,select,[contenteditable]')) return
  if (document.querySelector('.scrim, [role="dialog"][aria-modal="true"]')) return
  const k = e.key.toLowerCase()
  if (k.length !== 1) return
  if (pending && Date.now() - pendingAt < 1200) {
    const seq = pending + ' ' + k
    pending = null
    if (seq === 'g s') navigate('/settings/preferences')
    else if (seq === 'g k') navigate('/settings/workspace')
    else if (seq === 'o w') openSwitchWorkspace()
    else if (k === 'g' || k === 'o') { pending = k; pendingAt = Date.now() }
    return
  }
  if (k === 'g' || k === 'o') { pending = k; pendingAt = Date.now() } else pending = null
})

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
