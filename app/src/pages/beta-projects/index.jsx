import './icons.js'
import './beta-projects.css'
import feature from './feature.json'
import { ProjectsList } from './ProjectsList.jsx'
import { ProjectPage } from './Project.jsx'
import { createProject } from './model.js'
import { openNewProject } from './NewProject.jsx'
import { actions } from '../../shell/actions.js'

export const routes = [
  { path: feature.to, area: 'home', layout: 'home', Component: ProjectsList },
  { path: '/beta/project/:id', area: 'home', layout: 'home', Component: ProjectPage },
]

actions.createProject = createProject
actions.newBetaProject = openNewProject
