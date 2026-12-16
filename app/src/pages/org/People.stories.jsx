import { page, pageParameters } from '../StoryPage.jsx'

export default {
  title: 'Pages/People and teams',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
}

export const Members = page('/members')
export const MemberProfile = { ...page('/person/mv'), name: 'Member profile' }
export const Teams = page('/teams')
export const TeamOverview = { ...page('/team/mkt'), name: 'Team home' }
export const TeamDocuments = { ...page('/team/mkt/documents'), name: 'Team documents' }
export const TeamProjects = { ...page('/team/mkt/projects'), name: 'Team projects' }
export const TeamAutomations = { ...page('/team/mkt?tab=automations'), name: 'Team automations' }
export const TeamAutomationsEmpty = { ...page('/team/cl?tab=automations', { fresh: true }), name: 'No team automations' }
