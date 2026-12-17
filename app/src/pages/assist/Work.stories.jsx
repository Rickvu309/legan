import { expect, userEvent, waitFor, within } from 'storybook/test'
import { startWork } from './sessions.js'
import { page, pageParameters } from '../StoryPage.jsx'

export default {
  title: 'Pages/Work',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
}

export const Work = { ...page('/workbench'), name: 'New chat' }
export const WorkSession = {
  ...page('/workbench', { setup: () => '/workbench/' + startWork({ issue: 'MKT-84' }) }),
  name: 'Work session',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Session details' }))
    const details = within(await c.findByRole('complementary', { name: 'Session details' }))
    await waitFor(() => expect(details.getByText('Done')).toBeVisible(), { timeout: 15000 })
    await expect(details.getByRole('button', { name: /^draft\.md/ })).toBeVisible()
  },
}
export const AgentProfile = { ...page('/agent'), name: 'Agent profile' }
export const Automations = page('/automations')
export const AutomationDetail = { ...page('/automation/weekly-launch-digest'), name: 'Automation detail' }
