import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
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
export const Projects = {
  ...page('/projects'), name: 'All projects',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.pointer({ keys: '[MouseRight]', target: await c.findByText('Q1 launch') })
    const menu = within(await screen.findByRole('menu'))
    await waitFor(() => expect(menu.getByRole('menuitem', { name: /Project lead/ })).toBeVisible())
    await waitFor(() => expect(menu.getByRole('menuitem', { name: /Remind me/ })).toBeVisible())
    await userEvent.keyboard('{Escape}')
  },
}
export const ProjectDetail = {
  ...page('/project/q1-launch'), name: 'Project overview',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: /^Status In Progress/ }))
    const search = await screen.findByPlaceholderText('Change status…')
    await waitFor(() => expect(search).toBeVisible())
    await userEvent.keyboard('2')
    await c.findByRole('button', { name: /^Status Planned/ })
    await expect(c.queryByRole('complementary', { name: 'Project details' })).toBeNull()
  },
}
export const ProjectActivity = {
  ...page('/project/q1-launch?tab=activity'), name: 'Project activity',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('radio', { name: 'Comment' }))
    await userEvent.type(c.getByRole('textbox', { name: 'Comment' }), 'Survey link is in the brief')
    await userEvent.click(c.getByRole('button', { name: 'Comment' }))
    await c.findByText('Survey link is in the brief')
  },
}
export const ProjectIssues = { ...page('/project/q1-launch?tab=issues'), name: 'Project issues' }
export const NewProject = {
  ...page('/projects'), name: 'New project',
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'New project' }))
    const d = within(await screen.findByRole('dialog', { name: 'New project' }))
    await waitFor(() => expect(d.getByRole('button', { name: /^Status Backlog/ })).toBeVisible())
    await expect(d.queryByRole('button', { name: 'Cancel' })).toBeNull()
    await waitFor(() => expect(d.getByRole('button', { name: 'Create project' })).toBeVisible())
  },
}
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
    await expect(d.getByRole('region', { name: 'Text Legan reads' })).toHaveTextContent('Webinar')
    await userEvent.click(d.getByRole('button', { name: 'Done' }))
    await c.findByRole('button', { name: /^Budget 2027\.xlsx, 1\.3 MB, used by Legan/ })
  },
}
export const DeleteProjectUndo = {
  ...page('/projects', { setup: () => addProjectFiles() }), name: 'Delete project, Undo',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.pointer({ keys: '[MouseRight]', target: await c.findByText('Q1 launch') })
    const menu = within(await screen.findByRole('menu'))
    await waitFor(() => expect(menu.getByRole('menuitem', { name: /^Delete/ })).toBeVisible())
    await userEvent.click(menu.getByRole('menuitem', { name: /^Delete/ }))
    await waitFor(() => expect(c.queryByText('Q1 launch')).toBeNull())
    await waitFor(() => expect(screen.getByText('Q1 launch deleted with 2 files')).toBeVisible())
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await c.findByText('Q1 launch')
  },
}
