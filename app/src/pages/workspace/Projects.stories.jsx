import { page, pageParameters } from '../StoryPage.jsx'

export default {
  title: 'Pages/Projects',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
}

export const Initiatives = page('/initiatives')
export const InitiativeDetail = { ...page('/initiative/q1-growth'), name: 'Initiative detail' }
export const Projects = { ...page('/projects'), name: 'All projects' }
export const ProjectDetail = { ...page('/project/q1-launch'), name: 'Project overview' }
export const ProjectActivity = { ...page('/project/q1-launch?tab=activity'), name: 'Project activity' }
export const ProjectIssues = { ...page('/project/q1-launch?tab=issues'), name: 'Project issues' }
