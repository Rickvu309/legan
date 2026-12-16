import { page, pageParameters } from '../StoryPage.jsx'

export default {
  title: 'Pages/Work',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
}

export const Work = { ...page('/workbench'), name: 'New chat' }
export const WorkSession = { ...page('/workbench/run-mkt1'), name: 'Work session' }
export const AgentProfile = { ...page('/agent'), name: 'Agent profile' }
export const Automations = page('/automations')
export const AutomationDetail = { ...page('/automation/weekly-launch-digest'), name: 'Automation detail' }
