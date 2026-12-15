import { page } from './StoryPage.jsx'

export default {
  title: 'Pages/Workspace',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: { layout: 'fullscreen', controls: { disable: true }, actions: { disable: true } },
}

// Ids come from src/data/seed.js: issue MKT-1, document q1-brief, project q1-launch.
export const WorkspaceHome = page('/workspace')
export const MyIssues = { ...page('/issues'), name: 'Issues' }
export const MarketingIssues = page('/team/mkt/issues')
export const MarketingBoard = page('/team/mkt/issues?view=board')
export const Issue = { ...page('/issue/MKT-1'), name: 'Issue detail' }
export const Documents = page('/documents')
export const Library = page('/library')
export const DocumentDetail = page('/document/q1-brief')
export const Projects = page('/projects')
export const ProjectDetail = page('/project/q1-launch')
export const ProjectIssues = page('/project/q1-launch?tab=issues')
export const Initiatives = page('/initiatives')
export const InitiativeDetail = page('/initiative/q1-growth')
export const Views = page('/views')
export const SavedView = page('/view/due-this-week')
export const Automations = page('/automations')
export const AutomationDetail = page('/automation/weekly-launch-digest')
export const Members = page('/members')
export const MemberProfile = page('/person/mv')
export const Teams = page('/teams')
export const TeamOverview = page('/team/mkt')
export const Inbox = page('/inbox')
export const InboxIssue = page('/inbox/n1')
export const Reviews = page('/reviews')
export const ReviewDetail = page('/review/MKT-1')
export const Recipients = page('/review/MKT-1?view=recipients')
export const ChooseRecipient = page('/review/FIN-32')
export const Work = page('/workbench')
export const WorkSession = page('/workbench/run-mkt1')
export const AgentProfile = page('/agent')
export const Search = page('/search')
export const SearchResults = page('/search?q=launch')
export const Settings = { ...page('/settings/workspace'), name: 'Settings: Workspace' }
export const SettingsLabels = { ...page('/settings/labels'), name: 'Settings: Labels' }
export const SettingsMembers = { ...page('/settings/members'), name: 'Settings: Members' }
export const SettingsTeams = { ...page('/settings/teams'), name: 'Settings: Teams' }
export const SettingsTemplates = { ...page('/settings/templates'), name: 'Settings: Templates' }
export const SettingsAccount = { ...page('/settings/account'), name: 'Settings: Account' }
export const SettingsBilling = { ...page('/settings/billing'), name: 'Settings: Billing' }
export const SettingsImport = { ...page('/settings/import'), name: 'Settings: Import' }
export const SignIn = page('/login', { signedOut: true })
export const EmptyWorkspace = page('/issues', { fresh: true })
