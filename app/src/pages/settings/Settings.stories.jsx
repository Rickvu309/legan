import { page, pageParameters } from '../StoryPage.jsx'

export default {
  title: 'Pages/Settings',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
}

export const SettingsAccount = { ...page('/settings/account'), name: 'Account' }
export const Settings = { ...page('/settings/workspace'), name: 'Workspace' }
export const SettingsMembers = { ...page('/settings/members'), name: 'Members' }
export const SettingsTeams = { ...page('/settings/teams'), name: 'Teams' }
export const SettingsLabels = { ...page('/settings/labels'), name: 'Labels' }
export const SettingsTemplates = { ...page('/settings/templates'), name: 'Templates' }
export const SettingsDocumentTemplate = { ...page('/settings/templates/cong-van'), name: 'Document template' }
export const SettingsImport = { ...page('/settings/import'), name: 'Import' }
export const SettingsBilling = { ...page('/settings/billing'), name: 'Billing' }
