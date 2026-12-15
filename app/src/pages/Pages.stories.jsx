import { page } from './StoryPage.jsx'

export default {
  title: 'Pages/Workspace',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: { layout: 'fullscreen' },
}

// Ids come from src/data/seed.js: issue MKT-1, document q1-brief, project q1-launch.
export const MyIssues = { ...page('/issues'), name: 'Issues' }
export const MarketingIssues = page('/team/mkt/issues')
export const MarketingBoard = page('/team/mkt/issues?view=board')
export const Issue = { ...page('/issue/MKT-1'), name: 'Issue detail' }
export const Documents = page('/documents')
export const DocumentDetail = page('/document/q1-brief')
export const Projects = page('/projects')
export const ProjectDetail = page('/project/q1-launch')
export const Initiatives = page('/initiatives')
export const InitiativeDetail = page('/initiative/q1-growth')
export const Views = page('/views')
export const Automations = page('/automations')
export const Members = page('/members')
export const Teams = page('/teams')
export const Inbox = page('/inbox')
export const Reviews = page('/reviews')
export const Work = page('/workbench')
export const Search = page('/search')
export const Settings = { ...page('/settings/workspace'), name: 'Settings: Workspace' }
export const SettingsLabels = { ...page('/settings/labels'), name: 'Settings: Labels' }
export const SettingsMembers = { ...page('/settings/members'), name: 'Settings: Members' }
export const SettingsTeams = { ...page('/settings/teams'), name: 'Settings: Teams' }
export const SettingsTemplates = { ...page('/settings/templates'), name: 'Settings: Templates' }
export const SettingsAccount = { ...page('/settings/account'), name: 'Settings: Account' }
export const SignIn = page('/login', { signedOut: true })
export const EmptyWorkspace = page('/issues', { fresh: true })
