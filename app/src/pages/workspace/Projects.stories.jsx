import { expect, screen, userEvent, within } from 'storybook/test'
import { page, pageParameters } from '../StoryPage.jsx'
import { addDeck, addProjectFiles } from './documents/storySetups.js'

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
export const ProjectFiles = {
  ...page('/project/q1-launch', { setup: () => { addProjectFiles(); addDeck() } }), name: 'Project files',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await c.findByText(/Use DOCX, PDF/)
    await userEvent.click(await c.findByRole('button', { name: /^Budget 2027\.xlsx/ }))
    const d = within(await screen.findByRole('dialog', { name: 'Budget 2027.xlsx' }))
    await expect(d.getByRole('switch', { name: 'Used by Legan' })).toHaveAttribute('aria-checked', 'false')
    await userEvent.click(d.getByRole('switch', { name: 'Used by Legan' }))
    await expect(d.getByRole('switch', { name: 'Used by Legan' })).toHaveAttribute('aria-checked', 'true')
    await expect(d.getByLabelText('Extracted text')).toHaveTextContent('Webinar')
    await userEvent.click(d.getByRole('button', { name: 'Done' }))
    await c.findByRole('button', { name: /^Budget 2027\.xlsx, 1\.3 MB, used by Legan/ })
  },
}
