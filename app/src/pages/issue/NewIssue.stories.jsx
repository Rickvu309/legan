import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { getState } from '../../lib/store.js'
import { page, pageParameters } from '../StoryPage.jsx'

export default {
  title: 'Pages/New issue',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
}

// Press C on a list: the composer opens with the title focused, so typing goes straight into it.
async function compose(canvasElement) {
  await within(canvasElement).findByRole('tab', { name: 'All issues' })
  await userEvent.keyboard('c')
  return within(await screen.findByRole('dialog', { name: 'New issue' }))
}

export const NewIssueComposer = {
  ...page('/team/mkt/issues'),
  name: 'New issue',
  play: async ({ canvasElement }) => {
    const dialog = await compose(canvasElement)
    const title = dialog.getByRole('textbox', { name: 'Issue title' })
    await waitFor(() => expect(title).toHaveFocus())
    await userEvent.keyboard('Book the launch venue')
    await expect(title).toHaveValue('Book the launch venue')
  },
}

// Expand fills the window like Linear's, and the button turns into Collapse.
export const NewIssueExpanded = {
  ...page('/team/mkt/issues'),
  name: 'New issue, expanded',
  play: async ({ canvasElement }) => {
    const dialog = await compose(canvasElement)
    await userEvent.click(dialog.getByRole('button', { name: 'Expand' }))
    await expect(dialog.getByRole('button', { name: 'Collapse' })).toBeVisible()
  },
}

// The Create menu has one option, like Linear's: create the issue and start Legan on it.
export const NewIssueCreateAndBuild = {
  ...page('/team/mkt/issues'),
  name: 'New issue, create and build',
  play: async ({ canvasElement }) => {
    const dialog = await compose(canvasElement)
    await userEvent.keyboard('Draft the launch FAQ')
    await userEvent.click(dialog.getByRole('button', { name: 'More create options' }))
    const build = await screen.findByRole('menuitem', { name: /Create issue & build/ })
    await expect(screen.getAllByRole('menuitem')).toHaveLength(1)
    await userEvent.click(build)
    const created = await screen.findByText(/^[A-Z]+-\d+ created$/)
    const id = created.textContent.split(' ')[0]
    await waitFor(() => expect(getState().issues.find(i => i.id === id)?.delegate).toBe('legan'))
  },
}
