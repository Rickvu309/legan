import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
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
